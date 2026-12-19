import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import test from 'node:test';

globalThis.crypto ??= webcrypto;

import { createProject, addFeature } from "../../src/editor/model/model.js";
import { attachEngineeringGeneratedEndpoints } from "../../src/editor/ui/engineering-tool.js";

test('a new engineering route shares a node with a prior route on its circle', () => {
  const p = createProject();
  const guide = { id: 'circle-1', type: 'circle', center: { x: 0, y: 0 },
    radius: 10 };
  const lookup = (id) => p.features.find((f) => f.id === id);
  const first = addFeature(p, 'street', [
    { x: 10, y: 0 }, { x: 8, y: 6 }, { x: 6, y: 8 }, { x: 0, y: 10 },
  ]);
  attachEngineeringGeneratedEndpoints(p, first, [guide], [guide.id],
    'road', 4, lookup);
  const second = addFeature(p, 'street', [
    { x: Math.SQRT1_2 * 10, y: Math.SQRT1_2 * 10 },
    { x: 18, y: 18 },
  ]);
  const discarded = second.nodes[0];
  attachEngineeringGeneratedEndpoints(p, second, [guide], [guide.id],
    'road', 4, lookup);
  assert.ok(first.nodes.includes(second.nodes[0]));
  assert.equal(p.nodes[discarded], undefined);
  assert.deepEqual(p.nodes[second.nodes[0]], { x: 7, y: 7 });
  assert.ok(p.extensions.engineeringRouteIndex.road[guide.id].includes(second.id));
});

test('a route connects within 0.5 m even without a shared reference', () => {
  const p = createProject();
  const guide = { id: 'circle-2', type: 'circle', center: { x: 0, y: 0 },
    radius: 10 };
  const unrelated = addFeature(p, 'street', [
    { x: 8, y: 6 }, { x: 6, y: 8 },
  ]);
  const second = addFeature(p, 'street', [
    { x: Math.SQRT1_2 * 10, y: Math.SQRT1_2 * 10 },
    { x: 18, y: 18 },
  ]);
  const original = second.nodes[0];
  attachEngineeringGeneratedEndpoints(p, second, [guide], [guide.id],
    'road', 4, (id) => p.features.find((f) => f.id === id),
    () => [unrelated]);
  assert.notEqual(second.nodes[0], original);
  assert.ok(unrelated.nodes.includes(second.nodes[0]));
});

test('an engineering route stays independent beyond 0.5 m', () => {
  const p = createProject();
  const unrelated = addFeature(p, 'street', [
    { x: 0, y: 0 }, { x: 10, y: 0 },
  ]);
  const created = addFeature(p, 'street', [
    { x: 5, y: 0.51 }, { x: 5, y: 5 },
  ]);
  const original = created.nodes[0];
  attachEngineeringGeneratedEndpoints(p, created, [], [],
    'road', 4, () => null, () => [unrelated]);
  assert.equal(created.nodes[0], original);
});
