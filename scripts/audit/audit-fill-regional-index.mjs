import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { fillSnapshot } from '../../src/editor/fill/snapshot.js';
import { executeFill } from '../../src/editor/fill/worker.js';
const map = JSON.parse(await fs.readFile('.desktop-test/building-gap-audit/source.ofmp'));
const snapshot = fillSnapshot(map);
const start = performance.now();
const result = await executeFill({
  snapshot,
  revision: 'regional-cold',
  mode: 'building',
  previewOnly: true,
  options: { ignoreLowRoads: false },
  point: { x: 14190, y: 10460 },
});
const ms = performance.now() - start;
console.log(JSON.stringify({ features: snapshot.features.length, ms, area: result?.area, pass: ms < 3000 }));
assert.ok(result && result.area > 8000 && result.area < 13000);
assert.ok(ms < 3000, `a local block preview required ${ms.toFixed(0)} ms on the actual complex project`);
