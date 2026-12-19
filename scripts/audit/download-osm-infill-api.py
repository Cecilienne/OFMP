"""Read small complete map extracts after Overpass endpoints were unavailable."""
import json, urllib.request
from pathlib import Path
from datetime import datetime, timezone
import xml.etree.ElementTree as ET
OUT = Path(__file__).resolve().parents[2] / '.desktop-test/infill-shapes-2026-10-30/osm'
OUT.mkdir(parents=True, exist_ok=True)
SITES = {'berlin': (13.410,52.537,13.414,52.540), 'tokyo': (139.652,35.646,139.657,35.650),
         'portland': (-122.655,45.514,-122.649,45.519), 'paris': (2.336,48.881,2.342,48.886)}
records=[]
for name,bbox in SITES.items():
    target=OUT/(name+'.osm')
    url='https://api.openstreetmap.org/api/0.6/map?bbox='+','.join(map(str,bbox))
    if not target.exists():
        request=urllib.request.Request(url,headers={'User-Agent':'OFMP-local-shape-audit/0.5'})
        with urllib.request.urlopen(request,timeout=35) as response: target.write_bytes(response.read())
    data=ET.fromstring(target.read_bytes())
    records.append({'name':name,'url':url,'bbox':bbox,'nodes':len(data.findall('node')),
        'ways':len(data.findall('way')),'relations':len(data.findall('relation')),
        'attribution':'© OpenStreetMap contributors','license':'https://www.openstreetmap.org/copyright'})
    print(name,records[-1]['nodes'],records[-1]['ways'],records[-1]['relations'],flush=True)
(OUT/'api-sources.json').write_text(json.dumps({'downloaded':datetime.now(timezone.utc).isoformat(),'samples':records},indent=2),encoding='utf8')
