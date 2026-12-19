import json
from pathlib import Path
from shapely.geometry import Polygon
from shapely.ops import unary_union
from shapely import make_valid
from shapely.validation import explain_validity

output=Path('.desktop-test/editor-performance-style-2026-11-01')
def shape(polygons):
    return unary_union([make_valid(Polygon(poly[0],poly[1:])) for poly in polygons])

results=[]
for row in json.loads((output/'independent-geometries.json').read_text(encoding='utf-8')):
    polygons=row.get('final',row['actual'])
    individual=[Polygon(poly[0],poly[1:]) for poly in polygons]
    actual=shape(polygons)
    expected=shape(row['expected'])
    raw=[Polygon(poly[0],poly[1:]) for poly in row['actual']]
    record={'kind':row['kind'],'case':row.get('name',row.get('i')),'fit':row.get('fit'),
            'valid':all(poly.is_valid for poly in individual),
            'rawStageValid':all(poly.is_valid for poly in raw),
            'rawStageReasons':[explain_validity(poly) for poly in raw if not poly.is_valid],
            'optimizedVsPreviousArea':shape(row['actual']).symmetric_difference(expected).area}
    if 'available' in row:record['outsideAvailable']=actual.difference(shape(row['available'])).area
    results.append(record)

for folder in sorted(output.glob('process-*'))[-2:]:
    file=folder/'results.json'
    if not file.exists():continue
    for row in json.loads(file.read_text(encoding='utf-8')):
        if not row.get('name','').startswith('land-fill'):continue
        for feature in row.get('features',[]):
            rings=[[(p['x'],p['y']) for p in ring] for ring in feature.get('rings',[feature['points']])]
            poly=Polygon(rings[0],rings[1:])
            results.append({'kind':'native-saved-land','case':row['name'],'folder':folder.name,'valid':poly.is_valid,'reason':explain_validity(poly)})
(output/'geos-validation-final.json').write_text(json.dumps(results,ensure_ascii=False,indent=2),encoding='utf-8')
assert all(row['valid'] for row in results),[row for row in results if not row['valid']]
assert all(row.get('optimizedVsPreviousArea',0)<.01 for row in results)
assert all(row.get('outsideAvailable',0)<.02 for row in results)
print(json.dumps({'cases':len(results),'valid':sum(row['valid'] for row in results),'maxAreaChange':max(row.get('optimizedVsPreviousArea',0) for row in results),'maxOutside':max(row.get('outsideAvailable',0) for row in results),'rawWeakContacts':sum(not row.get('rawStageValid',True) for row in results)}))
