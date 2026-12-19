import fs from 'node:fs';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { localRegions, localRegionAt } from '../../src/editor/fill/local-regions.js';
import { clip, polygon, area, contains, pointDistance } from '../../src/editor/fill/geometry.js';
const source = fs
  .readFileSync('.desktop-test/fill-smart-2026-10-29/local-regions-before.js', 'utf8')
  .replace("'./geometry.js'", JSON.stringify(pathToFileURL(process.cwd() + '/src/editor/fill/geometry.js').href));
const before = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
const rect = (x, y, w, h) =>
    polygon([
      [
        { x, y },
        { x: x + w, y },
        { x: x + w, y: y + h },
        { x, y: y + h },
      ],
    ]),
  rows = [];
for (let seed = 0; seed < 40; seed++) {
  const masks = Array.from({ length: 3 + (seed % 8) }, (_, i) =>
    rect(
      12 + (i % 4) * 42 + ((seed * i) % 7),
      10 + Math.floor(i / 4) * 43,
      8 + ((seed * 7 + i * 3) % 28),
      15 + ((seed * 11 + i) % 30),
    ),
  );
  const geometry = clip.difference([rect(0, 0, 200, 130)], masks),
    t = performance.now(),
    a = before.localRegions(geometry),
    t2 = performance.now(),
    b = localRegions(geometry),
    t3 = performance.now();
  assert.equal(a.length, b.length, 'component count seed ' + seed);
  for (const poly of a) {
    const shape = polygon(poly),
      match = b.find((other) => area(clip.xor([shape], [polygon(other)])) < 0.005);
    assert.ok(match, 'geometry changed seed ' + seed);
  }
  for (const q of [
    { x: 30, y: 50 },
    { x: 95, y: 95 },
  ]) {
    const distance = (r) =>
      contains(r, q) ? 0 : Math.min(...r.flatMap((r) => r.slice(1).map((b, i) => pointDistance(q, r[i], b))));
    const expected = [...a].sort((a, b) => distance(a) - distance(b) || area([polygon(a)]) - area([polygon(b)]))[0],
      actual = localRegionAt(geometry, q)[0];
    assert.ok(
      actual && area(clip.xor([polygon(expected)], [polygon(actual)])) < 0.005,
      'query-local output changed seed ' + seed + ' at ' + JSON.stringify(q),
    );
  }
  rows.push({ seed, vertices: geometry.flat(2).length, before: t2 - t, after: t3 - t2, components: a.length });
}
fs.writeFileSync('.desktop-test/fill-smart-2026-10-29/local-regions-differential.json', JSON.stringify(rows, null, 2));
console.log(
  JSON.stringify({
    cases: rows.length,
    before: rows.reduce((s, r) => s + r.before, 0),
    after: rows.reduce((s, r) => s + r.after, 0),
  }),
);
