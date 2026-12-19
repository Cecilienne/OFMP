import fs from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import assert from 'node:assert/strict';
import { executeFill } from '../../src/editor/fill/worker.js';
import { polygonArea, polygonCentroid } from '../../src/building/src/geometry.mjs';
const styles = [
    'japan',
    'europe',
    'north-america',
    'china',
    'global-mixed-residential',
    'global-commercial',
    'global-office',
    'global-industrial',
  ],
  report = [];
for (const style of styles) {
  const pack = JSON.parse(gunzipSync(await fs.readFile(`src/building/runtime-data/${style}/templates-v1.json.gz`))),
    t = pack.templates.find(
      (t) =>
        t.buildings.length >= 3 &&
        t.buildings.length <= 30 &&
        polygonArea(t.ring_dm.map(([x, y]) => ({ x: x / 10, y: y / 10 }))) < 20000,
    ),
    raw = t.ring_dm.map(([x, y]) => ({ x: x / 10, y: y / 10 })),
    minX = Math.min(...raw.map((p) => p.x)),
    minY = Math.min(...raw.map((p) => p.y)),
    ring = raw.map((p) => ({ x: p.x - minX + 30, y: p.y - minY + 30 })),
    point = polygonCentroid(ring),
    snapshot = {
      extent: { width: Math.max(...ring.map((p) => p.x)) + 30, height: Math.max(...ring.map((p) => p.y)) + 30 },
      features: [],
    };
  const start = performance.now();
  const result = await executeFill(
    {
      snapshot,
      revision: 'primary-' + style,
      mode: 'building',
      options: { buildingMode: 'draw', style, maxBlockArea: 1000000 },
      point,
      rings: [ring],
      seed: 'primary-proof',
    },
    { loadPack: async () => pack },
  );
  const row = { style, strategy: result.strategy, count: result.buildings.length, ms: performance.now() - start };
  report.push(row);
  console.log(JSON.stringify(row));
  await fs.writeFile('.desktop-test/building-gap-audit/primary-routes.json', JSON.stringify(report, null, 2));
  assert.equal(result.strategy, 'full-source', `${style}: the exact source plot was sent to a fallback`);
}
