import gzip,json,xml.etree.ElementTree as ET
from pathlib import Path
from collections import Counter
R=Path(__file__).resolve().parents[2];d=json.loads((R/'src/editor/scatter/context-profiles.json').read_text(encoding='utf8'))
for path in sorted((R/'.desktop-test/scatter-osm-2026-10-31').glob('*.xml.gz')):
 site=path.stem.split('.')[0];doc=ET.fromstring(gzip.decompress(path.read_bytes()));tagged=[]
 for el in doc:
  t={q.attrib['k']:q.attrib['v']for q in el.findall('tag')}
  if t.get('shop')in ['mall','department_store']or t.get('building')in ['mall','supermarket']:
   tagged.append((el.tag+'/'+el.attrib['id'],t.get('name'),t))
 print(site,tagged)
 print('hosts',[(h['id'],round(h['area']),{k:len(v)for k,v in h['slots'].items()})for h in d['hosts']if h['site']==site and(h['slots'].get('mall')or h['slots'].get('department_store'))])
