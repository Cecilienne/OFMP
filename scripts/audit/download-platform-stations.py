"""Small OSM station extracts used to review platform and railway interaction."""
import concurrent.futures, json, pathlib, urllib.parse, urllib.request, time

OUT = pathlib.Path('tests/fixtures/platform-stations')
OUT.mkdir(parents=True, exist_ok=True)
CASES = [
    ('tokyo', (35.675,139.762,35.689,139.775)),
    ('paris-est', (48.874,2.354,48.888,2.366)),
    ('shanghai-hongqiao', (31.185,121.309,31.207,121.323)),
]
def fetch(case):
    name, bounds = case
    file = OUT / (name+'.json')
    if file.exists(): return name, 'cached'
    query = '[out:json][timeout:35];way[railway~"^(rail|subway|light_rail|tram|platform)$"]('+','.join(map(str,bounds))+');out tags geom;'
    for endpoint in ['https://overpass.private.coffee/api/interpreter','https://overpass-api.de/api/interpreter','https://overpass.kumi.systems/api/interpreter']:
        try:
            url = endpoint+'?'+urllib.parse.urlencode({'data':query})
            req = urllib.request.Request(url, headers={'User-Agent':'OFMP-platform-research/0.5'})
            raw = json.load(urllib.request.urlopen(req, timeout=50))
            raw['source'] = {'url':url,'bounds':bounds,'attribution':'© OpenStreetMap contributors','license':'ODbL 1.0','downloadedUTC':time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime())}
            file.write_text(json.dumps(raw,ensure_ascii=False),encoding='utf8')
            return name, len(raw.get('elements',[]))
        except Exception as exc: error = str(exc)
    return name, error
with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
    for result in pool.map(fetch,CASES): print(json.dumps(result),flush=True)
