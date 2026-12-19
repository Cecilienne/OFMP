import {
  buildAlignment,
  sampleAlignment,
  alignmentPoint,
  closestAlignmentPoint,
} from '../../src/editor/geometry/alignment/alignment.js';
import { fitRailway } from '../../src/editor/geometry/alignment/fit.js';
import { simplifyRailwayPoints } from '../../src/editor/geometry/alignment/partition.js';
import fs from 'node:fs/promises';
const rows = [];
let seed = 984761;
const rnd = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
for (const [name, R, q, T, states] of [
  [
    'regional',
    600,
    1 / 36000,
    50,
    [
      [0, 900],
      [1 / 900, 900],
      [0, 500],
      [-1 / 750, 850],
      [0, 750],
      [1 / 1100, 900],
      [0, 900],
    ],
  ],
  [
    'metro',
    250,
    1 / 11250,
    25,
    [
      [0, 250],
      [1 / 400, 400],
      [0, 150],
      [-1 / 300, 350],
      [0, 280],
      [1 / 350, 350],
      [0, 220],
    ],
  ],
  [
    'mountain',
    35,
    1 / 350,
    6,
    [
      [0, 90],
      [1 / 60, 130],
      [0, 40],
      [-1 / 45, 110],
      [0, 65],
      [1 / 80, 140],
      [0, 60],
      [-1 / 55, 120],
      [0, 80],
    ],
  ],
  [
    'broad-S',
    180,
    1 / 7200,
    20,
    [
      [0, 300],
      [1 / 900, 1200],
      [0, 200],
      [-1 / 1000, 1100],
      [0, 400],
    ],
  ],
]) {
  const o = { minimumRadius: R, curvatureRate: q, minimumTangent: T, overview: 0 },
    truth = buildAlignment(
      { x: 0, y: 0 },
      0.1,
      states.map(([k, length]) => ({ k, length })),
      q,
    ),
    original = sampleAlignment(truth, 0.02);
  const dense = [];
  for (const p of truth.pieces) for (let s = 0; s < p.length; s += 2) dense.push(alignmentPoint(p, s));
  dense.push(truth.end);
  const jitter = dense.map((p, i) =>
      !i || i === dense.length - 1 ? p : { x: p.x + (rnd() - 0.5) * 0.4, y: p.y + (rnd() - 0.5) * 0.4 },
    ),
    sparse = simplifyRailwayPoints(original, 1).map((p, i, all) =>
      !i || i === all.length - 1 ? p : { x: p.x + (rnd() - 0.5), y: p.y + (rnd() - 0.5) },
    ),
    row = { name, source: original, variants: [] };
  for (const [variant, ps] of [
    ['original', original],
    ['jitter', jitter],
    ['sparse', sparse],
  ]) {
    let t = performance.now();
    try {
      let r = fitRailway(ps, o),
        ds = sampleAlignment(r, 0.1)
          .map((p) => closestAlignmentPoint(truth, p).d)
          .sort((a, b) => a - b);
      row.variants.push({
        variant,
        overview: 0,
        alignment: r,
        pieces: r.pieces.length,
        error: { max: ds.at(-1), p95: ds[Math.floor(ds.length * 0.95)] },
        ms: performance.now() - t,
      });
      console.log(name, variant, Math.round(performance.now() - t), row.variants.at(-1).error);
    } catch (e) {
      console.log('FAIL', name, variant, e.message);
      row.variants.push({ variant, error: e.message });
    }
  }
  rows.push(row);
  await fs.writeFile('.desktop-test/railway-current/synthetic-nov4.json', JSON.stringify(rows));
}
