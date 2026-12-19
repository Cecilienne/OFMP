import test from 'node:test';
import assert from 'node:assert/strict';
import { sceneCoverage, sceneWindow } from "../../src/editor/render/scene-window.js";

test("a late zoomed-in frame covers less of the current viewport than the retained frame", () => {
  const current = { x: 0, y: 0, w: 200, h: 150 };
  const retained = sceneWindow(current);
  const late = sceneWindow({ x: 50, y: 40, w: 60, h: 45 });
  assert.equal(sceneCoverage(retained, current), 30000);
  assert.ok(sceneCoverage(late, current) < sceneCoverage(retained, current));
});

test('overview scene remains valid for a modest pan and refreshes near its edge', () => {
  const view = { x: 100, y: 100, w: 1000, h: 600 };
  const first = sceneWindow(view);
  assert.equal(sceneWindow({ ...view, x: 200, y: 150 }, first), first);
  const next = sceneWindow({ ...view, x: 420 }, first);
  assert.notEqual(next, first);
  assert.ok(next.x <= 420 && next.x + next.w >= 1420);
});

test('zoom changes and detailed views do not reuse stale geometry', () => {
  const view = { x: 0, y: 0, w: 1000, h: 600 };
  const first = sceneWindow(view);
  assert.notEqual(sceneWindow({ ...view, w: 900 }, first), first);
  const detailed = sceneWindow(view, first, 0);
  assert.equal(detailed.x, view.x);
  assert.equal(detailed.w, view.w);
});
