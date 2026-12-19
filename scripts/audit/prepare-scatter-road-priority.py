"""Summarize actual OSM road exposure and facility counts without copying POI layouts."""
import gzip,json,math,hashlib,xml.etree.ElementTree as ET
from collections import defaultdict,Counter
from pathlib import Path
from shapely.geometry import LineString,box,Point
ROOT=Path(__file__).resolve().parents[2]
RAW=ROOT/'.desktop-test/scatter-osm-2026-10-31'
OUT=ROOT/'.desktop-test/scatter-display-roads-2026-11-01'
HIGH={'trunk','primary','secondary','tertiary'}
bus=json.loads((ROOT/'src/editor/scatter/bus-profiles.json').read_text(encoding='utf-8'))
categories=json.loads((OUT/'facility-categories.json').read_text(encoding='utf-8'))
records=[];counts=defaultdict(Counter)
def tags(element):return {t.attrib['k']:t.attrib['v']for t in element.findall('tag')}
for file in sorted(RAW.glob('*.xml.gz')):
    site=file.name.split('.')[0];raw=gzip.decompress(file.read_bytes());root=ET.fromstring(raw)
    bounds=root.find('bounds').attrib;s,w,n,e=[float(bounds[k])for k in ['minlat','minlon','maxlat','maxlon']]
    lat=(s+n)/2;lon=(w+e)/2
    def xy(a):return ((float(a['lon'])-lon)*111319.49079327358*math.cos(math.radians(lat)),(float(a['lat'])-lat)*111319.49079327358)
    extent=box(*xy({'lat':s,'lon':w}),*xy({'lat':n,'lon':e}))
    ns={el.attrib['id']:xy(el.attrib) for el in root.findall('node')};roads=[];at_node=defaultdict(set)
    for element in root.findall('way'):
        t=tags(element);category=t.get('highway');ids=[nd.attrib['ref']for nd in element.findall('nd')if nd.attrib['ref']in ns]
        if category not in HIGH or len(ids)<2 or t.get('bridge')in ['yes','viaduct']or t.get('tunnel')=='yes'or t.get('access')in ['private','no']or t.get('motorroad')=='yes':continue
        shape=LineString([ns[id]for id in ids]);length=shape.intersection(extent).length
        if length<=0:continue
        id=element.attrib['id'];oneway=t.get('oneway','no')in ['yes','1','true','-1']
        roads.append({'id':id,'category':category,'lengthM':length,'oneway':oneway,'boundaryOpen':not extent.covers(Point(shape.coords[0]))or not extent.covers(Point(shape.coords[-1]))})
        for node in ids:
            if extent.covers(Point(ns[node])):at_node[node].add(id)
    groups=[{'id':id,'roads':sorted(ids)}for id,ids in at_node.items()if len(ids)>1]
    observations=[q for q in bus['observations']if q['site']==site]
    records.append({'site':site,'sha256':hashlib.sha256(raw).hexdigest(),'roads':roads,'junctions':groups,'stops':observations})
    for element in root:
        if element.tag not in ['node','way','relation']:continue
        t=tags(element)
        for category in categories:
            if all(t.get(k)==v for k,v in category['osm'].items()):counts[category['id']][site]+=1
(OUT/'road-exposure-records.json').write_text(json.dumps(records,separators=(',',':')),encoding='utf-8')
summary=[{'id':category['id'],'name':category['name'],'counts':dict(counts[category['id']]),'total':sum(counts[category['id']].values()),'sites':len(counts[category['id']])}for category in categories]
(OUT/'facility-osm-counts.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps({'sites':len(records),'roads':sum(len(row['roads'])for row in records),'platforms':sum(len(row['stops'])for row in records),'facilityTypesWithObservations':sum(row['total']>0 for row in summary)}))
