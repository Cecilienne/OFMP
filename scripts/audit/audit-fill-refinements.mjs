import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, webcrypto } from 'node:crypto';
import { fillSnapshot } from '../../src/editor/fill/snapshot.js';
import { parcelIndex, parcelAt } from '../../src/editor/fill/parcels.js';
import { contains } from '../../src/editor/fill/geometry.js';
globalThis.crypto ??= webcrypto;
const out = path.resolve('.desktop-test/fill-refinements-audit');
await fs.mkdir(out, { recursive: true });
if (!process.argv.includes('--reuse'))
  await fs.copyFile('C:/Users/18169/Downloads/玭城.ofmp', path.join(out, 'source.ofmp'));
const p = JSON.parse(await fs.readFile(path.join(out, 'source.ofmp'), 'utf8')),
  snapshot = fillSnapshot(p),
  report = { features: p.features.length, nodes: Object.keys(p.nodes).length, modes: {} };
for (const mode of ['land', 'building']) {
  const started = performance.now(),
    index = parcelIndex(snapshot, { ignoreLowRoads: mode === 'land' }, mode),
    groups = new Map();
  for (let y = 10790; y <= 10885; y += 5)
    for (let x = 14350; x <= 14415; x += 5) {
      const point = { x, y },
        target = parcelAt(index, point);
      if (!target) continue;
      const key = createHash('sha256').update(JSON.stringify(target.rings)).digest('hex').slice(0, 12);
      if (!groups.has(key)) groups.set(key, { key, area: target.area, point, rings: target.rings, samples: [] });
      groups.get(key).samples.push(point);
    }
  const candidates = [...groups.values()].filter((g) => g.area > 80 && g.area < 3000),
    lower = candidates
      .filter((g) => g.samples.some((q) => q.y > 10840) && !contains(g.rings, { x: 14380, y: 10805 }))
      .sort((a, b) => b.area - a.area)[0],
    upper = candidates
      .filter((g) => g !== lower && g.samples.some((q) => q.y < 10820))
      .sort((a, b) => b.area - a.area)[0];
  if (!lower) throw Error('No lower pocket in real-map audit ' + mode);
  lower.point = lower.samples
    .filter((q) => q.y > 10840)
    .at(Math.floor(lower.samples.filter((q) => q.y > 10840).length / 2));
  const q = lower.point,
    fingerprint = JSON.stringify(parcelAt(index, q).rings),
    cold = [];
  let warm = [];
  for (let i = 0; i < 10; i++) {
    index.parcelRegions.clear();
    const t = performance.now(),
      value = parcelAt(index, q);
    cold.push(performance.now() - t);
    if (JSON.stringify(value.rings) !== fingerprint) throw Error('Cold target changed');
  }
  for (let i = 0; i < 100; i++) {
    const t = performance.now(),
      value = parcelAt(index, q);
    warm.push(performance.now() - t);
    if (JSON.stringify(value.rings) !== fingerprint) throw Error('Cache changed target');
  }
  const mean = (a) => a.reduce((s, n) => s + n, 0) / a.length;
  report.modes[mode] = {
    indexAndScanMs: performance.now() - started,
    lower,
    upper,
    regions: candidates.length,
    coldMeanMs: mean(cold),
    warmMeanMs: mean(warm),
    sameGeometry: true,
  };
  console.log(
    mode,
    JSON.stringify({
      lower: { point: lower.point, area: lower.area },
      upper: upper && { point: upper.point, area: upper.area },
      coldMeanMs: mean(cold),
      warmMeanMs: mean(warm),
    }),
  );
}
await fs.writeFile(path.join(out, 'audit.json'), JSON.stringify(report, null, 2));
console.log(out);
