import fs from 'node:fs/promises';
import { fitRailway } from '../../src/editor/geometry/alignment/fit.js';
import { nativeRailwayStats } from '../../src/geometry-native/index.mjs';
import { simplifyRailwayPoints } from '../../src/editor/geometry/alignment/partition.js';
const dir = 'tests/fixtures/railway-real',
  dest = process.env.OFMP_RAILWAY_AUDIT_OUTPUT || '.desktop-test/railway-current/baseline.json';
const parameters = {
  'thirsk-mainline': { minimumRadius: 1200, curvatureRate: 1 / (1200 * 140), minimumTangent: 80 },
  'bernina-mountain': { minimumRadius: 30, curvatureRate: 1 / (30 * 8), minimumTangent: 4 },
  'newcastle-mainline': { minimumRadius: 70, curvatureRate: 1 / (70 * 15), minimumTangent: 8 },
  'queens-subway': { minimumRadius: 40, curvatureRate: 1 / (40 * 10), minimumTangent: 6 },
  'portland-light-rail': { minimumRadius: 12, curvatureRate: 1 / (12 * 4), minimumTangent: 3 },
  'shanghai-subway': { minimumRadius: 100, curvatureRate: 1 / (100 * 20), minimumTangent: 10 },
};
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export function resample(ps, step = 5) {
  const out = [ps[0]];
  for (let i = 1; i < ps.length; i++) {
    const a = ps[i - 1],
      b = ps[i],
      n = Math.max(1, Math.ceil(distance(a, b) / step));
    for (let j = 1; j <= n; j++) out.push({ x: a.x + ((b.x - a.x) * j) / n, y: a.y + ((b.y - a.y) * j) / n });
  }
  return out;
}
export function deviation(a, b) {
  const hits = (from, to) =>
    from.map((p) => {
      let best = Infinity;
      for (let i = 1; i < to.length; i++) {
        const x = to[i].x - to[i - 1].x,
          y = to[i].y - to[i - 1].y,
          t = Math.max(0, Math.min(1, ((p.x - to[i - 1].x) * x + (p.y - to[i - 1].y) * y) / (x * x + y * y || 1)));
        best = Math.min(best, Math.hypot(p.x - to[i - 1].x - t * x, p.y - to[i - 1].y - t * y));
      }
      return best;
    });
  const ds = [...hits(resample(a, 5), b), ...hits(resample(b, 5), a)].sort((a, b) => a - b);
  return {
    max: ds.at(-1),
    p95: ds[Math.floor(ds.length * 0.95)],
    rms: Math.sqrt(ds.reduce((s, v) => s + v * v, 0) / ds.length),
  };
}
export function sourceNodeDeviation(points, path) {
  const distances = points
    .map((p) => {
      let best = Infinity;
      for (let i = 1; i < path.length; i++) {
        const a = path[i - 1],
          b = path[i],
          x = b.x - a.x,
          y = b.y - a.y,
          t = Math.max(0, Math.min(1, ((p.x - a.x) * x + (p.y - a.y) * y) / (x * x + y * y || 1)));
        best = Math.min(best, Math.hypot(p.x - a.x - t * x, p.y - a.y - t * y));
      }
      return best;
    })
    .sort((a, b) => a - b);
  return {
    max: distances.at(-1),
    p95: distances[Math.floor(distances.length * 0.95)],
    rms: Math.sqrt(distances.reduce((s, d) => s + d * d, 0) / distances.length),
  };
}
let seed = 987654321;
const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
const results = [];
for (const [name, params] of Object.entries(parameters)) {
  if (process.env.OFMP_RAILWAY_AUDIT_CASE && !name.startsWith(process.env.OFMP_RAILWAY_AUDIT_CASE)) continue;
  const data = JSON.parse(await fs.readFile(`${dir}/${name}.json`)),
    chain = data.chains[name === 'newcastle-mainline' ? 1 : 0],
    ps = chain.points;
  console.log('SOURCE', name, ps.length);
  const dense = resample(ps, 2).map((p, i, all) =>
    i === 0 || i === all.length - 1 ? p : { x: p.x + (random() - 0.5) * 0.4, y: p.y + (random() - 0.5) * 0.4 },
  );
  const sparse = simplifyRailwayPoints(ps, 1.5).map((p, i, all) =>
    i === 0 || i === all.length - 1 ? p : { x: p.x + (random() - 0.5), y: p.y + (random() - 0.5) },
  );
  const row = { name, id: chain.id, params, length: chain.length, source: ps, variants: [] };
  results.push(row);
  for (const [variant, points] of [
    ['original', ps],
    ['jitter', dense],
    ['sparse', sparse],
  ])
    for (const overview of [0, 0.5, 1]) {
      if (process.env.OFMP_RAILWAY_AUDIT_VARIANT && variant !== process.env.OFMP_RAILWAY_AUDIT_VARIANT) continue;
      const t = performance.now(),
        nativeBefore = nativeRailwayStats.fits;
      try {
        const r = fitRailway(points, {
            ...params,
            overview,
            onPartitionError: (e) => console.log('PARTITION', name, e.message),
          }),
          fitMs = performance.now() - t,
          e = deviation(ps, r.points);
        row.variants.push({
          variant,
          overview,
          nodes: points.length,
          ms: fitMs,
          nativeFits: nativeRailwayStats.fits - nativeBefore,
          pieces: r.pieces.length,
          arcs: r.pieces.filter((p) => p.type === 'arc').length,
          error: e,
          sourceNodeError: sourceNodeDeviation(ps, r.points),
          alignment: r,
        });
        console.log(
          JSON.stringify({
            name,
            variant,
            overview,
            pieces: r.pieces.length,
            error: e,
            ms: Math.round(fitMs),
          }),
        );
      } catch (e) {
        row.variants.push({ variant, overview, error: e.message, ms: performance.now() - t });
        console.log(name, variant, overview, e.message);
      }
      await fs.writeFile(dest, JSON.stringify(results));
    }
}
