import { createProject } from "../fixtures/ordinary-project.mjs";
import { webcrypto } from 'node:crypto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
globalThis.crypto ??= webcrypto;
const {  addFeature, connectRoads, validateProject, demoProject, removeFeature, category } =
  await import("../../src/editor/model/model.js");
const { exportSVG } = await import("../../src/editor/render/render.js");
const { referenceLayerKey, referenceVisible, referenceLocked, referenceOpacity } =
  await import("../../src/editor/model/reference-layer.js");
const pts = (...a) => a.map(([x, y]) => ({ x, y }));
test('polygon categories and objects never expose a configurable width', () => {
  const project = createProject();
  for (const id of ['residential', 'building', 'water', 'sea', 'park', 'custom_polygon']) {
    const c = category(id);
    assert.equal(c.geometry, 'polygon');
    assert.equal(c.width, 0);
    assert.equal(c.widthM, 0);
    const feature = addFeature(project, id, pts([0, 0], [20, 0], [20, 20]));
    assert.equal(feature.style.width, undefined);
    assert.equal(feature.style.widthM, undefined);
    assert.equal(feature.style.widthPx, undefined);
  }
  project.styles.water = { color: '#aabbcc', width: 12, widthM: 30, widthPx: 4 };
  validateProject(project);
  assert.deepEqual(project.styles.water, { color: '#aabbcc' });
});
test('frozen v1 project keeps shared junctions and transport properties', () => {
  const p = validateProject(JSON.parse(readFileSync(new URL("../fixtures/v1.ofmp", import.meta.url), 'utf8')));
  assert.equal(p.features[0].nodes[1], p.features[1].nodes[1]);
  assert.equal(p.features[2].structure, 'tunnel');
  assert.equal(p.features[2].extensions.fixtureNote, 'preserve me');
  assert.deepEqual(validateProject(JSON.parse(JSON.stringify(p))), p);
});
test('ordinary crossings use distinct coincident nodes, reconnect is idempotent', () => {
  const p = createProject(),
    a = addFeature(p, 'street', pts([0, 5], [10, 5])),
    b = addFeature(p, 'street', pts([5, 0], [5, 10]));
  connectRoads(p, b);
  assert.notEqual(a.nodes[1], b.nodes[1]);
  assert.deepEqual([p.nodes[a.nodes[1]].x, p.nodes[a.nodes[1]].y], [p.nodes[b.nodes[1]].x, p.nodes[b.nodes[1]].y]);
  assert.equal(a.nodes.length, 3);
  connectRoads(p, b);
  assert.equal(a.nodes.length, 3);
  assert.equal(b.nodes.length, 3);
});
test('a self-crossing inserts an independent node for each branch', () => {
  const p = createProject();
  const road = addFeature(p, 'street', pts([0, 0], [10, 10], [0, 10], [10, 0]));
  connectRoads(p, road);
  const crossing = road.nodes.filter(id => p.nodes[id].x === 5 && p.nodes[id].y === 5);
  assert.equal(crossing.length, 2);
  assert.notEqual(crossing[0], crossing[1]);
  p.nodes[crossing[0]].x = 6;
  assert.equal(p.nodes[crossing[1]].x, 5);
});
test('T junction connects endpoint to road interior', () => {
  const p = createProject(),
    a = addFeature(p, 'street', pts([0, 5], [10, 5])),
    b = addFeature(p, 'street', pts([5, 0], [5, 5]));
  connectRoads(p, b);
  assert.notEqual(a.nodes[1], b.nodes[1]);
  assert.deepEqual([p.nodes[a.nodes[1]].x, p.nodes[a.nodes[1]].y], [p.nodes[b.nodes[1]].x, p.nodes[b.nodes[1]].y]);
  assert.equal(b.nodes.length, 2);
});
test('grade-separated and non-road transport lines remain disconnected', () => {
  for (const [cat, extra] of [
    ['motorway', { level: 1, structure: 'bridge' }],
    ['street', { level: -1, structure: 'tunnel' }],
    ['metro', {}],
    ['rail', {}],
  ]) {
    const p = createProject(),
      a = addFeature(p, 'street', pts([0, 5], [10, 5])),
      b = addFeature(p, cat, pts([5, 0], [5, 10]), extra);
    connectRoads(p, b);
    assert.equal(a.nodes.length, 2);
    assert.equal(b.nodes.length, 2);
  }
});
test('ground roads connect even when a stale numeric level differs', () => {
  const p = createProject(),
    a = addFeature(p, 'primary', pts([0, 5], [10, 5]), { level: 0, structure: 'ground' }),
    b = addFeature(p, 'motorway', pts([5, 0], [5, 10]), { level: 7, structure: 'ground' });
  connectRoads(p, b);
  assert.equal(a.nodes.length, 3);
  assert.equal(b.nodes.length, 3);
  assert.notEqual(a.nodes[1], b.nodes[1]);
  assert.deepEqual([p.nodes[a.nodes[1]].x, p.nodes[a.nodes[1]].y], [p.nodes[b.nodes[1]].x, p.nodes[b.nodes[1]].y]);
});
test('coincident unrelated elevated node is not adopted', () => {
  const p = createProject();
  const high = addFeature(p, 'motorway', pts([5, 5], [8, 8]), { structure: 'bridge', level: 1 });
  const a = addFeature(p, 'street', pts([0, 5], [10, 5]));
  const b = addFeature(p, 'street', pts([5, 0], [5, 10]));
  connectRoads(p, b);
  assert.notEqual(a.nodes[1], high.nodes[0]);
});
test('ordinary roads never add topology nodes to smart-road design centrelines', () => {
  const p = createProject(),
    centre = addFeature(p, 'primary', [
      { x: 0, y: 50 },
      { x: 100, y: 50 },
    ], { extensions: { smartRoad: { enabled: true, mode: 'divided' } } }),
    ordinary = addFeature(p, 'street', [
      { x: 50, y: 0 },
      { x: 50, y: 100 },
    ]);
  connectRoads(p, ordinary);
  assert.equal(centre.nodes.length, 2);
  assert.equal(ordinary.nodes.length, 2);
});
test('project round trip retains extensions and route members', () => {
  const p = demoProject();
  p.extensions.future = { note: 'kept' };
  p.features[0].extensions.extra = 42;
  const result = validateProject(JSON.parse(JSON.stringify(p)));
  assert.deepEqual(result, p);
  assert.ok(result.features.find((f) => f.category === 'metro').routeMembers);
});
test('imported picture uses shared layer visibility, lock and opacity state', () => {
  const project = createProject();
  const picture = { id: 'photo-1', name: '航片', data: 'data:image/png;base64,AA==',
    x: 0, y: 0, width: 100, height: 100, opacity: 0.6, visible: false, locked: true };
  project.references.push(picture);
  validateProject(project);
  const key = referenceLayerKey(picture.id);
  assert.equal(picture.opacity, 1);
  assert.ok(project.extensions.layers.hidden.includes(key));
  assert.ok(project.extensions.layers.locked.includes(key));
  assert.equal(referenceVisible(project, picture), false);
  assert.equal(referenceLocked(project, picture), true);
  assert.equal(referenceOpacity(project, picture), 0.6);
  project.extensions.layers.hidden = [];
  project.extensions.layers.locked = [];
  assert.equal(referenceVisible(project, picture), true);
  assert.equal(referenceLocked(project, picture), false);
});
test('reject future schema and dangling node references', () => {
  const p = demoProject();
  assert.throws(() => validateProject({ ...p, schemaVersion: 999 }));
  delete p.nodes[p.features[0].nodes[0]];
  assert.throws(() => validateProject(p));
});

test('SVG path layer accepts open and closed paths and migrates legacy layers', () => {
  const project = createProject();
  const line = addFeature(project, 'svg_path', pts([0,0], [20,0]));
  const area = addFeature(project, 'svg_path', pts([0,0], [20,0], [20,20]), {geometry:'polygon'});
  assert.equal(validateProject(project).features.length, 2);
  line.category='svg_line';area.category='svg_polygon';
  project.styles.svg_polygon={color:'#112233'};
  project.extensions.layers={hidden:['svg_line'],locked:['svg_polygon'],viewOnly:'svg_polygon',opacity:{svg_polygon:.4}};
  const restored=validateProject(JSON.parse(JSON.stringify(project)));
  assert.deepEqual(restored.features.map(f=>f.category), ['svg_path','svg_path']);
  assert.deepEqual(restored.features.map(f=>f.geometry), ['line','polygon']);
  assert.equal(restored.features[1].style.color, '#112233');
  assert.deepEqual(restored.extensions.layers.hidden, ['svg_path']);
  assert.deepEqual(restored.extensions.layers.locked, ['svg_path']);
  assert.equal(restored.extensions.layers.opacity.svg_path,.4);
  assert.equal(restored.extensions.layers.viewOnly,'svg_path');
  assert.deepEqual(validateProject(JSON.parse(JSON.stringify(restored))),restored);
});

test('SVG and picture references obey independent group state', () => {
  const project=createProject(),vector={id:'vector',kind:'vector',opacity:1},picture={id:'picture',kind:'image',opacity:1};
  project.extensions.layers={hidden:['group:图片'],locked:['group:图片'],opacity:{'group:图片':.2,'group:矢量对象':.7}};
  assert.equal(referenceVisible(project,vector),true);
  assert.equal(referenceVisible(project,picture),false);
  assert.equal(referenceLocked(project,vector),false);
  assert.equal(referenceLocked(project,picture),true);
  assert.equal(referenceOpacity(project,vector),.7);
  assert.equal(referenceOpacity(project,picture),.2);
  project.extensions.layers.viewOnly='svg_path';
  assert.equal(referenceVisible(project,vector),true);
});
test('delete retains nodes belonging to another line', () => {
  const p = createProject();
  const a = addFeature(p, 'street', pts([0, 5], [10, 5]));
  const b = addFeature(p, 'street', pts([5, 0], [5, 10]));
  connectRoads(p, b);
  const shared = b.nodes[1];
  removeFeature(p, a.id);
  assert.ok(p.nodes[shared]);
  validateProject(p);
});
test('export escapes labels and filters road-only content', () => {
  const p = createProject();
  p.extent = { width: 1000, height: 1000 };
  addFeature(p, 'metro', pts([0, 0], [1000, 1000]), { name: '<script>&' });
  addFeature(p, 'street', pts([0, 10], [10, 0]));
  assert.match(exportSVG(p, 1000), /&lt;script&gt;&amp;/);
  assert.doesNotMatch(
    exportSVG(p, 1000, (f) => f.category === 'street'),
    /&lt;script/,
  );
});
test('land fill is below tunnel and tunnel below ground road', () => {
  const p = createProject();
  const tunnel = addFeature(p, 'street', pts([0, 0], [10, 10]), { level: -1, structure: 'tunnel' });
  const park = addFeature(p, 'park', pts([0, 0], [10, 0], [10, 10]));
  const road = addFeature(p, 'street', pts([0, 10], [10, 0]));
  const svg = exportSVG(p, 1000);
  assert.ok(svg.indexOf(park.id) < svg.indexOf(tunnel.id));
  assert.ok(svg.indexOf(tunnel.id) < svg.indexOf(road.id));
});
