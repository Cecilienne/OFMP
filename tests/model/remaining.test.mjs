import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { createProject, addFeature, validateProject } from "../../src/editor/model/model.js";
import { settings, validateSettings } from "../../src/editor/state/settings.js";
import { operationHint } from "../../src/editor/ui/operation-hints.js";
import { matchesKey, HeldKeys, lineDragAction, constrainDirection } from "../../src/editor/input/bindings.js";
import { moveSelectedNodes } from "../../src/editor/geometry/move-selection.js";
import { setWholeStructure, removeStructureSpan } from "../../src/editor/geometry/structures.js";
import { openPolygon } from "../../src/editor/geometry/object-edit.js";
import { boundaryPath } from "../../src/editor/geometry/boundaries.js";
import { connectPaths } from "../../src/editor/geometry/connect-paths.js";
import { orderedLayers, swapLayerIndex } from "../../src/editor/ui/layer-picker.js";
import { lineWidth, arrowLayout } from "../../src/editor/render/render.js";
import { atDistance, measure } from "../../src/editor/geometry/line-math.js";
import { roadWidth, roadScreenFloor } from "../../src/editor/render/road-width.js";
import { featureStyle } from "../../src/editor/render/render.js";
import { drawing } from "../../src/editor/render/render.js";
import { styleBundle, validateStyleBundle, applyStyleBundle } from "../../src/editor/model/style-io.js";
const points = (...pairs) => pairs.map(([x, y]) => ({ x, y }));
test('new input defaults and arbitrary modifier combinations are valid', () => {
  const s = settings(createProject());
  assert.equal(s.lineDragAction, 'insert');
  assert.equal(s.tapInsertNodeKey, '');
  assert.equal(s.tapMoveNodeKey, '');
  assert.equal(s.drawSnapModifier, 'ctrl');
  assert.equal(s.shortcuts.continue, 'tab');
  validateSettings({ objectDragModifier: 'ctrl+shift', drawSnapModifier: 'f8' });
  const held = new HeldKeys(new EventTarget());
  held.keys.add('shift');
  held.keys.add('ctrl');
  assert.equal(lineDragAction(s, held), 'move');
  assert.equal(lineDragAction({ ...s, lineDragAction: 'move' }, held), 'insert');
  held.keys.clear();
  assert.equal(lineDragAction(s, held), 'insert');
  assert.equal(lineDragAction({ ...s, lineDragAction: 'move' }, held), 'move');
  held.keys.add('shift');
  held.keys.add('ctrl');
  validateSettings({ tapInsertNodeKey: 'shift', tapMoveNodeKey: 'ctrl' });
  assert.throws(() => validateSettings({ tapInsertNodeKey: 'ctrl', tapMoveNodeKey: 'ctrl' }));
  assert.ok(held.has('ctrl+shift'));
  assert.ok(matchesKey({ key: 'Tab', ctrlKey: false, shiftKey: false, altKey: false }, 'tab'));
});
test('shortcut hint keeps three compact rows and includes engineering and simplify', () => {
  const s = settings(createProject());
  const rows = operationHint({ tool: 'select', shortcuts: s.shortcuts,
    canSimplify: true,
    tapInsertNodeKey: s.tapInsertNodeKey, tapMoveNodeKey: s.tapMoveNodeKey }).split('\n');
  assert.equal(rows.length, 3);
  assert.doesNotMatch(rows[0], /增点\(Ctrl\)|移点\(Shift\)/);
  assert.match(rows[1], /工程\(E\)/);
  assert.match(rows[0], /简化\(G\)/);
  const enabledRows = operationHint({ tool: 'select', shortcuts: s.shortcuts,
    tapInsertNodeKey: 'ctrl', tapMoveNodeKey: 'shift' });
  assert.match(enabledRows, /增点\(Ctrl\)/);
  assert.match(enabledRows, /移点\(Shift\)/);
  assert.doesNotMatch(rows[1], /简化\(G\)/);
  assert.doesNotMatch(rows[2], /标记\(N\)/);
  assert.doesNotMatch(rows.join(' '), /撤销\(Ctrl\+Z\)|完成\(Enter\)|取消\(Esc\)/);
});
test('direction constraint retains radius and uses fifteen degree increments', () => {
  const q = constrainDirection({ x: 0, y: 0 }, { x: 13, y: 4 });
  assert.ok(Math.abs(Math.hypot(q.x, q.y) - Math.hypot(13, 4)) < 1e-8);
  assert.ok(Math.abs((Math.atan2(q.y, q.x) * 180) / Math.PI - 15) < 1e-8);
});
test('dragging selected nodes from multiple objects moves only those nodes', () => {
  const p = createProject(),
    a = addFeature(p, 'street', points([0, 0], [10, 0], [20, 0])),
    b = addFeature(p, 'street', points([0, 10], [10, 10], [20, 10]));
  moveSelectedNodes(p, [a.id, b.id], [a.nodes[1], b.nodes[1]], { x: 3, y: 4 });
  assert.deepEqual(p.nodes[a.nodes[1]], { x: 13, y: 4 });
  assert.deepEqual(p.nodes[b.nodes[1]], { x: 13, y: 14 });
  assert.deepEqual(p.nodes[a.nodes[0]], { x: 0, y: 0 });
  validateProject(p);
});
test('full structures persist and removing their interval restores ground', () => {
  const p = createProject(),
    f = addFeature(p, 'rail', points([0, 0], [10, 0], [20, 0]));
  setWholeStructure(f, 'elevated');
  assert.equal(f.structure, 'bridge');
  assert.equal(f.spans[0].to, f.nodes.at(-1));
  removeStructureSpan(f, f.spans[0].id);
  assert.equal(f.structure, 'ground');
  assert.equal(f.spans.length, 0);
  validateProject(p);
});
test('polygon gaps retain fill type and can reconnect without converting to a line', () => {
  const p = createProject(),
    f = addFeature(p, 'water', points([0, 0], [10, 0], [10, 10], [0, 10]));
  const original = f.nodes[1],
    copy = openPolygon(p, f, original);
  assert.equal(f.geometry, 'polygon');
  assert.equal(f.openPath, true);
  const interior = f.nodes[2],
    secondCopy = openPolygon(p, f, interior);
  p.nodes[secondCopy].x += 2;
  assert.equal((boundaryPath(p, f).match(/M/g) || []).length, 2);
  connectPaths(p, f, f, interior, secondCopy);
  assert.equal(f.extensions.boundaryGaps.length, 1);
  connectPaths(p, f, f, original, copy);
  assert.equal(f.openPath, false);
  validateProject(p);
});
test('layer numbering swaps and survives serialization', () => {
  const p = createProject();
  const first = orderedLayers(p, '路网')[0].id;
  swapLayerIndex(p, 'primary', 1);
  const loaded = validateProject(JSON.parse(JSON.stringify(p)));
  assert.equal(orderedLayers(loaded, '路网')[0].id, 'primary');
  assert.equal(orderedLayers(loaded, '路网')[2].id, first);
});
test('metric river widths scale while authored fixed-width boundaries and rails keep their screen width', () => {
  const p = createProject();
  for (const id of ['river', 'boundary']) {
    const f = addFeature(p, id, points([0, 0], [100, 0]));
    const close = lineWidth(p, f, 5) * 5;
    const overview = lineWidth(p, f, 2) * 2;
    if(featureStyle(p,f,5).widthPx>0)assert.equal(close,overview,id+' uses the authored pixel width');
    else assert.ok(close > overview, `${id} should become thinner on screen when zooming out`);
  }
  const rail = addFeature(p, 'rail', points([0, 0], [100, 0]));
  assert.equal(lineWidth(p, rail, 2) * 2, lineWidth(p, rail, 5) * 5);
});
test('overview road width preserves metric minimum, eases into the floor, and keeps the OSM fallback', () => {
  const p = createProject();
  const f = addFeature(p, 'primary', points([0, 0], [1000, 0]), { style: { widthM: 1000 } });
  const floor = roadScreenFloor(p, f, 0.01);
  assert.ok(roadWidth(p, f, 1) >= 30);
  assert.ok(roadWidth(p, f, 0.01) * 0.01 >= floor);
  assert.ok(roadWidth(p, f, 0.01) * 0.01 > floor, 'the overview transition should not collapse immediately to the floor');
  assert.equal(roadWidth(p, f, 0.000001) * 0.000001, roadScreenFloor(p, f, 0.000001));
});
test('zoom-range layer styles are imported, exported, and used by the renderer', () => {
  const p = createProject();
  p.extensions ??= {};
  p.extensions.display = { styleRanges: {
    primary: [
      { minZoom: 0, maxZoom: 10, style: { color: '#112233', widthM: 6 } },
      { minZoom: 11, maxZoom: 24, style: { color: '#445566', widthM: 18 } },
    ],
  } };
  const f = addFeature(p, 'primary', points([0, 0], [100, 0]));
  assert.equal(featureStyle(p, f, 2).color, '#445566');
  assert.equal(featureStyle(p, f, 0.00001).color, '#112233');
  const bundle = styleBundle(p, 'test');
  validateStyleBundle(bundle);
  const copy = createProject();
  applyStyleBundle(copy, bundle, { replace: true });
  assert.deepEqual(copy.extensions.display.styleRanges, p.extensions.display.styleRanges);
});
test('zoom-range rules stop at their inclusive integer endpoints', () => {
  const p = createProject();
  p.extensions ??= {};
  p.extensions.display = { styleRanges: {
    secondary_link: [
      { minZoom: 12, maxZoom: 12.999, style: { color: '#112233', widthM: 40 } },
      { minZoom: 15, maxZoom: 15.999, style: { color: '#445566', widthM: 20 } },
    ],
  } };
  const f = addFeature(p, 'secondary_link', points([0, 0], [100, 0]));
  assert.equal(featureStyle(p, f, 2 ** 14 / 156543.033928).color, p.styles.secondary_link.color);
  assert.equal(featureStyle(p, f, 2 ** 15 / 156543.033928).color, '#445566');
  assert.equal(featureStyle(p, f, 2 ** 16 / 156543.033928).color, p.styles.secondary_link.color);
});
test('an authored zoom-range layer colour overrides stale object paint during rendering', () => {
  const p = createProject();
  p.extensions ??= {};
  p.extensions.display = { styleRanges: {
    primary: [{ minZoom: 0, maxZoom: 24, style: { color: '#ffffff', widthM: 12 } }],
  } };
  p.styles.primary = { color: '#f3c97a', widthM: 18 };
  const f = addFeature(p, 'primary', points([0, 0], [100, 0]), { style: { color: '#f3c97a' } });
  const svg = drawing(p, { scale: 2 ** 15 / 156543.033928, layoutScale: 2 ** 15 / 156543.033928, labels: false });
  assert.match(svg, /stroke="#ffffff"/);
  assert.equal(f.style.color, '#f3c97a', 'style resolution must not mutate persisted object style');
});
test('two-way arrows survive avoidance only as complete staggered pairs', () => {
  const p = createProject();
  const f = addFeature(p, 'street', points([0, 0], [2000, 0]), { style: { widthM: 20 } });
  addFeature(p, 'primary', points([300, -500], [300, 500]));
  const marks = arrowLayout(p, f, 3);
  assert.ok(marks.length > 2);
  assert.equal(marks.length % 2, 0);
  for (let i = 0; i < marks.length; i += 2) {
    assert.equal(marks[i].sign, -marks[i + 1].sign);
    assert.notEqual(marks[i].distance, marks[i + 1].distance);
    assert.equal(Math.abs(marks[i].y), 5);
  }
});
test('binary line lookup handles zero-length and far-end segments', () => {
  const line = measure(points([0, 0], [0, 0], [10, 0], [10, 0], [20, 0]));
  assert.equal(atDistance(line, 15).x, 15);
  assert.equal(atDistance(line, 20).x, 20);
  assert.equal(atDistance(line, 0).x, 0);
});

test('moving nodes preserves structure and level without intersection constraints', async () => {
  const { gradeAt } = await import("../../src/editor/geometry/structure-grade.js");
  const p = createProject(),
    f = addFeature(
      p,
      'street',
      [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
      ],
      { level: -3 },
    );
  setWholeStructure(f, 'bridge');
  f.level = -3;
  p.nodes[f.nodes[1]].y = 50;
  assert.deepEqual(gradeAt(p, f, { x: 50, y: 25 }), { structure: 'bridge', level: -3 });
  assert.equal(p.relations.length, 0);
});

test('structure bands dominate levels and levels order matching structures', async () => {
  const { compareGrade } = await import("../../src/editor/geometry/paint-order.js");
  assert.ok(compareGrade({ structure: 'bridge', level: -20 }, { structure: 'ground', level: 20 }) > 0);
  assert.ok(compareGrade({ structure: 'tunnel', level: 20 }, { structure: 'ground', level: -20 }) < 0);
  assert.ok(compareGrade({ structure: 'tunnel', level: -2 }, { structure: 'tunnel', level: -1 }) < 0);
  assert.equal(settings(createProject()).shortcuts.draw, 'tab');
});
test('nearest insertion projects beyond hit radius and respects locked paths and holes', async () => {
  const { nearestPath } = await import("../../src/editor/geometry/nearest-path.js");
  const p = createProject();
  const a = addFeature(p, 'street', [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
  ]);
  const b = addFeature(p, 'street', [
    { x: 0, y: 100 },
    { x: 100, y: 100 },
  ]);
  let hit = nearestPath(p, { x: 40, y: 30 }, 1);
  assert.equal(hit.feature, a);
  assert.equal(hit.x, 40);
  assert.equal(hit.y, 0);
  hit = nearestPath(p, { x: 40, y: 30 }, 1, (f) => f !== a);
  assert.equal(hit.feature, b);
  p.nodes[a.nodes[0]].y = p.nodes[a.nodes[1]].y = 500;
  assert.equal(nearestPath(p, { x: 40, y: 30 }, 2).feature, b);
  const area = addFeature(p, 'residential', [
    { x: 200, y: 200 },
    { x: 400, y: 200 },
    { x: 400, y: 400 },
    { x: 200, y: 400 },
  ]);
  p.nodes.h1 = { x: 250, y: 250 };
  p.nodes.h2 = { x: 350, y: 250 };
  p.nodes.h3 = { x: 300, y: 350 };
  area.holes = [['h1', 'h2', 'h3']];
  assert.equal(nearestPath(p, { x: 300, y: 260 }, 3).y, 250);
});
test('old crossing records are archived once without changing feature geometry', () => {
  const p = createProject(),
    a = addFeature(p, 'street', [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ]);
  p.relations.push({ type: 'crossing', a: a.id, b: 'old-object', anchor: { x: 30, y: 0 }, mode: 'above' });
  const before = JSON.stringify(p.features);
  validateProject(p);
  validateProject(p);
  assert.equal(p.relations.length, 0);
  assert.equal(p.extensions.legacyCrossings.length, 1);
  assert.equal(JSON.stringify(p.features), before);
});
