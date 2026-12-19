import fs from 'node:fs/promises';
import { fitRailway } from '../../src/editor/geometry/alignment/fit.js';
import { RAILWAY_PRESETS } from '../../src/editor/geometry/alignment/presets.js';
import { validateAlignment, distance } from '../../src/editor/geometry/alignment/alignment.js';
import { railwaySketchCases, tangentArcSketch } from '../../tests/fixtures/railway-sketches.mjs';
import assert from 'node:assert/strict';

const cases = [];
for (const preset of RAILWAY_PRESETS)
  for (const sketch of railwaySketchCases()) {
    const scale = Math.max(1, preset.minimumRadius / 600);
    cases.push({
      name: sketch.name,
      preset: preset.id,
      options: preset,
      points: sketch.points.map((p) => ({ x: p.x * scale, y: p.y * scale })),
    });
  }
for (const n of [4, 6, 11, 23, 96, 800])
  for (const overview of [0.15, 0.5, 0.9]) {
    const points = tangentArcSketch({
      radius: 2200,
      angle: 1.4,
      before: 1800,
      after: 1400,
      fractions: Array.from({ length: n }, (_, i) => (i / (n - 1)) ** 1.3),
    });
    cases.push({
      name: `node-density-${n}-${overview}`,
      preset: 'custom',
      points,
      options: { minimumRadius: 600, curvatureRate: 1 / 36000, minimumTangent: 65, overview },
      expected: 1,
    });
  }
const results = [];
// Warm-up is excluded from reported timings.
for (let i = 0; i < 4; i++) fitRailway(cases[0].points, cases[0].options);
for (const c of cases) {
  const ms = [];
  let r;
  for (let i = 0; i < 3; i++) {
    const t = performance.now();
    r = fitRailway(c.points, c.options);
    ms.push(performance.now() - t);
  }
  validateAlignment(r, r.options);
  assert.ok(distance(r.points[0], c.points[0]) < 1e-4 && distance(r.points.at(-1), c.points.at(-1)) < 1e-4);
  if (c.expected) assert.equal(r.curves, c.expected, c.name);
  ms.sort((a, b) => a - b);
  results.push({
    name: c.name,
    preset: c.preset,
    nodes: c.points.length,
    curves: r.curves,
    rms: r.rms,
    medianMs: ms[1],
    minimumRadius: Math.min(
      ...r.pieces
        .flatMap((p) => [p.k0, p.k1])
        .filter((k) => k)
        .map((k) => 1 / Math.abs(k)),
    ),
    states: r.pieces.map((p) => ({ type: p.type, length: p.length, radius: p.k0 ? 1 / p.k0 : null })),
  });
}
const times = results.map((r) => r.medianMs).sort((a, b) => a - b);
const summary = {
  cases: results.length,
  repetitions: 3,
  medianMs: times[Math.floor(times.length * 0.5)],
  p95Ms: times[Math.floor(times.length * 0.95)],
  maxMs: times.at(-1),
};
const out = new URL('../../.desktop-test/railway-tool-2026-11-03/fitting-benchmark.json', import.meta.url);
await fs.mkdir(new URL('./', out), { recursive: true });
await fs.writeFile(out, JSON.stringify({ summary, results }, null, 2));
console.log(JSON.stringify(summary));
