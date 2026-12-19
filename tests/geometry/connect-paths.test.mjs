import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject, addFeature, validateProject } from "../../src/editor/model/model.js";
import { mergeLinesAtNodes } from "../../src/editor/geometry/geometry.js";

const points = (...values) => values.map(([x, y]) => ({ x, y }));
test('interior connection retains unused branches and first properties', () => {
  const project = createProject();
  const a = addFeature(project, 'primary', points([0, 0], [10, 0], [20, 0]));
  const b = addFeature(project, 'street', points([0, 10], [10, 10], [20, 10]));
  a.name = 'Main';
  b.name = 'Local';
  const joined = mergeLinesAtNodes(project, a, b, a.nodes[1], b.nodes[1]);
  assert.deepEqual(
    joined.nodes.map((id) => project.nodes[id]),
    points([0, 0], [10, 0], [10, 10], [20, 10]),
  );
  assert.equal(joined.name, 'Main');
  assert.equal(joined.category, 'primary');
  assert.equal(project.features.length, 3);
  assert.ok(project.features.some((f) => f !== joined && f.name === 'Local'));
  validateProject(project);
});
test('coincident selected nodes join without a zero length edge', () => {
  const project = createProject();
  const a = addFeature(project, 'primary', points([0, 0], [10, 0]));
  const b = addFeature(project, 'street', points([10, 0], [20, 0]));
  mergeLinesAtNodes(project, a, b, a.nodes[1], b.nodes[0]);
  assert.equal(a.nodes.length, 3);
  assert.equal(project.features.length, 1);
  validateProject(project);
});
test('joining endpoints of one path closes a loop', () => {
  const project = createProject();
  const a = addFeature(project, 'street', points([0, 0], [10, 0], [10, 10]));
  mergeLinesAtNodes(project, a, a, a.nodes[0], a.nodes.at(-1));
  assert.equal(a.nodes[0], a.nodes.at(-1));
  assert.equal(a.nodes.length, 4);
  validateProject(project);
});

test('joining reversed bridge and tunnel sections coalesces only touching equal grades', () => {
  for (const kind of ['bridge', 'tunnel']) {
    const project = createProject(), level = kind === 'bridge' ? 2 : -2;
    const a = addFeature(project, 'rail', points([20, 0], [10, 0], [0, 0]));
    const b = addFeature(project, 'rail', points([40, 0], [30, 0], [20, 0]));
    a.spans = [{ id: crypto.randomUUID(), kind, level, from: a.nodes[0], to: a.nodes[2] }];
    b.spans = [
      { id: crypto.randomUUID(), kind, level: 2 * level, from: b.nodes[1], to: b.nodes[0] },
      { id: crypto.randomUUID(), kind, level, from: b.nodes[2], to: b.nodes[1] },
    ];
    const joined = mergeLinesAtNodes(project, a, b, a.nodes[0], b.nodes[2]);
    assert.deepEqual(joined.spans.map((s) => [s.kind, s.level, project.nodes[s.from].x, project.nodes[s.to].x]), [
      [kind, level, 0, 30], [kind, 2 * level, 30, 40],
    ]);
    validateProject(project);
  }
});

test('an inherited bridge continues into a matching explicit span at the joint', () => {
  const project = createProject();
  const a = addFeature(project, 'rail', points([0, 0], [10, 0]), { structure: 'bridge', level: 2 });
  const b = addFeature(project, 'rail', points([10, 0], [20, 0], [30, 0]));
  b.spans = [{ id: crypto.randomUUID(), kind: 'bridge', level: 2, from: b.nodes[0], to: b.nodes[1] }];
  const joined = mergeLinesAtNodes(project, a, b, a.nodes[1], b.nodes[0]);
  assert.deepEqual(joined.spans.map((s) => [s.kind, s.level, project.nodes[s.from].x, project.nodes[s.to].x]), [
    ['bridge', 2, 0, 20], ['ground', 0, 20, 30],
  ]);
});

test('deleting a structure boundary advances to the following surviving node', async () => {
  const { deleteNodes } = await import("../../src/editor/geometry/node-edit.js");
  const project = createProject();
  const a = addFeature(project, 'street', points([0, 0], [10, 0], [20, 0], [30, 0], [40, 0]));
  const next = a.nodes[2];
  a.spans = [{ id: crypto.randomUUID(), kind: 'bridge', from: a.nodes[1], to: a.nodes[4] }];
  deleteNodes(project, a, [a.nodes[1]]);
  assert.equal(a.spans[0].from, next);
  validateProject(project);
});
