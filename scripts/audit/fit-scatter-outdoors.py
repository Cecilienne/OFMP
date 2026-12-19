"""Fit outdoor POI rates, route offsets and spacing from six complete OSM samples.
Only aggregate distributions are exported. No source point positions are retained.
"""
import gzip, hashlib, json, math, statistics
import xml.etree.ElementTree as ET
from collections import defaultdict
from pathlib import Path
from shapely.geometry import Point, LineString, Polygon, box
from shapely.ops import unary_union, polygonize
from shapely.strtree import STRtree

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'src/editor/scatter'
KINDS = [k for k in json.loads((OUT/'scatter-kinds.json').read_text(encoding='utf8'))['types'] if k['outdoor']]
WIDTHS = json.loads((OUT/'context-profiles.json').read_text(encoding='utf8'))['signals']['roadWidths']
WALK = {'footway','path','pedestrian','steps','cycleway'}
STREET = {'primary','secondary','tertiary','unclassified','residential','living_street','service'}
AREA_CONTEXTS = {'green','plaza','parking'}
exposure = defaultdict(float); samples = defaultdict(list); observations = defaultdict(list); sources = []

def tags(el): return {t.attrib['k']:t.attrib['v'] for t in el.findall('tag')}
def land(t):
    if t.get('leisure') in {'park','garden','recreation_ground','nature_reserve'} or t.get('landuse') in {'grass','recreation_ground','village_green','forest'} or t.get('natural') in {'wood','grassland','scrub'}: return 'green'
    if t.get('highway') == 'pedestrian' and t.get('area') == 'yes' or t.get('place') == 'square': return 'plaza'
    if t.get('amenity') == 'parking': return 'parking'
    if t.get('landuse') in {'retail','commercial'}: return 'commercial'
    if t.get('landuse') == 'residential': return 'residential'
    return None
def quantile(xs,p):
    xs=sorted(xs); return xs[round((len(xs)-1)*p)] if xs else 0
def empirical(xs):
    return [round(quantile(xs,i/32),4) for i in range(33)] if xs else []
def polygon(coords):
    if len(coords)<4 or coords[0]!=coords[-1]: return None
    shape=Polygon(coords)
    return shape if shape.is_valid and shape.area else None

for path in sorted((ROOT/'.desktop-test/scatter-osm-2026-10-31').glob('*.xml.gz')):
    raw=gzip.decompress(path.read_bytes()); doc=ET.fromstring(raw); site=path.name.split('.')[0]
    b=doc.find('bounds').attrib; s,w,n,e=[float(b[k])for k in ['minlat','minlon','maxlat','maxlon']]
    lat=(s+n)/2; lon=(w+e)/2
    def xy(a): return ((float(a['lon'])-lon)*111319.49079327358*math.cos(math.radians(lat)),(float(a['lat'])-lat)*111319.49079327358)
    extent=box(*xy({'lat':s,'lon':w}),*xy({'lat':n,'lon':e}))
    nodes={el.attrib['id']:xy(el.attrib)for el in doc.findall('node')}; ways={}; buildings=[]; lands=[]; routes=[]; decks=[]; pois=defaultdict(list)
    def poi(t,p):
        if not extent.covers(p): return
        for kind in KINDS:
            if all(t.get(k)==v for k,v in kind['osm'].items()): pois[kind['id']].append(p)
    for el in doc.findall('node'): poi(tags(el),Point(nodes[el.attrib['id']]))
    for el in doc.findall('way'):
        t=tags(el); coords=[nodes[nd.attrib['ref']]for nd in el.findall('nd')if nd.attrib['ref']in nodes]
        if len(coords)<2: continue
        ways[el.attrib['id']]=coords; shape=polygon(coords)
        if shape is not None:
            if t.get('building') and t['building']!='no': buildings.append(shape)
            context=land(t)
            if context: lands.append((context,shape))
            poi(t,shape.representative_point())
        category=t.get('highway')
        if category not in WALK|STREET or t.get('area')=='yes' or t.get('bridge')in {'yes','viaduct'} or t.get('tunnel')=='yes' or t.get('access')in {'private','no'} or t.get('motorroad')=='yes': continue
        shape=LineString(coords).intersection(extent)
        if shape.is_empty: continue
        try: width=float(t.get('width','').replace('m','').strip())
        except ValueError: width=WIDTHS.get(category,{}).get('median',0)
        radius=0 if category in WALK else width/2
        routes.append(('walk' if category in WALK else 'street',shape,radius))
        if radius: decks.append(shape.buffer(radius))
    for el in doc.findall('relation'):
        t=tags(el)
        if t.get('type')!='multipolygon': continue
        outer=[]; inner=[]
        for member in el.findall('member'):
            coords=ways.get(member.attrib['ref'])
            if member.attrib['type']=='way' and coords:
                (inner if member.attrib.get('role')=='inner' else outer).append(LineString(coords))
        if not outer: continue
        shape=unary_union(list(polygonize(outer)))
        if inner: shape=shape.difference(unary_union(list(polygonize(inner))))
        if shape.is_empty or not shape.is_valid: continue
        if t.get('building') and t['building']!='no': buildings.append(shape)
        context=land(t)
        if context: lands.append((context,shape))
        poi(t,shape.representative_point())
    building_mask=unary_union(buildings); deck_mask=unary_union(decks)
    remaining=extent; contexts={}
    for context in ['plaza','parking','green','commercial','residential']:
        shape=unary_union([shape for kind,shape in lands if kind==context]).intersection(remaining)
        contexts[context]=shape; remaining=remaining.difference(shape)
    contexts['other']=remaining
    def context_at(p): return next((kind for kind,shape in contexts.items()if shape.covers(p)),'other')
    route_shapes=[route[1]for route in routes]; route_tree=STRtree(route_shapes)
    for context,shape in contexts.items():
        if context in AREA_CONTEXTS:
            exposure[(context,'area')]+=shape.difference(building_mask).difference(deck_mask).area
        for kind,route,radius in routes:
            exposure[(context,kind)]+=route.intersection(shape).length
    for category,positions in pois.items():
        positions=[p for p in positions if not building_mask.covers(p)]
        # Identical mapping representations count once; this also removes way/node duplicates.
        positions=list({(round(p.x,3),round(p.y,3)):p for p in positions}.values())
        tree=STRtree(positions); nearest=[]
        for p in positions:
            q=tree.query_nearest(p,exclusive=True,all_matches=False)
            if len(q): nearest.append(p.distance(positions[int(q[0])]))
        spacing=quantile(nearest,.5)
        samples[category].extend(nearest)
        for p in positions:
            context=context_at(p); q=int(route_tree.nearest(p))if routes else None
            route=routes[q]if q is not None else None
            distance=max(0,p.distance(route[1])-route[2])if route else math.inf
            if route and (distance<=spacing or context not in AREA_CONTEXTS):
                observations[category].append({'context':context,'mode':route[0],'offset':distance,'site':site})
            elif context in AREA_CONTEXTS:
                observations[category].append({'context':context,'mode':'area','site':site})
    sources.append({'site':site,'bbox':[w,s,e,n],'sha256':hashlib.sha256(raw).hexdigest(),'url':f'https://api.openstreetmap.org/api/0.6/map?bbox={w},{s},{e},{n}'})

profiles={}
for kind in KINDS:
    category=kind['id']; rows=observations[category]; cells={}
    for context,mode in exposure:
        matching=[r for r in rows if r['context']==context and r['mode']==mode]
        if not matching or not exposure[(context,mode)]: continue
        cells[context+':'+mode]={'count':len(matching),'exposure':round(exposure[(context,mode)],3),'rate':len(matching)/exposure[(context,mode)],'offsets':empirical([r['offset']for r in matching if 'offset'in r]),'sites':len({r['site']for r in matching})}
    profiles[category]={'observations':len(rows),'spacing':empirical(samples[category]),'minimumSpacing':round(quantile([d for d in samples[category]if d>0],.1),4),'cells':cells}
result={'version':1,'license':'ODbL-1.0','attribution':'© OpenStreetMap contributors','sources':sources,'method':{'routeAssignment':'nearest public ground-level walk or street edge; use area if farther than observed same-kind median nearest-neighbour distance in green/plaza/parking','rates':'counts divided by observed route length or unoccupied land area; unobserved context/mode combinations are not enabled','spacing':'observed same-kind nearest-neighbour quantiles; source coordinates are never exported'},'profiles':profiles}
text=json.dumps(result,separators=(',',':'),ensure_ascii=False)
(OUT/'outdoor-profiles.json').write_text(text+'\n',encoding='utf8')
(OUT/'outdoor-profiles-data.js').write_text('// Aggregate statistics fitted from OSM; see outdoor-profiles.json and LICENSE.md.\nexport default '+text+';\n',encoding='utf8')
print(json.dumps({k:{'observations':v['observations'],'cells':len(v['cells']),'minimumSpacing':v['minimumSpacing']}for k,v in profiles.items()}))
