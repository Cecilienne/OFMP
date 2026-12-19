import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fitRailway } from '../../src/editor/geometry/alignment/fit.js';
import { buildAlignment, sampleAlignment, validateAlignment, alignmentPoint } from '../../src/editor/geometry/alignment/alignment.js';
import { railwaySelection } from '../../src/editor/geometry/alignment/project.js';
import { simplifyRailwayPoints } from '../../src/editor/geometry/alignment/partition.js';
import { railwaySketchCases } from '../../tests/fixtures/railway-sketches.mjs';
import { routePointErrors } from '../../src/editor/geometry/alignment/route-plan.js';

const output = path.resolve('.desktop-test/automatic-alignment');
await fs.mkdir(output, { recursive: true });
const defaults = { minimumRadius: 600, curvatureRate: 1 / 36000, minimumTangent: 65 };
const cases = railwaySketchCases().map((c, i) => ({ name: `sketch-${i}`, source: c.points, options: defaults, expectedCurves: c.curves }));
let seed = 830146;
const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
for (const [name, radius, rate, tangent] of [['regional', 600, 1 / 36000, 50], ['metro', 180, 1 / 11250, 15], ['mountain', 35, 1 / 350, 6]]) {
  const scale = radius / 600;
  const truth = buildAlignment({ x: 0, y: 0 }, 0.1, [
    { k: 0, length: 900 * scale }, { k: 1 / (radius * 1.5), length: 900 * scale },
    { k: 0, length: 400 * scale }, { k: -1 / (radius * 1.25), length: 850 * scale },
    { k: 0, length: 700 * scale }, { k: 1 / (radius * 1.8), length: 900 * scale }, { k: 0, length: 900 * scale },
  ], rate);
  const original = sampleAlignment(truth, 0.02);
  const dense = truth.pieces.flatMap((piece) => Array.from({ length: Math.max(2, Math.ceil(piece.length / Math.max(0.5, scale * 2))) }, (_, i, ) => {
    const count = Math.max(2, Math.ceil(piece.length / Math.max(0.5, scale * 2)));
    const p = alignmentPoint(piece, piece.length * i / count);
    return { x: p.x + (random() - 0.5) * 0.4 * scale, y: p.y + (random() - 0.5) * 0.4 * scale };
  }));
  dense[0] = original[0]; dense.push(original.at(-1));
  const sparse = simplifyRailwayPoints(original, Math.max(0.15, scale * 2)).map((p, i, all) =>
    !i || i === all.length - 1 ? p : { x: p.x + (random() - 0.5) * scale, y: p.y + (random() - 0.5) * scale });
  for (const [variant, source] of [['original', original], ['jitter', dense], ['sparse', sparse]])
    cases.push({ name: `${name}-${variant}`, source, options: { minimumRadius: radius, curvatureRate: rate, minimumTangent: tangent }, truth: original, expectedCurves: 3 });
}
const parameters = {
  'thirsk-mainline': [1200, 1 / (1200 * 140), 80], 'newcastle-mainline': [70, 1 / (70 * 15), 8],
  'bernina-mountain': [30, 1 / (30 * 8), 4], 'queens-subway': [40, 1 / (40 * 10), 6],
  'portland-light-rail': [12, 1 / (12 * 4), 3], 'shanghai-subway': [100, 1 / (100 * 20), 10],
};
for (const [name, [minimumRadius, curvatureRate, minimumTangent]] of Object.entries(parameters)) {
  const data = JSON.parse(await fs.readFile(`tests/fixtures/railway-real/${name}.json`, 'utf8'));
  cases.push({ name, source: data.chains[name === 'newcastle-mainline' ? 1 : 0].points, options: { minimumRadius, curvatureRate, minimumTangent } });
}
const mapIndex = process.argv.indexOf('--map');
if (mapIndex >= 0) {
  const project = JSON.parse(await fs.readFile(process.argv[mapIndex + 1], 'utf8'));
  const { overview, ...options } = project.extensions.railwayTool;
  const features = project.features.filter((f) => ['rail', 'metro', 'subway', 'light_rail', 'tram'].includes(f.category) && f.geometry === 'line').slice(-3);
  for (const [i, feature] of features.entries()) {
    const source = railwaySelection(project, [feature.id])[0];
    cases.push({ name: `current-map-${i}`, source: source.points, options: { ...options, constraints: source.constraints, existingAlignment: source.existingAlignment } });
    if (process.argv.includes('--smaller-radii'))
      for (const radius of [100, 30]) cases.push({ name: `current-map-${i}-r${radius}`, source: source.points,
        options: { ...options, minimumRadius: radius, constraints: source.constraints, existingAlignment: source.existingAlignment } });
    if (process.argv.includes('--short-transitions')) cases.push({ name: `current-map-${i}-short-transitions`, source: source.points,
      options: { ...options, minimumRadius: 100, curvatureRate: 1 / 2000, minimumTangent: 10, constraints: source.constraints } });
  }
}
const rows = [];
for (const c of cases) {
  if (process.argv.includes('--only-map') && !c.name.startsWith('current-map-')) continue;
  const began = performance.now();
  try {
    const result = fitRailway(c.source, c.options);
    validateAlignment(result, result.options);
    const errors = routePointErrors(c.truth || c.source, result.points);
    const largest = Math.max(...errors), worst = (c.truth || c.source)[errors.indexOf(largest)];
    const row = { ...c, result, ms: performance.now() - began, sourceError: { max: largest, rms: Math.sqrt(errors.reduce((s, d) => s + d * d, 0) / errors.length) }, worst };
    rows.push(row);
    await fs.writeFile(path.join(output, `${c.name}.json`), JSON.stringify(row));
    console.log(JSON.stringify({ name: c.name, ms: Math.round(row.ms), curves: result.curves, expected: c.expectedCurves, error: row.sourceError, selection: result.selection?.score }));
  } catch (error) {
    rows.push({ name: c.name, error: error.stack });
    console.error(c.name, error);
  }
}
await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(rows));
assert.ok(rows.every((r) => !r.error), 'all cases must produce valid analytical geometry');
