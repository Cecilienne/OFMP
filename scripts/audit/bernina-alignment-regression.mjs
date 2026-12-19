import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { fitRailway } from '../../src/editor/geometry/alignment/fit.js';
import { routePointErrors } from '../../src/editor/geometry/alignment/route-plan.js';

const input = JSON.parse(await fs.readFile(new URL('../../tests/fixtures/railway-real/bernina-mountain.json', import.meta.url)));
const source = input.chains[0].points;
const options = { minimumRadius: 30, curvatureRate: 1 / 240, minimumTangent: 4 };
const started = performance.now();
const result = fitRailway(source, options);
const elapsed = performance.now() - started;
const errors = routePointErrors(source, result.points);
const max = Math.max(...errors);
const rms = Math.sqrt(errors.reduce((sum, error) => sum + error * error, 0) / errors.length);
console.log(JSON.stringify({ elapsedMs: Math.round(elapsed), maxError: max, rmsError: rms,
  arcs: result.curves, segments: result.pieces.filter((piece) => piece.type !== 'spiral').length,
  recovery: result.recovery, selection: result.selection }, null, 2));
assert.ok(max < 15, `Bernina hairpins deviate by ${max.toFixed(1)} m (limit 15 m)`);
assert.ok(elapsed < 3000, `Bernina fitting took ${Math.round(elapsed)} ms (limit 3000 ms)`);
