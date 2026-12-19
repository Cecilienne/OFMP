import assert from 'node:assert/strict';
import test from 'node:test';
import { builtUpArea, recordScatterCoverage, scatterCoverage } from '../../src/editor/scatter/built-up.js';
import { scatterSourceManifest } from '../../src/editor/scatter/coverage-sources.js';
import { contains } from '../../src/editor/fill/geometry.js';

const box = (x, y, w, h) => [
  { x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h },
];

test('a city extension does not reopen recorded land for any facility type, including legacy records', () => {
  const city = { id: 'city', geometry: 'polygon', role: 'land', category: 'residential', rings: [box(200, 200, 2000, 900)] };
  const avenue = { id: 'avenue', geometry: 'line', role: 'road', category: 'primary', widthM: 20,
    rings: [[{ x: 220, y: 400 }, { x: 2190, y: 400 }]] };
  const before = { extent: { width: 3000, height: 2000 }, features: [city, avenue] };
  const after = { ...before, features: [city,
    { ...avenue, rings: [[...avenue.rings[0], { x: 2280, y: 400 }]] },
    { ...city, id: 'extension', rings: [box(2190, 350, 150, 100)] },
  ] };
  const p = { extensions: {} }, remote = { x: 600, y: 400 }, extension = { x: 2310, y: 400 };
  const old = builtUpArea(before, remote);
  for (const category of ['bus_stop', 'traffic_signals', 'crossing', 'restaurant', 'bench']) {
    for (const manifest of [null, scatterSourceManifest(before)]) {
      delete p.extensions.facilityScatter;
      recordScatterCoverage(p, category, old.parts, 'old', manifest);
      const coverage = scatterCoverage(p, category);
      const result = builtUpArea(after, extension, coverage, { category });
      assert.ok(result.parts.some((r) => contains(r, extension)), category + ' must examine the extension');
      assert.ok(!result.parts.some((r) => contains(r, remote)), category + ' must not reopen the old avenue');
      assert.ok(result.area < old.area / 10, category + ' must not reopen the old city');
      recordScatterCoverage(p, category, result.parts, 'new');
      assert.equal(builtUpArea(after, extension, scatterCoverage(p, category), { category }).complete, true);
    }
  }
});
