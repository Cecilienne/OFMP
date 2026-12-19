"""Independent GEOS check of the native UI's generated stations."""
import json
from pathlib import Path
from shapely.geometry import Point, LineString, Polygon
from shapely.ops import unary_union
from shapely.strtree import STRtree

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / '.desktop-test/editor-mobile-style-2026-11-01'
log = (OUT/'bus-native-delivery.log').read_text(encoding='utf8')
run = json.loads(next(line for line in reversed(log.splitlines()) if line.startswith('{"output":')))
assert not run['errors'] and all(row['pass'] for row in run['results'])
project = json.loads((Path(run['output'])/'scatter-demo.ofmp').read_text(encoding='utf8'))
example = json.loads((OUT/'bus-city-example.json').read_text(encoding='utf8'))
features = example['snapshot']['features']

def polygon(rings):
    p = Polygon([(p['x'], p['y']) for p in rings[0]], [[(p['x'], p['y']) for p in ring] for ring in rings[1:]])
    return p if p.is_valid else p.buffer(0)

islands = [polygon(f['rings']) for f in features if f['role'] == 'island']
obstacles, kinds = [], []
for feature in features:
    if feature['geometry'] == 'polygon' and feature['role'] in ['building', 'water']:
        p = polygon(feature['rings'])
        if feature['role'] == 'water':
            p = p.difference(unary_union([i for i in islands if i.area < p.area]))
        obstacles.append(p); kinds.append(feature['role'])
    elif feature['geometry'] == 'line' and feature['role'] in ['road', 'rail', 'waterLine']:
        points = feature['rings'][0]
        for i in range(1, len(points)):
            if feature['role'] == 'road' and feature['kinds'][i-1] != 'ground':
                continue
            line = LineString([(p['x'], p['y']) for p in points[i-1:i+1]])
            obstacles.append(line.buffer(feature['widthM']/2)); kinds.append(feature['role'])
tree = STRtree(obstacles)
mask = unary_union([polygon(rings) for rings in example['region']['parts']])
violations = []
generated = [f for f in project['features'] if f['category'] == 'bus_stop' and f.get('extensions', {}).get('scatter')]
for feature in generated:
    p = Point(project['nodes'][feature['nodes'][0]]['x'], project['nodes'][feature['nodes'][0]]['y'])
    if not mask.buffer(1e-6).covers(p):
        violations.append({'id': feature['id'], 'kind': 'outside-scope'})
    for index in tree.query(p):
        if obstacles[int(index)].buffer(-1e-6).contains(p):
            violations.append({'id': feature['id'], 'kind': kinds[int(index)]})
result = {'generated': len(generated), 'existing': sum(f['category']=='bus_stop' for f in project['features'])-len(generated), 'violations': violations}
(OUT/'bus-native-independent-geometry.json').write_text(json.dumps(result, indent=2), encoding='utf8')
print(json.dumps(result))
assert not violations
