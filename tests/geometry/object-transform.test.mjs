import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { createProject, addFeature } from "../../src/editor/model/model.js";
import { transformObjects, moveObjects } from "../../src/editor/geometry/object-edit.js";

globalThis.crypto ??= webcrypto;

test('object transforms apply to a multi-selection as one group', () => {
  const p = createProject();
  p.extent = { width: 1000, height: 800 };
  const a = addFeature(p, 'primary', [{ x: 100, y: 100 }, { x: 200, y: 100 }]);
  const b = addFeature(p, 'primary', [{ x: 300, y: 200 }, { x: 400, y: 200 }]);
  moveObjects(p, [a.id, b.id], { x: 10, y: -5 });
  assert.deepEqual(Object.values(p.nodes).map(({ x, y }) => [x, y]), [[110, 95], [210, 95], [310, 195], [410, 195]]);
  transformObjects(p, [a.id, b.id], { center: { x: 260, y: 145 }, scaleX: 2, scaleY: 2 });
  assert.deepEqual(Object.values(p.nodes).map(({ x, y }) => [x, y]), [[-40, 45], [160, 45], [360, 245], [560, 245]]);
});

test('negative scale flips a selection around its requested center', () => {
  const p = createProject();
  const f = addFeature(p, 'primary', [{ x: 10, y: 20 }, { x: 30, y: 20 }]);
  transformObjects(p, [f.id], { center: { x: 20, y: 20 }, scaleX: -1, scaleY: 1 });
  assert.deepEqual(f.nodes.map((id) => p.nodes[id]), [{ x: 30, y: 20 }, { x: 10, y: 20 }]);
  transformObjects(p, [f.id], { center: { x: 20, y: 20 }, scaleX: 1, scaleY: -1 });
  assert.deepEqual(f.nodes.map((id) => p.nodes[id]), [{ x: 30, y: 20 }, { x: 10, y: 20 }]);
});
