import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { createProject, addFeature } from '../../src/editor/model/model.js';
import { lineWidth } from '../../src/editor/render/render.js';
test('first custom line has a finite rendered and selectable width', () => {
  const p = createProject(),
    f = addFeature(p, 'custom_line', [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ]);
  assert.ok(lineWidth(p, f, 1) > 0);
});
for (const id of ['custom_point', 'custom_line', 'custom_polygon']) {
  test(`${id}: drawing inherits the last object's edited style independently`, () => {
    const p = createProject();
    const points = [
      { x: 10, y: 10 },
      { x: 40, y: 20 },
      { x: 20, y: 50 },
    ];
    const first = addFeature(p, id, points);
    first.style = {
      color: '#f08432',
      widthM: 7,
      pattern: 'dash',
      iconSizePx: 19,
      fillPattern: { type: 'dots' },
    };
    if (id === 'custom_polygon') delete first.style.widthM;
    addFeature(p, id === 'custom_point' ? 'custom_line' : 'custom_point', points, {
      style: { color: '#0055ff' },
    });
    const next = addFeature(p, id, points);
    for (const [key, value] of Object.entries(first.style)) assert.deepEqual(next.style[key], value, key);
    next.style.color = '#123456';
    assert.equal(first.style.color, '#f08432', 'styles must not share mutable objects');
    const explicit = addFeature(p, id, points, { style: { color: '#abcdef' } });
    assert.equal(explicit.style.color, '#abcdef', 'an explicit imported/copied style wins');
  });
}
