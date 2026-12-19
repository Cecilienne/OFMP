"""Fit empirical placement profiles; no invented density or separation constants."""
import pathlib,json,math,statistics,hashlib
from shapely.geometry import Point,LineString,Polygon,box
from shapely.ops import unary_union
from shapely.strtree import STRtree
ROOT=pathlib.Path(__file__).resolve().parents[2];RAW=ROOT/'.desktop-test/scatter-osm-2026-10-31'
OUT=ROOT/'src/editor/scatter';OUT.mkdir(parents=True,exist_ok=True)
types=['bench','waste_basket','drinking_water','bicycle_parking','vending_machine','toilets','cafe','restaurant','atm','convenience','supermarket','parking','hospital','school']
report=[];profiles={k:{'park':{'samples':[],'observations':[]},'urban':{'samples':[],'observations':[]}} for k in types}
q=lambda a,p: sorted(a)[round((len(a)-1)*p)] if a else None
for metaPath in sorted(RAW.glob('*.meta.json')):
    meta=json.loads(metaPath.read_text());name=meta['site'];data=json.loads((RAW/(name+'.json')).read_text(encoding='utf8'))['elements']
    south,west,north,east=meta['bbox'];lat=(south+north)/2;lon=(west+east)/2
    xy=lambda p: ((p['lon']-lon)*111319.49079327358*math.cos(math.radians(lat)),(p['lat']-lat)*111319.49079327358)
    bounds=box(*xy({'lat':south,'lon':west}),*xy({'lat':north,'lon':east}))
    paths=[];parks=[];buildings=[];nodes={k:[] for k in types};areaCounts={k:0 for k in types}
    ways={str(f['id']):f for f in data if f['type']=='way'}
    def polygon(f):
        pts=[xy(p) for p in f.get('geometry',[])];
        if len(pts)<4 or pts[0]!=pts[-1]:return None
        p=Polygon(pts);return p if p.is_valid and p.area else None
    for f in data:
        t=f['tags'];kind=t.get('amenity',t.get('shop'))
        if f['type']=='node' and kind in nodes:
            p=Point(xy(f))
            if bounds.contains(p):nodes[kind].append((f,p))
        if f['type']=='way':
            pts=[xy(p) for p in f.get('geometry',[])]
            if len(pts)>1 and t.get('highway') in ['footway','path','pedestrian','steps'] and t.get('area')!='yes' and t.get('access') not in ['private','no'] and t.get('tunnel')!='yes' and t.get('bridge') not in ['yes','viaduct']:paths.append(LineString(pts))
            p=polygon(f)
            if p is not None:
                if t.get('leisure') in ['park','garden','recreation_ground'] or t.get('landuse') in ['village_green','recreation_ground']:parks.append(p)
                if t.get('building'):buildings.append(p)
                if kind in areaCounts and bounds.intersects(p):areaCounts[kind]+=1
        if f['type']=='relation' and t.get('leisure') in ['park','garden']:
            from shapely.ops import polygonize
            lines=[LineString([xy(p) for p in ways[m['ref']].get('geometry',[])]) for m in f.get('members',[]) if m.get('type')=='way' and m.get('role') in ['outer',''] and m['ref'] in ways and len(ways[m['ref']].get('geometry',[]))>1]
            if lines:parks.extend(polygonize(unary_union(lines)))
    if not paths:continue
    network=unary_union(paths).intersection(bounds);park=unary_union(parks).intersection(bounds)
    lengths={'park':network.intersection(park).length,'urban':network.difference(park).length}
    def surfaces(g):
        return [g] if g.geom_type=='Polygon' else list(g.geoms) if hasattr(g,'geoms') else []
    features=[{'id':'path'+str(i),'category':'footway','role':'path','geometry':'line','widthM':0,'kinds':['ground']*(len(line.coords)-1),'rings':[[{'x':x,'y':y} for x,y in line.coords]]} for i,line in enumerate(paths)]
    for role,polygons in [('land',surfaces(park)),('building',buildings)]:
        for i,p in enumerate(polygons):
            if p.geom_type!='Polygon':continue
            features.append({'id':role+str(i),'category':'park' if role=='land' else 'building','role':role,'geometry':'polygon','rings':[[{'x':x,'y':y} for x,y in r.coords] for r in [p.exterior,*p.interiors]]})
    fixture={'site':name,'bbox':meta['bbox'],'snapshot':{'extent':{'width':bounds.bounds[2]-bounds.bounds[0],'height':bounds.bounds[3]-bounds.bounds[1]},'features':features},'rings':[[{'x':x,'y':y} for x,y in bounds.exterior.coords]],'existing':{k:[{'x':p.x,'y':p.y} for f,p in v] for k,v in nodes.items()}}
    (RAW/(name+'.fixture.json')).write_text(json.dumps(fixture,separators=(',',':')),encoding='utf8')
    pathTree=STRtree(paths);buildingTree=STRtree(buildings) if buildings else None
    for kind,items in nodes.items():
        counts={'park':0,'urban':0};obs=[]
        for f,p in items:
            context='park' if park.covers(p) else 'urban';counts[context]+=1
            line=paths[int(pathTree.nearest(p))];d=p.distance(line)
            others=[p.distance(other) for of,other in items if of['id']!=f['id']];nn=min(others) if others else None
            inBuilding=bool(buildingTree is not None and any(buildings[int(i)].covers(p) for i in buildingTree.query(p)))
            at=line.project(p);a=line.interpolate(max(0,at-.001));b=line.interpolate(min(line.length,at+.001));near=line.interpolate(at)
            sign=1 if (b.x-a.x)*(p.y-near.y)-(b.y-a.y)*(p.x-near.x)>=0 else -1
            norm=math.hypot(b.x-a.x,b.y-a.y) or 1
            observation={'id':f['id'],'x':p.x,'y':p.y,'anchorX':near.x,'anchorY':near.y,'ux':(b.x-a.x)/norm,'uy':(b.y-a.y)/norm,'pathDistance':d,'signedOffset':sign*d,'nearestSame':nn,'inBuilding':inBuilding,'site':name}
            profiles[kind][context]['observations'].append(observation);obs.append(observation)
        for context in counts:
            if lengths[context]>0:profiles[kind][context]['samples'].append({'site':name,'count':counts[context],'pathLength':lengths[context],'densityPerKm':1000*counts[context]/lengths[context]})
        report.append({'site':name,'kind':kind,'pointCount':len(items),'areaCount':areaCounts[kind],'parkPoints':counts['park'],'pathDistanceMedian':q([o['pathDistance'] for o in obs],.5),'pathDistance90':q([o['pathDistance'] for o in obs],.9),'insideBuilding':sum(o['inBuilding'] for o in obs)})
output={'version':1,'license':'ODbL-1.0','attribution':'© OpenStreetMap contributors','sources':[json.loads(p.read_text()) for p in sorted(RAW.glob('*.meta.json'))],'profiles':{}}
for kind in ['bench','waste_basket']:
    output['profiles'][kind]={}
    for context,entry in profiles[kind].items():
        obs=entry['observations'];samples=entry['samples'];dist=[o['pathDistance'] for o in obs];nn=[o['nearestSame'] for o in obs if o['nearestSame'] is not None and o['nearestSame']>0]
        if not obs or not nn:continue
        # Exclude distant off-network observations from the path-following model,
        # while reporting every observation above. The retained range is empirical.
        limit=q(dist,.9);usable=[o for o in obs if o['pathDistance']<=limit and not o['inBuilding']]
        bandwidth=q(nn,.5);parents=list(range(len(usable)))
        def root(i):
            while parents[i]!=i:parents[i]=parents[parents[i]];i=parents[i]
            return i
        for i,a in enumerate(usable):
            for j in range(i):
                b=usable[j]
                if a['site']==b['site'] and math.hypot(a['x']-b['x'],a['y']-b['y'])<=bandwidth:parents[root(i)]=root(j)
        groups={}
        for i,o in enumerate(usable):groups.setdefault(root(i),[]).append(o)
        patterns=[]
        for group in groups.values():
            base=group[0];ux=base['ux'];uy=base['uy']
            patterns.append({'site':base['site'],'ids':[o['id'] for o in group],'members':[{'along':(o['x']-base['anchorX'])*ux+(o['y']-base['anchorY'])*uy,'offset':-(o['x']-base['anchorX'])*uy+(o['y']-base['anchorY'])*ux} for o in group]})
        output['profiles'][kind][context]={'count':len(obs),'usable':len(usable),'densityPerKm':1000*len(usable)/sum(s['pathLength'] for s in samples),'offsets':sorted(o['signedOffset'] for o in usable),'minimumSpacing':q(nn,.1),'bandwidth':bandwidth,'sites':samples,'pathDistance90':limit,'patterns':patterns}
(OUT/'osm-profiles.json').write_text(json.dumps(output,ensure_ascii=False,indent=2),encoding='utf8')
(OUT/'osm-profiles-data.js').write_text('// Derived OSM database, ODbL-1.0. © OpenStreetMap contributors. Generated by scripts/audit/fit-scatter-osm.py.\nexport default '+json.dumps(output,ensure_ascii=False,separators=(',',':'))+';\n',encoding='utf8')
(RAW/'statistics.json').write_text(json.dumps({'summary':report,'profiles':profiles},ensure_ascii=False,indent=2),encoding='utf8')
print(json.dumps({'sources':len(output['sources']),'summary':report,'fitted':{k:{c:{f:v for f,v in p.items() if f not in ['offsets','sites']} for c,p in s.items()} for k,s in output['profiles'].items()}},ensure_ascii=False,indent=2))
