"""Render measured OSM observations and seeded output; no synthetic basemap."""
import json
import gzip
import hashlib
from pathlib import Path
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib.collections import LineCollection, PolyCollection

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / '.desktop-test/scatter-osm-2026-10-31'
OUT = ROOT / '.workspace-artifacts/audit-evidence/facilities-scatter-2026-10-31'
OUT.mkdir(parents=True, exist_ok=True)
validation = json.loads((RAW / 'validation.json').read_text())
statistics = json.loads((RAW / 'statistics.json').read_text())
profiles = json.loads((ROOT / 'src/editor/scatter/osm-profiles.json').read_text(encoding='utf8'))
verified = []
extra = {name: {'tags': tags, 'sources': {}} for name, tags in {
    'tree': {'natural': 'tree'}, 'post_box': {'amenity': 'post_box'},
    'parcel_locker': {'amenity': 'parcel_locker'}, 'recycling': {'amenity': 'recycling'},
    'bollard': {'barrier': 'bollard'}, 'power_pole': {'power': 'pole'},
    'traffic_signals': {'highway': 'traffic_signals'}, 'telephone': {'amenity': 'telephone'},
    'bicycle_rental': {'amenity': 'bicycle_rental'},
}.items()}
for source in profiles['sources']:
    raw = (RAW / (source['site'] + '.json')).read_bytes() if source.get('endpoint') else gzip.decompress((RAW / (source['site'] + '.xml.gz')).read_bytes())
    digest = hashlib.sha256(raw).hexdigest()
    assert digest == source['sha256'], source['site'] + ': source snapshot hash mismatch'
    verified.append({'site': source['site'], 'sha256': digest, 'verified': True})
    # Paris queried a narrower node tag list. Do not misreport unqueried types as zero.
    if source.get('url'):
        south, west, north, east = source['bbox']
        nodes = [f for f in json.loads((RAW / (source['site'] + '.json')).read_text(encoding='utf8'))['elements'] if f['type'] == 'node' and south <= f['lat'] <= north and west <= f['lon'] <= east]
        for entry in extra.values():
            entry['sources'][source['site']] = sum(all(f['tags'].get(k) == v for k, v in entry['tags'].items()) for f in nodes)
for entry in extra.values():
    entry['fiveSourceTotal'] = sum(entry['sources'].values())
    entry['unqueriedSources'] = ['paris']
summary = {'sources': profiles['sources'], 'observations': statistics['summary'],
           'verifiedSnapshots': verified,
           'additionalCandidateScreening': extra,
           'validation': {k: v for k, v in validation.items() if k != 'examples'},
           'profiles': {k: {c: {a: b for a, b in v.items() if a not in ['patterns', 'offsets', 'sites']}
                            for c, v in contexts.items()} for k, contexts in profiles['profiles'].items()}}
(OUT / 'osm-statistics.json').write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding='utf8')

for category in ['bench', 'waste_basket']:
    fig, axes = plt.subplots(3, 2, figsize=(11, 15), constrained_layout=True)
    for row, site in enumerate(['berlin', 'paris', 'tokyo']):
        fixture = json.loads((RAW / (site + '.fixture.json')).read_text())
        sample = next(e for e in validation['examples'] if e['site'] == site and e['category'] == category)
        features = fixture['snapshot']['features']
        boundary = fixture['rings'][0]
        for col, field in enumerate(['observed', 'points']):
            ax = axes[row, col]
            ax.set_facecolor('#faf9f5')
            for role, color in [('land', '#dcebd5'), ('building', '#d5d0ca')]:
                shapes = [[[p['x'], p['y']] for p in f['rings'][0]] for f in features if f['role'] == role]
                ax.add_collection(PolyCollection(shapes, facecolor=color, edgecolor='none', zorder=1))
            lines = [[[p['x'], p['y']] for p in f['rings'][0]] for f in features if f['geometry'] == 'line']
            ax.add_collection(LineCollection(lines, colors='#a8b2b0', linewidths=.35, zorder=2))
            points = sample[field]
            if points:
                ax.scatter([p['x'] for p in points], [p['y'] for p in points], s=5,
                           c='#315e9e' if col == 0 else '#c64c31', linewidths=0, zorder=3)
            ax.set_xlim(min(p['x'] for p in boundary), max(p['x'] for p in boundary))
            ax.set_ylim(min(p['y'] for p in boundary), max(p['y'] for p in boundary))
            ax.set_aspect('equal')
            ax.set_xlabel('Local easting (m)')
            ax.set_ylabel('Local northing (m)')
            ax.set_title(f"{site.title()} | {'OSM observed' if col == 0 else 'Seeded generated'} | n={len(points)}")
            ax.tick_params(labelsize=8)
    title = 'Benches' if category == 'bench' else 'Waste baskets'
    fig.suptitle(title + ': actual sample context and empirical scatter\n'
                 'Same sources used for fitting; this is not held-out validation.', fontsize=14)
    fig.supxlabel('© OpenStreetMap contributors · ODbL 1.0 | Source retrieval: 2026-10-30 UTC\n'
                  'Missing OSM objects do not establish real-world absence. One illustrative seed per source.', fontsize=9)
    fig.savefig(OUT / (category + '-observed-generated.png'), dpi=160)
    plt.close(fig)

totals = {}
for r in statistics['summary']:
    a = totals.setdefault(r['kind'], {'points': 0, 'areas': 0, 'insideBuilding': 0})
    a['points'] += r['pointCount']
    a['areas'] += r['areaCount']
    a['insideBuilding'] += r['insideBuilding']
print(json.dumps(totals, indent=2))
print(json.dumps(extra, indent=2))
