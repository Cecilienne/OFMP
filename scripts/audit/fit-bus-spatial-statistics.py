"""Reduce audited OSM bus platforms to generative spatial parameters."""
import gzip, hashlib, json, math, statistics, xml.etree.ElementTree as ET
from collections import defaultdict, Counter
from pathlib import Path
ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'src/editor/scatter'
data = json.loads((OUT/'bus-profiles.json').read_text(encoding='utf8'))

def q(values, fraction):
    rows = sorted(values)
    return rows[round((len(rows)-1)*fraction)] if rows else 0

def lognormal(values):
    rows = [math.log(v) for v in values if v > 0]
    return {'samples': len(rows), 'logMean': statistics.mean(rows),
            'logSigma': statistics.pstdev(rows), 'q10': q(values,.1),
            'q50': q(values,.5), 'q90': q(values,.9)}

names = {}
for source in data['sources']:
    raw = gzip.decompress((ROOT/'.desktop-test/scatter-osm-2026-10-31'/(source['site']+'.xml.gz')).read_bytes())
    assert hashlib.sha256(raw).hexdigest() == source['sha256']
    root = ET.fromstring(raw)
    for way in root.findall('way'):
        tags = {t.attrib['k']: t.attrib['v'] for t in way.findall('tag')}
        names[(source['site'],way.attrib['id'])] = tags.get('name') or tags.get('ref')

offsets, separations, deviations, bay_gaps = [], [], [], []
rows = data['observations']
for i, a in enumerate(rows):
    for b in rows[:i]:
        if a['site'] != b['site']: continue
        same = a.get('stopArea') and a.get('stopArea') == b.get('stopArea') or a.get('name') and a.get('name') == b.get('name')
        dx, dy = b['x']-a['x'], b['y']-a['y']
        if not same or math.hypot(dx,dy) > data['groupRadius90']: continue
        au, av = a['ux']*(a['oneway'] or 1), a['uy']*(a['oneway'] or 1)
        bu, bv = b['ux']*(b['oneway'] or 1), b['uy']*(b['oneway'] or 1)
        dot = au*bu+av*bv
        an, bn = names.get((a['site'],a['roadId'])), names.get((b['site'],b['roadId']))
        if an and bn and an != bn: continue
        along, across = dx*au+dy*av, -dx*av+dy*au
        if dot < -math.sqrt(.5) or not a['oneway'] and not b['oneway']:
            offsets.append(abs(along))
            if a['oneway'] and b['oneway'] and a['roadId'] != b['roadId']:
                # Opposite passenger curbs bound both the road decks and median.
                centre_gap = abs(across)-a['roadWidth']/2-b['roadWidth']/2-a['edgeOffset']-b['edgeOffset']
                if centre_gap > 0:
                    separations.append(centre_gap)
                    deviations.append(math.acos(max(-1,min(1,-dot))))
        elif dot > math.sqrt(.5) and abs(along) > 0:
            bay_gaps.append(abs(along))

stats = {
    'curb': lognormal(data['curbOffsets']),
    'pairOffset': lognormal([v for v in offsets if v > 0]),
    'sameSideGap': lognormal(bay_gaps),
    'pairObservations': len(offsets),
    'carriagewayObservations': len(separations),
    'carriagewaySeparation95': q(separations,.95),
    'parallelDeviation95': q(deviations,.95),
    'groupCounts': {kind: dict((str(n), sum(p['count']==n for p in model['patterns'])) for n in sorted({p['count'] for p in model['patterns']})) for kind,model in data['models'].items()},
}
parents = list(range(len(rows)))
def root(index):
    while parents[index] != index:
        parents[index] = parents[parents[index]]
        index = parents[index]
    return index

# A named interchange may occupy several streets. Its total platform count
# cannot be flattened onto one generated road. Fit counts within the same
# named, parallel corridor; retain the original interchange histogram as audit
# provenance rather than selecting any of its actual arrangements.
for i, a in enumerate(rows):
    for j, b in enumerate(rows[:i]):
        same = a.get('stopArea') and a.get('stopArea') == b.get('stopArea') or a.get('name') and a.get('name') == b.get('name')
        if a['site'] != b['site'] or not same or math.hypot(a['x']-b['x'],a['y']-b['y']) > data['groupRadius90']:
            continue
        an, bn = names.get((a['site'],a['roadId'])), names.get((b['site'],b['roadId']))
        if an and bn and an != bn:
            continue
        if abs(a['ux']*b['ux']+a['uy']*b['uy']) < math.cos(stats['parallelDeviation95']):
            continue
        parents[root(i)] = root(j)
groups = defaultdict(list)
for i, row in enumerate(rows):
    groups[root(i)].append(row)
histograms = {'oneway': Counter(), 'bidirectional': Counter()}
for group in groups.values():
    bidirectional = any(not p['oneway'] for p in group) or any(
        (a['ux']*a['oneway'])*(b['ux']*b['oneway'])+(a['uy']*a['oneway'])*(b['uy']*b['oneway']) < 0
        for a in group for b in group)
    histograms['bidirectional' if bidirectional else 'oneway'][len(group)] += 1
stats['interchangeGroupCounts'] = stats['groupCounts']
stats['groupCounts'] = {kind: {str(n): counts[n] for n in sorted(counts)} for kind, counts in histograms.items()}
stats['grouping'] = 'named-parallel-corridors'
stats['corridorGroups'] = len(groups)
assert stats['carriagewayObservations'] >= 5 and stats['pairOffset']['samples'] >= 10
data['version'] = 2
data['spatialStatistics'] = stats
payload = json.dumps(data,ensure_ascii=False,separators=(',',':'))
(OUT/'bus-profiles.json').write_text(payload,encoding='utf8')
(OUT/'bus-profiles-data.js').write_text('// OSM-derived statistics, ODbL-1.0. © OpenStreetMap contributors.\nexport default '+payload+';\n',encoding='utf8')
audit = ROOT/'.desktop-test/editor-mobile-style-2026-11-01'
audit.mkdir(parents=True,exist_ok=True)
(audit/'bus-spatial-statistics.json').write_text(json.dumps(stats,indent=2),encoding='utf8')
print(json.dumps(stats,indent=2))
