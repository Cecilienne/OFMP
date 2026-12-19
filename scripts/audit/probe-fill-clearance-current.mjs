import fs from 'node:fs';
import { offset, clip, polygon, points, contains, area, pointDistance } from '../../src/editor/fill/geometry.js';
import { clearanceBoundaries } from '../../src/editor/fill/clearance-boundaries.js';
const base = '.desktop-test/fill-robustness-2026-10-30';
for (const id of process.argv.slice(2)) {
  const d = JSON.parse(fs.readFileSync(`${base}/${id}-all-before.json`));
  const geometry = d.contextual ? d.free : d.available,
    q = d.point;
  const distance = (r) =>
    contains(r, q) ? 0 : Math.min(...r.flatMap((r) => r.slice(1).map((b, i) => pointDistance(q, r[i], b))));
  for (const radius of [4, 8, 12, 20, 32, 48, 64]) {
    const start = performance.now();
    const cs = points(offset(geometry, -radius, { angular: true }));
    const core = cs.map((r) => ({ r, d: distance(r) })).sort((a, b) => a.d - b.d)[0];
    if (!core) continue;
    const support = clip.intersection(geometry, offset([polygon(core.r)], radius, { angular: true }));
    const source = points(geometry).find((r) => contains(r, q));
    const { geometry: restored, cuts } = clearanceBoundaries(source, support, {
      minWidth: radius * 2,
      contextual: !!d.contextual,
    });
    const result = points(restored).find((r) => contains(r, q));
    console.log(
      id,
      radius,
      Math.round(performance.now() - start),
      result && area([polygon(result)]),
      result && {
        minX: Math.min(...result[0].map((p) => p.x)),
        maxX: Math.max(...result[0].map((p) => p.x)),
        minY: Math.min(...result[0].map((p) => p.y)),
        maxY: Math.max(...result[0].map((p) => p.y)),
      },
    );
    if (!result) continue;
    fs.writeFileSync(
      `${base}/${id}-clearance-${radius}.json`,
      JSON.stringify({
        ...d,
        before: d.after,
        after: result,
        contextual: false,
        cuts,
        stages: [],
      }),
    );
  }
}
