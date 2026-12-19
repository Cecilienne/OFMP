"""Small read-only OSM samples for land-outline and row-generation audits."""
import json
from pathlib import Path
from datetime import datetime, timezone
import urllib.parse
import urllib.request

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / '.desktop-test' / 'infill-shapes-2026-10-30' / 'osm'
OUT.mkdir(parents=True, exist_ok=True)
SITES = {
    'berlin': (52.535, 13.407, 52.543, 13.421),
    'tokyo': (35.643, 139.650, 35.652, 139.663),
    'portland': (45.512, -122.655, 45.521, -122.642),
    'paris': (48.880, 2.332, 48.888, 2.346),
}
ENDPOINTS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter']
records = []
for name, bbox in SITES.items():
    query = '[out:json][timeout:25];(' + ''.join(
        'way' + tag + '(' + ','.join(map(str, bbox)) + ');' for tag in [
            '[building]', '[highway]', '[landuse~"^(grass|recreation_ground)$"]',
            '[leisure~"^(park|garden)$"]', '[amenity=parking]',
        ]) + ');out geom;'
    target = OUT / (name + '.json')
    if target.exists():
        data = json.loads(target.read_text(encoding='utf8'))
        endpoint = 'cached original response'
    else:
        for endpoint in ENDPOINTS:
            try:
                req = urllib.request.Request(endpoint + '?data=' + urllib.parse.quote(query),
                    headers={'User-Agent': 'OFMP-local-shape-audit/0.5 (read-only OSM comparison)'})
                with urllib.request.urlopen(req, timeout=40) as response:
                    raw = response.read()
                data = json.loads(raw)
                if data.get('remark'):
                    raise RuntimeError(data['remark'])
                target.write_bytes(raw)
                break
            except Exception as exc:
                print(name, endpoint, repr(exc), flush=True)
        else:
            records.append({'name': name, 'failed': True})
            continue
    records.append({'name': name, 'bbox': bbox, 'endpoint': endpoint, 'query': query,
        'elements': len(data['elements']), 'osmTimestamp': data.get('osm3s', {}).get('timestamp_osm_base'),
        'attribution': '© OpenStreetMap contributors', 'license': 'https://www.openstreetmap.org/copyright'})
    print(name, len(data['elements']), flush=True)
(OUT / 'sources.json').write_text(json.dumps({'downloaded': datetime.now(timezone.utc).isoformat(),
    'samples': records}, ensure_ascii=False, indent=2), encoding='utf8')
