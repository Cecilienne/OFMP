"""Fetch small, attributed OSM railway extracts for alignment acceptance tests."""
import concurrent.futures, json, pathlib, urllib.parse, urllib.request, time, os
OUT=pathlib.Path('tests/fixtures/railway-real');OUT.mkdir(parents=True,exist_ok=True)
CASES=[
 ('thirsk-mainline','rail',(54.17,-1.40,54.27,-1.33)),
 ('newcastle-mainline','rail',(54.95,-1.65,54.99,-1.53)),
 ('wuppertal-mainline','rail',(51.23,7.05,51.28,7.24)),
 ('bernina-mountain','narrow_gauge',(46.37,10.03,46.41,10.10)),
 ('queens-subway','subway',(40.742,-73.947,40.752,-73.918)),
 ('portland-light-rail','light_rail',(45.510,-122.69,45.540,-122.65)),
 ('shanghai-subway','subway',(31.18,121.52,31.23,121.57)),
]
def fetch(case):
 name,kind,bounds=case;file=OUT/(name+'-osm.json')
 if file.exists():return name,'cached'
 query='[out:json][timeout:45];way[railway="'+kind+'"]('+','.join(map(str,bounds))+');out body geom;'
 for endpoint in ['https://overpass.private.coffee/api/interpreter','https://overpass-api.de/api/interpreter','https://overpass.kumi.systems/api/interpreter']:
  try:
   url=endpoint+'?'+urllib.parse.urlencode({'data':query})
   req=urllib.request.Request(url,headers={'User-Agent':'OFMP-alignment-research/0.5'})
   raw=json.load(urllib.request.urlopen(req,timeout=65))
   raw['ofmpSource']={'name':name,'railway':kind,'bounds':bounds,'query':query,'url':url,'attribution':'© OpenStreetMap contributors','license':'ODbL 1.0','downloadedUTC':time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime())}
   file.write_text(json.dumps(raw,ensure_ascii=False),encoding='utf8')
   return name,len(raw.get('elements',[]))
  except Exception as e:error=str(e)
 return name,error
with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
 for result in pool.map(fetch,[c for c in CASES if not os.getenv('OFMP_RAILWAY_DOWNLOAD_CASE') or c[0].startswith(os.getenv('OFMP_RAILWAY_DOWNLOAD_CASE'))]):print(json.dumps(result),flush=True)
