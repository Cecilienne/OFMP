"""Fit building-hosted POIs and junction signals from complete OSM XML snapshots.
Numerical placement scales come from observations; zero-count hosts are retained.
"""
import gzip, hashlib, heapq, json, math, re, statistics, datetime
import xml.etree.ElementTree as ET
from collections import Counter, defaultdict
from pathlib import Path
from shapely.geometry import Point, LineString, Polygon, box
from shapely.ops import unary_union, polygonize
from shapely.strtree import STRtree

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / '.desktop-test/scatter-osm-2026-10-31'
OUT = ROOT / 'src/editor/scatter'
AUDIT = ROOT / '.desktop-test/scatter-context-2026-10-31'
AUDIT.mkdir(exist_ok=True, parents=True)
AMENITIES = ['restaurant','cafe','fast_food','bar','pub','ice_cream','food_court','atm','bank','pharmacy']
SHOPS = ['supermarket','convenience','bakery','clothes','hairdresser','bicycle','books','hardware','mall','department_store']
TYPES = AMENITIES + SHOPS
KIND_FILE=OUT/'scatter-kinds.json'
KINDS=json.loads(KIND_FILE.read_text(encoding='utf8'))['types'] if KIND_FILE.exists() else None
if KINDS:TYPES=[kind['id']for kind in KINDS if kind['hosted']]
OUTDOOR_TYPES={kind['id']for kind in KINDS or [] if kind['outdoor']}
MOTOR = set('trunk primary secondary tertiary unclassified residential living_street service trunk_link primary_link secondary_link tertiary_link'.split())
RANK = {k:i for i,k in enumerate(['trunk','primary','secondary','tertiary','unclassified','residential','living_street','service'])}
def tags(el): return {t.attrib['k']:t.attrib['v'] for t in el.findall('tag')}
def category(t):
    if KINDS:return next((kind['id']for kind in KINDS if kind['hosted']and all(t.get(k)==v for k,v in kind['osm'].items())),None)
    return t.get('amenity') if t.get('amenity') in AMENITIES else t.get('shop') if t.get('shop') in SHOPS else None
def group(t):
    b=t.get('building','yes')
    if t.get('shop')=='mall' or b=='mall':return 'mall'
    if t.get('shop')=='department_store':return 'department_store'
    if t.get('shop')=='supermarket' or b=='supermarket':return 'supermarket'
    if t.get('tourism')in ['hotel','hostel']or b=='hotel':return 'hotel'
    if t.get('amenity')=='bank': return 'bank'
    if t.get('shop') or b in ['retail','supermarket','kiosk']: return 'retail'
    if b=='commercial': return 'commercial'
    if t.get('office') or b=='office': return 'office'
    if b in ['apartments','house','residential','detached','terrace','dormitory','semidetached_house']: return 'housing'
    if b in ['industrial','warehouse','service','garage','garages','shed']: return 'industrial'
    if b in ['school','university','hospital','religious','church','civic','government','train_station','transportation']: return 'public'
    return 'generic'
def quantile(xs,p):
    xs=sorted(xs);return xs[round((len(xs)-1)*p)] if xs else 0
def poly(coords):
    if len(coords)<4 or coords[0]!=coords[-1]: return None
    p=Polygon(coords)
    return p if p.is_valid and p.area>0 else None
def roadclass(t):
    c=t.get('highway');return c.removesuffix('_link') if c else 'service'
def host_point(shape):
    x0,y0,x1,y1=shape.bounds;p=Point((x0+x1)/2,(y0+y1)/2)
    if shape.contains(p):return p
    rings=[shape.exterior,*shape.interiors];ys=sorted({y for ring in rings for x,y in ring.coords});gaps=sorted(((a+b)/2 for a,b in zip(ys,ys[1:])),key=lambda y:abs(y-p.y))
    for y in gaps:
        xs=[]
        for ring in rings:
            for (ax,ay),(bx,by)in zip(ring.coords,list(ring.coords)[1:]):
                if (ay>y)!=(by>y):xs.append(ax+(bx-ax)*(y-ay)/(by-ay))
        xs.sort();segments=[(b-a,(a+b)/2)for a,b in zip(xs[::2],xs[1::2])]
        if segments:
            width,x=max(segments)
            if width>0:return Point(x,y)
    return p
def nearest_basis(p,roads,tree,shape):
    line=roads[int(tree.nearest(p))]['shape'];d=line.project(p)
    a=line.interpolate(max(0,d-.001));b=line.interpolate(min(line.length,d+.001))
    ux,uy=b.x-a.x,b.y-a.y;n=math.hypot(ux,uy) or 1;ux/=n;uy/=n
    if ux<0 or (abs(ux)<1e-12 and uy<0):ux=-ux;uy=-uy
    vx,vy=-uy,ux;anchor=line.interpolate(d)
    if (p.x-anchor.x)*vx+(p.y-anchor.y)*vy<0:vx=-vx;vy=-vy
    pts=list(shape.exterior.coords);us=[x*ux+y*uy for x,y in pts];vs=[x*vx+y*vy for x,y in pts]
    return ux,uy,vx,vy,min(us),min(vs),max(us)-min(us),max(vs)-min(vs)
hosts=[];pois=[];sources=[];host_sources=[];junctions=[];crossings=[];signal_distances=[];widths=defaultdict(list);fixtures=[];area_counts=Counter();node_counts=Counter()
EXTRA=ROOT/'.desktop-test/scatter-hosts-2026-10-31/raw'
for path in [*sorted(RAW.glob('*.xml.gz')),*sorted(EXTRA.glob('*.xml.gz'))]:
    extra=path.parent==EXTRA
    site=path.stem.split('.')[0];raw=gzip.decompress(path.read_bytes());doc=ET.fromstring(raw)
    b=doc.find('bounds').attrib;s,w,n,e=[float(b[k]) for k in ['minlat','minlon','maxlat','maxlon']]
    lat=(s+n)/2;lon=(w+e)/2
    def xy(a):return ((float(a['lon'])-lon)*111319.49079327358*math.cos(math.radians(lat)),(float(a['lat'])-lat)*111319.49079327358)
    extent=box(*xy({'lat':s,'lon':w}),*xy({'lat':n,'lon':e}))
    source={'site':site,'url':f'https://api.openstreetmap.org/api/0.6/map?bbox={w},{s},{e},{n}','bbox':[s,w,n,e],
            'sha256':hashlib.sha256(raw).hexdigest(),'cachedFileUTC':datetime.datetime.fromtimestamp(path.stat().st_mtime,datetime.timezone.utc).isoformat(),
            'license':'ODbL-1.0','attribution':'© OpenStreetMap contributors'}
    (host_sources if extra else sources).append(source)
    ns={el.attrib['id']:{'xy':xy(el.attrib),'tags':tags(el)} for el in doc.findall('node')}
    ways={el.attrib['id']:{'ids':[nd.attrib['ref'] for nd in el.findall('nd')],'tags':tags(el)} for el in doc.findall('way')}
    roads=[];walks=[];buildings=[];lands=[];complexes=[];localpois=[];seen_buildings=set()
    def add_surface(key,t,shape):
        if shape is None or not extent.intersects(shape):return
        if t.get('building') and t.get('building')!='no' and key not in seen_buildings:
            buildings.append({'key':key,'tags':t,'shape':shape});seen_buildings.add(key)
        if t.get('landuse') in ['commercial','retail','residential','industrial']:lands.append((t['landuse'],shape))
        if t.get('shop')in ['mall','department_store']:complexes.append((t['shop'],shape))
        c=category(t)
        if c and extent.covers(shape.representative_point()):localpois.append({'id':key,'category':c,'p':shape.representative_point(),'kind':'area','tags':t,'shape':shape});area_counts[c]+=1
    for key,way in ways.items():
        t=way['tags'];ids=[i for i in way['ids'] if i in ns];pts=[ns[i]['xy'] for i in ids]
        add_surface('way/'+key,t,poly(pts))
        if len(pts)>1 and t.get('highway') in ['footway','path','pedestrian','steps'] and t.get('bridge') not in ['yes','viaduct'] and t.get('tunnel')!='yes' and t.get('area')!='yes':walks.append({'id':key,'ids':ids,'shape':LineString(pts),'tags':t})
        if len(pts)>1 and t.get('highway') in MOTOR and t.get('bridge') not in ['yes','viaduct'] and t.get('tunnel')!='yes' and t.get('access') not in ['private','no']:
            roads.append({'id':key,'ids':ids,'shape':LineString(pts),'tags':t,'category':roadclass(t)})
            value=t.get('width','')
            if not extra and re.fullmatch(r'\d+(\.\d+)?( m)?',value) and float(value.split()[0])>0:widths[roadclass(t)].append(float(value.split()[0]))
    for rel in doc.findall('relation'):
        t=tags(rel)
        if not(t.get('building') or t.get('landuse') or t.get('shop')in ['mall','department_store']):continue
        outer=[];inner=[]
        for m in rel.findall('member'):
            way=ways.get(m.attrib.get('ref'))
            if m.attrib.get('type')!='way' or not way:continue
            pts=[ns[i]['xy'] for i in way['ids'] if i in ns]
            if len(pts)>1:(inner if m.attrib.get('role')=='inner' else outer).append(LineString(pts))
        for i,p in enumerate(polygonize(unary_union(outer))):
            if inner:p=p.difference(unary_union(list(polygonize(unary_union(inner)))))
            if p.geom_type=='Polygon':add_surface('relation/'+rel.attrib['id']+':'+str(i),t,p)
    if not roads or not buildings:continue
    for key,nd in ns.items():
        c=category(nd['tags']);p=Point(nd['xy'])
        if c and extent.covers(p):localpois.append({'id':'node/'+key,'category':c,'p':p,'kind':'node','tags':nd['tags']});node_counts[c]+=1
    # Bank ATM=yes is a source observation too, unless an explicit ATM is already mapped there.
    for key,nd in ns.items():
        if nd['tags'].get('amenity')=='bank' and nd['tags'].get('atm')=='yes' and extent.covers(Point(nd['xy'])):
            if not any(q['category']=='atm' and q['p'].equals(Point(nd['xy'])) for q in localpois):localpois.append({'id':'node/'+key+':atm','category':'atm','p':Point(nd['xy']),'kind':'implicit'})
    rt=STRtree([r['shape'] for r in roads]);bt=STRtree([h['shape'] for h in buildings])
    start=len(hosts)
    for h in buildings:
        p=host_point(h['shape']);basis=nearest_basis(p,roads,rt,h['shape']);h['basis']=basis;h['index']=len(hosts)
        land=next((kind for kind,shape in sorted(lands,key=lambda row:row[1].area) if shape.covers(p)),'other')
        h['land']=land
        use=group(h['tags'])
        if any(kind=='mall'and shape.covers(p)for kind,shape in complexes):use='mall'
        elif any(kind=='department_store'and shape.covers(p)for kind,shape in complexes):use='department_store'
        hosts.append({'site':site,'id':h['key'],'name':h['tags'].get('name',''),'complete':extent.covers(h['shape']),'group':use,'land':land,'area':round(h['shape'].area,3),
                      'roadDistance':round(p.distance(roads[int(rt.nearest(p))]['shape']),3),'slots':{}})
    for q in localpois:
        p=q['p'];containing=[buildings[int(i)] for i in bt.query(p) if buildings[int(i)]['shape'].covers(p)]
        h=min(containing,key=lambda b:b['shape'].area) if containing else buildings[int(bt.nearest(p))]
        ux,uy,vx,vy,u,v,du,dv=h['basis']
        q.update(site=site,host=h['index'],distance=p.distance(h['shape']),inside=bool(containing),u=(p.x*ux+p.y*uy-u)/(du or 1),v=(p.x*vx+p.y*vy-v)/(dv or 1))
        if q['category']=='bank' and containing:hosts[h['index']]['hasBank']=True
        if q['category']in ['mall','department_store']and containing and q['kind']=='node'and hosts[h['index']]['group']!='mall':hosts[h['index']]['group']=q['category']
        pois.append(q)
    # The motor-vehicle graph retains original OSM connectivity, so bridges and
    # geometrically crossing but disconnected roads cannot create junctions.
    graph=defaultdict(dict);classes=defaultdict(set)
    for r in roads:
        for a,b in zip(r['ids'],r['ids'][1:]):
            d=math.dist(ns[a]['xy'],ns[b]['xy'])
            if d<=0:continue
            graph[a][b]=graph[b][a]=d;classes[a].add(r['category']);classes[b].add(r['category'])
    round_nodes={key for r in roads if r['tags'].get('junction')=='roundabout' for key in r['ids']}
    js={key for key,edges in graph.items() if len(edges)>=3 and key not in round_nodes and extent.covers(Point(ns[key]['xy']))}
    nearest={};heap=[]
    for key in js:nearest[key]=(0,key);heapq.heappush(heap,(0,key,key))
    while heap:
        dist,key,origin=heapq.heappop(heap)
        if nearest.get(key)!=(dist,origin):continue
        for to,d in graph[key].items():
            if dist+d<nearest.get(to,(math.inf,''))[0]:nearest[to]=(dist+d,origin);heapq.heappush(heap,(dist+d,to,origin))
    localjs={key:{'site':site,'id':key,'x':ns[key]['xy'][0],'y':ns[key]['xy'][1],
                  'degree':len(graph[key]),'road':min(classes[key],key=lambda c:RANK.get(c,99)),'signals':[]} for key in js}
    for key,nd in ns.items():
        if nd['tags'].get('highway')=='traffic_signals' and key in nearest and extent.covers(Point(nd['xy'])):
            d,origin=nearest[key]
            if not extra:signal_distances.append(d)
            localjs[origin]['signals'].append(d)
    if not extra:junctions.extend(localjs.values())
    walk_nodes={key for path in walks for key in path['ids']}
    for key in walk_nodes & graph.keys():
        if key in round_nodes or not extent.covers(Point(ns[key]['xy'])):continue
        t=ns[key]['tags'];marked=t.get('highway')=='crossing';signalised=t.get('highway')=='traffic_signals' or t.get('crossing')=='traffic_signals' or t.get('crossing:signals')=='yes'
        if not extra:crossings.append({'site':site,'id':key,'road':min(classes[key],key=lambda c:RANK.get(c,99)),'marked':marked,'signalised':signalised})
    fixture={'site':site,'extent':{'width':extent.bounds[2]-extent.bounds[0],'height':extent.bounds[3]-extent.bounds[1]},
             'rings':[[{'x':x,'y':y} for x,y in extent.exterior.coords]],'features':[],
             'observed':{c:[{'x':q['p'].x,'y':q['p'].y} for q in localpois if q['category']==c] for c in TYPES},
             'signals':[{'x':nd['xy'][0],'y':nd['xy'][1]} for nd in ns.values() if nd['tags'].get('highway')=='traffic_signals' and extent.covers(Point(nd['xy']))],
             'crossings':[{'x':nd['xy'][0],'y':nd['xy'][1]} for nd in ns.values() if nd['tags'].get('highway')=='crossing' and extent.covers(Point(nd['xy']))]}
    for h in buildings:
        fixture['features'].append({'id':h['key'],'name':h['tags'].get('name',''),'geometry':'polygon','role':'building','category':'building','hostUse':hosts[h['index']]['group'],'hostLand':h['land'],'rings':[[{'x':x,'y':y} for x,y in r.coords] for r in [h['shape'].exterior,*h['shape'].interiors]]})
    for r in roads:
        fixture['features'].append({'id':r['id'],'geometry':'line','role':'road','category':'street' if r['category']=='residential' else r['category'],
                                    'kinds':['ground']*(len(r['ids'])-1),'level':float(r['tags'].get('layer','0')) if re.fullmatch(r'-?\d+',r['tags'].get('layer','0')) else 0,'nodeIds':r['ids'],
                                    'roundabout':r['tags'].get('junction')=='roundabout','rings':[[{'x':x,'y':y} for x,y in r['shape'].coords]]})
    for r in walks:fixture['features'].append({'id':'walk'+r['id'],'geometry':'line','role':'path','category':r['tags']['highway'],'widthM':0,'kinds':['ground']*(len(r['ids'])-1),'rings':[[{'x':x,'y':y} for x,y in r['shape'].coords]]})
    fixtures.append(fixture)

preferred={}
for i,h in enumerate(hosts):
    if h['complete']:preferred[h['id']]=i
models={}
for c in TYPES:
    obs=list({q['id']:q for q in pois if q['category']==c}.values())
    if not obs:continue
    limit=quantile([q['distance'] for q in obs if not q['inside']],.9)
    accepted=[q for q in obs if preferred.get(hosts[q['host']]['id'])==q['host']and (q['inside'] or c not in OUTDOOR_TYPES and q['distance']<=limit) and not(q['kind']=='implicit' and any(other['host']==q['host'] and other['kind']!='implicit' for other in obs))]
    # Only deduplicate an actual duplicate POI. Different restaurants mapped as
    # areas in one mall, or a restaurant and a separate point restaurant in the
    # same building, remain separate observations.
    deduplicated=[]
    for q in accepted:
        if q['kind']=='area'and any(other['kind']=='node'and other['site']==q['site']and q['shape'].covers(other['p'])and (not q.get('tags',{}).get('level')or not other.get('tags',{}).get('level')or q['tags']['level']==other['tags']['level'])and (other['p'].equals(q['p'])or bool(q.get('tags',{}).get('name'))and q['tags'].get('name')==other.get('tags',{}).get('name'))for other in accepted):continue
        deduplicated.append(q)
        slots=hosts[q['host']]['slots'].setdefault(c,[])
        slots.append([round(q['u'],5),round(q['v'],5),q['inside'],q['kind'],q.get('tags',{}).get('level'),q['id']])
    accepted=deduplicated
    nn=[]
    for site in {q['site'] for q in obs}:
        pts=[q['p'] for q in obs if q['site']==site]
        if len(pts)>1:
            for i,p in enumerate(pts):
                ds=[p.distance(other) for j,other in enumerate(pts) if j!=i and not p.equals(other)]
                if ds:nn.append(min(ds))
    selected=[hosts[i]for i in preferred.values()]
    bygroup={g:{'hosts':sum(h['group']==g for h in selected),'occupied':sum(h['group']==g and bool(h['slots'].get(c)) for h in selected),
                'facilities':sum(len(h['slots'].get(c,[])) for h in selected if h['group']==g)} for g in sorted({h['group'] for h in selected})}
    models[c]={'count':len(obs),'nodes':sum(q['kind']=='node'for q in obs),'areas':sum(q['kind']=='area'for q in obs),'usable':len(accepted),'inside':sum(q['inside'] for q in accepted),
               'hostDistance90':limit,'minimumSpacing':quantile(nn,.1),'bandwidth':quantile(nn,.5),'groups':bygroup}
limit=quantile(signal_distances,.9)
signal_groups={}
for j in junctions:
    j['signalised']=any(d<=limit for d in j['signals'])
    key=j['road']+':'+str(min(j['degree'],4))
    entry=signal_groups.setdefault(key,{'junctions':0,'signalised':0});entry['junctions']+=1;entry['signalised']+=j['signalised']
for e in signal_groups.values():e['probability']=e['signalised']/e['junctions']
cross_groups={}
for c in crossings:
    e=cross_groups.setdefault(c['road'],{'candidates':0,'marked':0,'signalised':0,'markedSignalised':0});e['candidates']+=1;e['marked']+=c['marked'];e['signalised']+=c['signalised'];e['markedSignalised']+=c['marked'] and c['signalised']
for e in cross_groups.values():e['markProbability']=e['marked']/e['candidates'];e['signalProbability']=e['signalised']/e['candidates'];e['markedSignalProbability']=e['markedSignalised']/e['marked'] if e['marked'] else 0
allwidths=[x for v in widths.values() for x in v]
width_model={c:{'median':statistics.median(widths[c] or allwidths),'samples':len(widths[c])} for c in RANK}
training_hosts=[{k:v for k,v in hosts[i].items()if k!='complete'}for i in preferred.values()]
output={'version':4,'license':'ODbL-1.0','attribution':'© OpenStreetMap contributors','sources':sources,'hostSources':host_sources,'business':models,'hosts':training_hosts,'excludedPartialHosts':sum(not h['complete']for h in hosts),'mergedDuplicateHosts':sum(h['complete']for h in hosts)-len(training_hosts),
        'signals':{'count':len(signal_distances),'junctions':len(junctions),'associationDistance90':limit,'groups':signal_groups,
                   'globalProbability':sum(j['signalised'] for j in junctions)/len(junctions),'roadWidths':width_model,
                   'crossings':{'groups':cross_groups,'candidates':len(crossings),'marked':sum(c['marked'] for c in crossings),'signalised':sum(c['signalised'] for c in crossings)}}}
(OUT/'context-profiles.json').write_text(json.dumps(output,ensure_ascii=False,separators=(',',':')),encoding='utf8')
(OUT/'context-profiles-data.js').write_text('// OSM-derived database, ODbL-1.0. © OpenStreetMap contributors. Generated by fit-scatter-context.py.\nexport default '+json.dumps(output,ensure_ascii=False,separators=(',',':'))+';\n',encoding='utf8')
for f in fixtures:
    for r in f['features']:
        if r['role']=='road':r['widthM']=width_model[roadclass({'highway':'residential' if r['category']=='street' else r['category']})]['median']
    (AUDIT/(f['site']+'.fixture.json')).write_text(json.dumps(f,ensure_ascii=False,separators=(',',':')),encoding='utf8')
(AUDIT/'statistics.json').write_text(json.dumps({**{k:v for k,v in output.items() if k!='hosts'},'hostCount':len(training_hosts),'junctionObservations':junctions},ensure_ascii=False,indent=2),encoding='utf8')
print(json.dumps({'sources':len(sources),'hosts':len(hosts),'business':{c:{k:v for k,v in m.items() if k!='groups'} for c,m in models.items()},'signals':output['signals']},ensure_ascii=False,indent=2))
