"""Fit bus-stop platform groups and urban-envelope scales from cached official OSM XML.
No stop_position is counted as an extra passenger platform. See generated provenance.
"""
import gzip,hashlib,json,math,statistics,xml.etree.ElementTree as ET
import sys
sys.stdout.reconfigure(encoding="utf-8")
from pathlib import Path
from collections import defaultdict,Counter
from shapely.geometry import Point,LineString,Polygon,box
from shapely.ops import unary_union
from shapely.strtree import STRtree
ROOT=Path(__file__).resolve().parents[2];RAW=ROOT/'.desktop-test/scatter-osm-2026-10-31';OUT=ROOT/'src/editor/scatter';AUDIT=ROOT/'.desktop-test/scatter-city-2026-10-31';AUDIT.mkdir(parents=True,exist_ok=True)
BASE=json.loads((OUT/'context-profiles.json').read_text(encoding='utf8'))
MOTOR={'trunk','primary','secondary','tertiary','unclassified','residential','living_street','service'};HIGH={'trunk','primary','secondary','tertiary'}
def tags(e):return {t.attrib['k']:t.attrib['v']for t in e.findall('tag')}
def quantile(xs,q):
 xs=sorted(xs);return xs[round((len(xs)-1)*q)]if xs else 0
sources=[];sites=[];observations=[];allgaps=[];allcenters=[];allwidths=[]
for path in sorted(RAW.glob('*.xml.gz')):
 site=path.stem.split('.')[0];raw=gzip.decompress(path.read_bytes());root=ET.fromstring(raw);b=root.find('bounds').attrib;s,w,n,e=[float(b[k])for k in ['minlat','minlon','maxlat','maxlon']];lat=(s+n)/2;lon=(w+e)/2
 def xy(a):return ((float(a['lon'])-lon)*111319.49079327358*math.cos(math.radians(lat)),(float(a['lat'])-lat)*111319.49079327358)
 extent=box(*xy({'lat':s,'lon':w}),*xy({'lat':n,'lon':e}));ns={e.attrib['id']:{'p':Point(xy(e.attrib)),'tags':tags(e)}for e in root.findall('node')};ways={e.attrib['id']:{'ids':[nd.attrib['ref']for nd in e.findall('nd')],'tags':tags(e)}for e in root.findall('way')}
 route_platforms=set();stopareas={}
 for rel in root.findall('relation'):
  t=tags(rel)
  if t.get('route')=='bus':route_platforms.update((m.attrib.get('type'),m.attrib.get('ref'))for m in rel.findall('member')if m.attrib.get('role','').startswith('platform'))
  if t.get('public_transport')=='stop_area':
   for m in rel.findall('member'):stopareas[(m.attrib.get('type'),m.attrib.get('ref'))]=rel.attrib['id']
 roads=[];buildings=[]
 for key,way in ways.items():
  t=way['tags'];ids=[i for i in way['ids']if i in ns];pts=[ns[i]['p'].coords[0]for i in ids]
  if len(pts)>3 and pts[0]==pts[-1]and t.get('building')not in [None,'no']:
   p=Polygon(pts)
   if p.is_valid and p.area>0 and p.intersects(extent):buildings.append(p)
  if len(pts)<2 or t.get('highway')not in MOTOR or t.get('bridge')in ['yes','viaduct']or t.get('tunnel')=='yes'or t.get('access')in ['private','no']or t.get('motorroad')=='yes':continue
  c=t['highway'];width=BASE['signals']['roadWidths'].get(c,{}).get('median',BASE['signals']['roadWidths']['residential']['median']);value=t.get('width','').split(' ')[0]
  try:width=float(value)if float(value)>0 else width
  except(ValueError,TypeError):pass
  one=t.get('oneway','no');sign=-1 if one=='-1'else 1 if one in ['yes','1','true']else 0
  roads.append({'id':key,'ids':ids,'tags':t,'shape':LineString(pts),'category':c,'width':width,'oneway':sign})
  if c in HIGH:allwidths.append(width)
 if not roads:continue
 shapes=[r['shape']for r in roads];tree=STRtree(shapes);road_nodes=defaultdict(set)
 for road in roads:
  for a,c in zip(road['ids'],road['ids'][1:]):road_nodes[a].add(c);road_nodes[c].add(a)
 junctions=[ns[k]['p']for k,v in road_nodes.items()if len(v)>=3];jt=STRtree(junctions)if junctions else None
 bs=[]
 for kind,rows in [('node',ns),('way',ways)]:
  for key,record in rows.items():
   t=record['tags'];is_platform=t.get('highway')=='bus_stop'or(t.get('public_transport')=='platform'and(t.get('bus')=='yes'or(kind,key)in route_platforms))
   if not is_platform or t.get('public_transport')=='stop_position':continue
   if kind=='node':p=record['p'];shape=p
   else:
    coords=[ns[i]['p'].coords[0]for i in record['ids']if i in ns]
    if len(coords)<2:continue
    shape=Polygon(coords)if len(coords)>3 and coords[0]==coords[-1]else LineString(coords);p=shape.representative_point()
   if not extent.covers(p):continue
   j=int(tree.nearest(p));road=roads[j]
   if road['category']not in HIGH:continue
   line=road['shape'];station=line.project(p);a=line.interpolate(max(0,station-.01));c=line.interpolate(min(line.length,station+.01));length=a.distance(c)
   if not length:continue
   ux,uy=(c.x-a.x)/length,(c.y-a.y)/length;center=line.interpolate(station);dist=p.distance(center);edge=dist-road['width']/2
   q={'id':kind+'/'+key,'name':t.get('name',''),'stopArea':stopareas.get((kind,key)),'roadId':road['id'],'oneway':road['oneway'],'station':station,'roadCategory':road['category'],'x':p.x,'y':p.y,'ux':ux,'uy':uy,'roadWidth':road['width'],'roadDistance':dist,'edgeOffset':edge,'junctionDistance':p.distance(junctions[int(jt.nearest(p))])if jt else None,'shape':shape,'road':road}
   if any(q['name']==o['name']and shape.distance(o['shape'])<.001 for o in bs):continue
   bs.append(q)
 if buildings:
  bt=STRtree(buildings);centers=[p.centroid for p in buildings];ct=STRtree(centers)
  for p,c in zip(buildings,centers):
   result=bt.query_nearest(p,exclusive=True,return_distance=True);dist=result[1]
   if len(dist):allgaps.append(float(min(dist)))
   result=ct.query_nearest(c,exclusive=True,return_distance=True);dist=result[1]
   if len(dist):allcenters.append(float(min(dist)))
 source=next(x for x in BASE['sources']if x['site']==site);assert hashlib.sha256(raw).hexdigest()==source['sha256'];sources.append(source)
 sites.append({'site':site,'roads':roads,'stops':bs,'junctions':junctions,'extent':extent,'drivingSide':'left'if site in ['london','tokyo']else'right'})
 # Reuse the complete building/multipolygon fixtures, but preserve actual road
 # direction and structures from XML rather than treating all roads as two-way.
 fixture=json.loads((ROOT/'.desktop-test/scatter-context-2026-10-31'/(site+'.fixture.json')).read_text(encoding='utf8'))
 seen=set()
 for f in fixture['features']:
  if f['role']!='road':continue
  t=ways[f['id']]['tags'];seen.add(f['id']);f.update(oneway=t.get('oneway','yes'if t.get('junction')=='roundabout'else'no'),drivingSide=sites[-1]['drivingSide'],access=t.get('access','yes'),motorroad=t.get('motorroad','no'))
  kind='bridge'if t.get('bridge')in ['yes','viaduct']else'tunnel'if t.get('tunnel')in ['yes','building_passage']else'ground';f['kinds']=[kind]*(len(f['rings'][0])-1)
 for key,way in ways.items():
  t=way['tags'];c=t.get('highway');coords=[ns[i]['p'].coords[0]for i in way['ids']if i in ns]
  if key in seen or c not in ['motorway','motorway_link']or len(coords)<2:continue
  widths=BASE['signals']['roadWidths'].get(c,BASE['signals']['roadWidths']['primary']);width=widths['median']
  try:width=float(t.get('width','').split(' ')[0])or width
  except(ValueError,TypeError):pass
  kind='bridge'if t.get('bridge')in ['yes','viaduct']else'tunnel'if t.get('tunnel')=='yes'else'ground'
  fixture['features'].append({'id':key,'category':c,'geometry':'line','role':'road','widthM':width,'oneway':t.get('oneway','yes'),'drivingSide':sites[-1]['drivingSide'],'rings':[[{'x':x,'y':y}for x,y in coords]],'kinds':[kind]*(len(coords)-1)})
 fixture['busStops']=[{'x':q['x'],'y':q['y']}for q in bs];fixture['source']=source
 (AUDIT/(site+'.bus.fixture.json')).write_text(json.dumps(fixture,ensure_ascii=False,separators=(',',':')),encoding='utf8')
# Cut only extreme road-distance mapping outliers, retaining observed curb distances.
limit=quantile([q['roadDistance']for s in sites for q in s['stops']],.95)
for site in sites:site['stops']=[q for q in site['stops']if q['roadDistance']<=limit]
name_nn=[]
for site in sites:
 by=defaultdict(list)
 for q in site['stops']:
  key=q['stopArea']or q['name']
  if key:by[key].append(q)
 for group in by.values():
  for q in group:
   distances=[math.hypot(q['x']-p['x'],q['y']-p['y'])for p in group if p is not q]
   if distances:name_nn.append(min(distances))
groupRadius=quantile(name_nn,.9);patterns={'oneway':[],'bidirectional':[]};pair_gaps=[];spaces=[];within=[];groups_by_site={};obs=[]
for site in sites:
 bs=site['stops'];parents=list(range(len(bs)))
 def find(i):
  while parents[i]!=i:parents[i]=parents[parents[i]];i=parents[i]
  return i
 for i,a in enumerate(bs):
  for j,b in enumerate(bs[:i]):
   same=a['stopArea']and a['stopArea']==b['stopArea']or a['name']and a['name']==b['name']
   if same and math.hypot(a['x']-b['x'],a['y']-b['y'])<=groupRadius:parents[find(i)]=find(j)
 grouped=defaultdict(list)
 for i,q in enumerate(bs):grouped[find(i)].append(q)
 groups=list(grouped.values());groups_by_site[site['site']]=[]
 for g in groups:
  within.extend(min(math.hypot(q['x']-p['x'],q['y']-p['y'])for p in g if p is not q)for q in g if len(g)>1)
  anchor=g[0];ux,uy=anchor['ux'],anchor['uy'];cx=sum(q['x']for q in g)/len(g);cy=sum(q['y']for q in g)/len(g)
  bidir=any(not q['oneway']for q in g)
  for a in g:
   for b in g:
    dot=(a['ux']*a['oneway'])*(b['ux']*b['oneway'])+(a['uy']*a['oneway'])*(b['uy']*b['oneway'])
    if a['roadId']!=b['roadId']and a['oneway']and b['oneway']and dot<-math.sqrt(.5):
     bidir=True;pair_gaps.append(a['road']['shape'].distance(b['road']['shape']))
  typ='bidirectional'if bidir else'oneway';row={'site':site['site'],'count':len(g),'junctionDistance':min((q['junctionDistance']for q in g if q['junctionDistance']is not None),default=None),'offsets':[round((q['x']-cx)*ux+(q['y']-cy)*uy,3)for q in g]};patterns[typ].append(row)
  groups_by_site[site['site']].append({'x':cx,'y':cy,'kind':typ,'count':len(g)})
 for road in site['roads']:
  ds=sorted(q['station']for q in bs if q['roadId']==road['id'])
  spaces.extend(b-a for a,b in zip(ds,ds[1:])if b-a>groupRadius)
 for q in bs:obs.append({**{k:v for k,v in q.items()if k not in ['shape','road']},'site':site['site']})
edges=sorted(set([0]+[quantile([q['junctionDistance']for q in obs if q['junctionDistance']is not None],p)for p in [.25,.5,.75,.9]]))
models={}
for typ in ['oneway','bidirectional']:
 lengths=[0.]*(len(edges));counts=[0]*len(edges)
 for site in sites:
  junctions=site['junctions'];jt=STRtree(junctions)if junctions else None
  # Availability is integrated against the same actual junction-distance bins.
  # Segment midpoint quadrature uses half the observed road width as precision.
  for road in site['roads']:
   if road['category']not in HIGH or ('oneway'if road['oneway']else'bidirectional')!=typ:continue
   line=road['shape'].intersection(site['extent']);chains=[line]if line.geom_type=='LineString'else list(getattr(line,'geoms',[]))
   for chain in chains:
    if chain.geom_type!='LineString':continue
    steps=max(1,math.ceil(chain.length/max(.1,road['width']/2)));unit=chain.length/steps
    for i in range(steps):
     p=chain.interpolate((i+.5)*unit);d=p.distance(junctions[int(jt.nearest(p))])if jt else float('inf');k=sum(d>=e for e in edges[1:]);lengths[k]+=unit
  for q in site['stops']:
   if ('oneway'if q['oneway']else'bidirectional')==typ:
    k=sum((q['junctionDistance']if q['junctionDistance']is not None else float('inf'))>=e for e in edges[1:]);counts[k]+=1
 models[typ]={'platforms':sum(counts),'lengthM':sum(lengths),'binLengthsM':lengths,'binCounts':counts,'platformsPerM':[c/l if l else 0 for c,l in zip(counts,lengths)],'patterns':patterns[typ]}
positive=[q['edgeOffset']for q in obs if q['edgeOffset']>=0];pairpositive=[x for x in pair_gaps if x>0]
model={'version':1,'license':'ODbL-1.0','attribution':'© OpenStreetMap contributors','sources':sources,'platforms':len(obs),'roadDistance95':limit,'groupRadius90':groupRadius,'carriagewaySeparation95':quantile(pairpositive,.95),'curbOffsets':[round(x,3)for x in positive],'curbOffsetMedian':quantile(positive,.5),'largeGroupJunction90':quantile([p['junctionDistance']for rows in patterns.values()for p in rows if p['count']>=3 and p['junctionDistance']is not None],.9),'withinGroupSpacing10':quantile(within,.1),'stationSpacing10':quantile(spaces,.1),'stationSpacingMedian':quantile(spaces,.5),'junctionDistanceEdges':edges,'models':models,'urban':{'buildingEdgeGap90':quantile(allgaps,.9),'buildingEdgeGap95':quantile(allgaps,.95),'buildingCenterDistance95':quantile(allcenters,.95),'roadWidth90':quantile(allwidths,.9)},'observations':obs}
(OUT/'bus-profiles.json').write_text(json.dumps(model,ensure_ascii=False,separators=(',',':')),encoding='utf8');(OUT/'bus-profiles-data.js').write_text('// OSM-derived database, ODbL-1.0. © OpenStreetMap contributors. Generated by fit-scatter-bus.py.\nexport default '+json.dumps(model,ensure_ascii=False,separators=(',',':'))+';\n',encoding='utf8')
summary={k:v for k,v in model.items()if k not in ['observations','curbOffsets','models']};summary['models']={k:{**{n:x for n,x in v.items()if n!='patterns'},'groups':dict(Counter(str(p['count'])for p in v['patterns']))}for k,v in models.items()};summary['groupsBySite']=groups_by_site
(AUDIT/'bus-statistics.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2),encoding='utf8');print(json.dumps(summary,ensure_ascii=False,indent=2))
import subprocess
subprocess.run([sys.executable, str(ROOT/'scripts/audit/fit-bus-spatial-statistics.py')], check=True)

