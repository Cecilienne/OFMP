"""Restore access/indoor metadata and pedestrian squares for facade fitting."""
import gzip,json,xml.etree.ElementTree as ET
from pathlib import Path
R=Path(__file__).resolve().parents[2];D=R/'.desktop-test/scatter-frontages-2026-10-31';D.mkdir(parents=True,exist_ok=True);profile=json.loads((R/'src/editor/scatter/context-profiles.json').read_text(encoding='utf8'))
for source in profile['sources']+profile['hostSources']:
 site=source['site'];base=R/('.desktop-test/scatter-hosts-2026-10-31/raw'if site.startswith('mall-')else'.desktop-test/scatter-osm-2026-10-31');doc=ET.fromstring(gzip.decompress((base/(site+'.xml.gz')).read_bytes()));ways={w.attrib['id']:w for w in doc.findall('way')};ns={n.attrib['id']:n.attrib for n in doc.findall('node')};fixture=json.loads((R/'.desktop-test/scatter-context-2026-10-31'/(site+'.fixture.json')).read_text(encoding='utf8'));seen=set()
 for f in fixture['features']:
  if f['role']not in ['road','path']:continue
  key=f['id'].removeprefix('walk');w=ways.get(key)
  if w is None:continue
  seen.add(key);tags={t.attrib['k']:t.attrib['v']for t in w.findall('tag')};f.update(indoor=tags.get('indoor','no'),access=tags.get('access','yes'),motorroad=tags.get('motorroad','no'),location=tags.get('location','surface'));f['level']=float(tags.get('layer','0')) if tags.get('layer','0').lstrip('-').isdigit() else 0
 b=doc.find('bounds').attrib;s,w,n,e=[float(b[k])for k in ['minlat','minlon','maxlat','maxlon']];lat=(s+n)/2;lon=(w+e)/2
 import math
 def xy(a):return{'x':(float(a['lon'])-lon)*111319.49079327358*math.cos(math.radians(lat)),'y':(float(a['lat'])-lat)*111319.49079327358}
 for key,way in ways.items():
  t={q.attrib['k']:q.attrib['v']for q in way.findall('tag')}
  if key in seen or t.get('highway')!='pedestrian'or t.get('area')!='yes':continue
  ps=[xy(ns[q.attrib['ref']])for q in way.findall('nd')if q.attrib['ref']in ns]
  if len(ps)<4:continue
  fixture['features'].append({'id':'square'+key,'geometry':'polygon','role':'path','category':'pedestrian','widthM':0,'rings':[ps],'kinds':['ground']*(len(ps)-1),'access':t.get('access','yes'),'indoor':t.get('indoor','no')})
 (D/(site+'.fixture.json')).write_text(json.dumps(fixture,ensure_ascii=False,separators=(',',':')),encoding='utf8')
print('prepared',len(profile['sources']+profile['hostSources']),'complete OSM fixtures')
