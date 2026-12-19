"""Complete the known shopping-centre footprints cut by the first API boxes."""
import gzip,json,math,hashlib,datetime,xml.etree.ElementTree as ET
from pathlib import Path
import requests
R=Path(__file__).resolve().parents[2];raw=R/'.desktop-test/scatter-osm-2026-10-31';out=R/'.desktop-test/scatter-hosts-2026-10-31/raw';out.mkdir(parents=True,exist_ok=True)
data=json.loads((R/'src/editor/scatter/bus-profiles.json').read_text(encoding='utf8'));margin=data['urban']['buildingCenterDistance95']+data['urban']['roadWidth90'];records=[]
targets=[('berlin','380104430','mall-berlin'),('shanghai','51317339','mall-new-world'),('shanghai','372180394','mall-shanghai-plaza'),('shanghai','257424587','mall-times-square'),('shanghai','445860579','mall-raffles'),('tokyo','139070534','mall-omotesando')]
session=requests.Session();session.headers['User-Agent']='OFMP-scatter-source-audit/0.5 (OSM contributor data study)'
for site,wayid,name in targets:
 doc=ET.fromstring(gzip.decompress((raw/(site+'.xml.gz')).read_bytes()));nodes={n.attrib['id']:n.attrib for n in doc.findall('node')};way=next(w for w in doc.findall('way')if w.attrib['id']==wayid);ps=[nodes[n.attrib['ref']]for n in way.findall('nd')];lats=[float(p['lat'])for p in ps];lons=[float(p['lon'])for p in ps];lat=sum(lats)/len(lats);dy=margin/111319.49079327358;dx=dy/math.cos(math.radians(lat));bbox=[min(lons)-dx,min(lats)-dy,max(lons)+dx,max(lats)+dy];url='https://api.openstreetmap.org/api/0.6/map?bbox='+','.join(f'{v:.8f}'for v in bbox);path=out/(name+'.xml.gz')
 if not path.exists():
  response=session.get(url,timeout=120);response.raise_for_status();ET.fromstring(response.content);path.write_bytes(gzip.compress(response.content))
 content=gzip.decompress(path.read_bytes());records.append({'site':name,'parentSite':site,'target':'way/'+wayid,'url':url,'sha256':hashlib.sha256(content).hexdigest(),'cachedFileUTC':datetime.datetime.fromtimestamp(path.stat().st_mtime,datetime.timezone.utc).isoformat(),'marginM':margin});print(name,len(content),flush=True)
(out.parent/'sources.json').write_text(json.dumps(records,indent=2),encoding='utf8')
