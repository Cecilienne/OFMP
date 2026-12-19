import test from 'node:test';
import assert from 'node:assert/strict';
import { orthogonalSnap } from '../../src/editor/input/bindings.js';
import * as guides from '../../src/editor/geometry/orthogonal-guide.js';
for (const angle of [0, Math.PI / 6, Math.PI / 2])
  for (const direction of [0, 1, 2, 3])
    test(`equal distance axis ${angle} direction ${direction}`, () => {
      const u = { x: Math.cos(angle), y: Math.sin(angle) },
        o = { x: 300, y: 300 };
      const points = [{ x: o.x - u.x * 100, y: o.y - u.y * 100 }, o];
      const a = angle + (direction * Math.PI) / 2,
        expected = { x: o.x + Math.cos(a) * 70, y: o.y + Math.sin(a) * 70 };
      const hit = orthogonalSnap(points, { x: expected.x + 2, y: expected.y + 1 }, 5, null, 70);
      assert.ok(Math.hypot(hit.x - expected.x, hit.y - expected.y) < 1e-8, JSON.stringify({ hit, expected }));
    });
test('same orthogonal axis retains the original reference; opposite/perpendicular also retain it', () => {
  assert.equal(typeof guides.selectOrthogonalReference, 'function');
  const reference = { a: { x: 10, y: 20 }, b: { x: 110, y: 20 } },
    points = [
      { x: 100, y: 100 },
      { x: 200, y: 100 },
    ];
  for (const b of [
    { x: 90, y: 0 },
    { x: -90, y: 0 },
    { x: 0, y: 90 },
  ]) {
    const next = guides.selectOrthogonalReference(points, reference, { a: { x: 0, y: 0 }, b });
    assert.equal(next.reference, reference);
    assert.equal(next.distance, 90);
  }
  const next = guides.selectOrthogonalReference(points, reference, { a: { x: 0, y: 0 }, b: { x: 90, y: 90 } });
  assert.equal(next.distance, null);
  assert.deepEqual(next.reference.b, { x: 90, y: 90 });
});
