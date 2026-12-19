import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { planetParameters, projectCoordinate } from '../../src/planet/coordinates.js';
import { projectedGridPlan } from '../../src/planet/grid-plan.js';
import { editorGraticulePlan, usesGraticule } from '../../src/planet/editor-grid.js';

for (const projection of ['mercator', 'north', 'south']) for (const scale of [.4, 1, 2.5])
  test(`local editor graticule matches world projection ${projection}, scale=${scale}`, () => {
    const planet = planetParameters({ editorProjection: projection });
    const q = projectCoordinate(30, projection === 'south' ? -70 : 70, planet);
    const box = { x: q.x - 18000, y: q.y - 12000, w: 36000, h: 24000 };
    const p = { coordinateSystem: { type: 'local' }, extensions: { planetOrigin: { editMode: 'full-geometry', planet, box }, planetWorkspaceScale: scale } };
    const view = { x: 100, y: 200, w: 16000, h: 10000 }, pixels = { width: 1000, height: 700 };
    const local = editorGraticulePlan(p, view, pixels);
    const world = projectedGridPlan(planet, { x: box.x + view.x * scale, y: box.y + view.y * scale, w: view.w * scale, h: view.h * scale }, pixels);
    assert.ok(usesGraticule(p) && local.lines.length > 0 && local.labels.length > 0);
    assert.deepEqual(local.labels.map(label => label.text), world.labels.map(label => label.text));
    for (const [i, line] of local.lines.entries()) for (const [j, point] of line.points.entries()) {
      assert.ok(Math.abs(point.x * scale + box.x - world.lines[i].points[j].x) < 1e-7);
      assert.ok(Math.abs(point.y * scale + box.y - world.lines[i].points[j].y) < 1e-7);
    }
  });

test('all editor grid render paths exclude local planet workspaces from metric grid rendering', () => {
  const app = fs.readFileSync(new URL('../../src/app.js', import.meta.url), 'utf8');
  assert.ok(!app.includes("if ($('grid').checked && !isPlanet(project))"));
  assert.match(app, /usesGraticule\(project\)/);
  const controller = fs.readFileSync(new URL('../../src/planet/controller.js', import.meta.url), 'utf8');
  assert.match(controller, /editorGraticulePlan\(p, view/);
});

test('history memory pressure persists without a budget toast', () => {
  const app = fs.readFileSync(new URL('../../src/app.js', import.meta.url), 'utf8');
  assert.ok(!app.includes("notify('历史记录达到当前会话"));
  assert.match(app, /advanced\.persistNow\(\)/);
});
