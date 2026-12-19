"""Small, reproducible OSM samples. Raw OSM data is ODbL, © OpenStreetMap contributors."""
import json, pathlib, hashlib, time, requests, datetime

ROOT = pathlib.Path(__file__).resolve().parents[2]
OUT = ROOT / '.desktop-test/scatter-osm-2026-10-31'
OUT.mkdir(parents=True, exist_ok=True)
SITES = [
 ('berlin',52.515,13.380), ('paris',48.862,2.331),
 ('london',51.505,-0.139), ('new-york',40.774,-73.974),
 ('tokyo',35.671,139.700), ('shanghai',31.232,121.472),
]
for name,lat,lon in SITES:
    dest=OUT/(name+'.json')
    if dest.exists(): continue
    bbox=[lat-.009,lon-.014,lat+.009,lon+.014]
    box=','.join(map(str,bbox))
    query=f'''[out:json][timeout:50];(
      node[amenity~"^(bench|waste_basket|drinking_water|bicycle_parking|vending_machine|toilets|cafe|restaurant|atm)$"]({box});
      node[shop~"^(convenience|supermarket)$"]({box});
      way[highway]({box});way[building]({box});way[landuse]({box});
      way[leisure]({box});way[natural=water]({box});way[waterway]({box});
      way[amenity]({box});relation[leisure=park]({box});
    );out geom;'''
    for endpoint in ['https://overpass-api.de/api/interpreter','https://overpass.kumi.systems/api/interpreter','https://overpass.private.coffee/api/interpreter']:
        try:
            r=requests.post(endpoint,data={'data':query},headers={'User-Agent':'OFMP spatial research / local development'},timeout=65)
            r.raise_for_status();data=r.json()
            if 'remark' in data: raise ValueError(data['remark'])
            raw=r.content;dest.write_bytes(raw)
            meta={'site':name,'bbox':bbox,'endpoint':endpoint,'query':query,'retrievedUTC':datetime.datetime.now(datetime.timezone.utc).isoformat(),'sha256':hashlib.sha256(raw).hexdigest(),'elements':len(data['elements']),'license':'ODbL-1.0','attribution':'© OpenStreetMap contributors'}
            (OUT/(name+'.meta.json')).write_text(json.dumps(meta,indent=2),encoding='utf8')
            print(name,len(data['elements']),len(raw),flush=True);break
        except Exception as e: print(name,endpoint,str(e)[:160],flush=True)
