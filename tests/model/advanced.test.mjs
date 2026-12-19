import { resolvedStyle, resolvedTextStyle } from '../../src/editor/model/style-resolver.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdtemp, rm, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createProject, addFeature, validateProject, removeFeature, removeFeatures } from "../../src/editor/model/model.js";
import { booleanPreview, xorParts, applyAreaResult, applyAreaParts, holePreview } from "../../src/editor/geometry/area-operations.js";
import { containsPoint, ringPoints, featureInBox, featureInRegion } from "../../src/editor/geometry/rings.js";
import { pointInPolygon, polygonArea } from "../../src/editor/geometry/line-math.js";
import { simplifyPreview, applySimplification,
  simplifyPolylinePoints } from "../../src/editor/geometry/simplify.js";
import { inspectMap } from "../../src/editor/validation/map-check.js";
import { HistoryCodec } from "../../src/editor/state/history-codec.js";
import { copyObjects, pasteObjects, moveObjects, transferObjects } from "../../src/editor/geometry/object-edit.js";
import { drawing } from "../../src/editor/render/render.js";
import { dragSnap } from "../../src/editor/geometry/drag-snap.js";
import { ZoomLevels, DEFAULT_SETTINGS, validateSettings } from "../../src/editor/state/settings.js";
import { VectorTileCache, arrowLayout } from "../../src/editor/render/tiles.js";
import { DynamicBoundsIndex } from "../../src/editor/render/bounds-index.js";
import { addBridgeSpan } from "../../src/editor/geometry/bridges.js";
import { nodeWindow } from "../../src/editor/geometry/node-window.js";
import { materializeSVG } from "../../src/editor/import/svg-source.js";
import { setProperty } from "../../src/editor/model/properties.js";
import { deriveSmartProject } from "../../src/smart-roads/model/derived-project.js";
import { detachRoadPart } from "../../src/smart-roads/model/detach-part.js";
globalThis.crypto ??= webcrypto;
const require = createRequire(import.meta.url),
  { createVersions } = require("../../electron/versions.cjs");
const pts = (...a) => a.map(([x, y]) => ({ x, y })),
  rect = (x, y, w, h) => pts([x, y], [x + w, y], [x + w, y + h], [x, y + h]);
const area = (geometry) =>
  geometry.reduce((sum, poly) => sum + polygonArea(poly[0]) - poly.slice(1).reduce((s, r) => s + polygonArea(r), 0), 0);
test('lane counts round while place objects retain fractional display thresholds', () => {
  const project = createProject();
  const road = addFeature(project, 'street', pts([0, 0], [20, 0]));
  setProperty(road, 'lanes', '2.6');
  assert.equal(road.properties.lanes, 3);
  const label = addFeature(project, 'label_village', pts([10, 10]));
  assert.equal(label.label.template, 'village');
  assert.equal(resolvedTextStyle(project, label, 14).sizePx, 13);
  assert.equal(label.display?.minZoom, undefined);
  label.display = { minZoom: 12.5, maxZoom: 18.5 };
  validateProject(project);
  assert.equal(label.display?.minZoom, 12.5);
  assert.equal(label.display?.maxZoom, 18.5);
});
test('explicitly disabled smart drawing retains ordinary paths, and layer transfer preserves decimal settings', () => {
  const project = createProject();
  project.defaults.primary = { smartRoadEnabled:false, smartRoad: { enabled: true, mode: 'oneway' } };
  const one = addFeature(project, 'primary', pts([0, 0], [20, 0]));
  assert.equal(one.extensions.smartRoad, undefined);
  project.defaults.primary.smartRoad.mode = 'undivided';
  const both = addFeature(project, 'primary', pts([0, 10], [20, 10]));
  assert.equal(both.extensions.smartRoad, undefined);
  one.style.widthM = 8.5;
  one.display = { minZoom: 12.5 };
  project.styles.secondary = { color: '#a1b2c3' };
  const destinationColor = project.styles.secondary.color;
  transferObjects(project, [one], 'secondary', { preserveAttributes: true });
  assert.equal(one.style.widthM, 8.5);
  assert.equal(one.display.minZoom, 12.5);
  assert.equal(resolvedStyle(project, one, 18).color, destinationColor);
});
test('transferring a divided source moves main members but leaves frontage on its own layer', () => {
  const project = createProject();
  project.styles.secondary = { color: '#a1b2c3' };
  const source = addFeature(project, 'primary', pts([0, 0], [100, 0]));
  source.extensions.smartRoad = {
    enabled: true, mode: 'divided', forwardWidth: 8, backwardWidth: 8,
    medianWidth: 3, sideLeft: true, sideRight: false, sideType: 'service', sideWidth: 5, sideGap: 3,
  };
  const scene = deriveSmartProject(project, 1);
  const physical = scene.features.filter((f) =>
    f.extensions?.smartPart?.parent === source.id && ['main', 'side'].includes(f.extensions.smartPart.role));
  const members = physical.map((f) => detachRoadPart(project, scene, f));
  assert.ok(members.some((f) => f.extensions.smartPart.role === 'side'));
  const childrenOf = new Map([[source.id, members.map((f) => f.id)]]);
  const byId = new Map(project.features.map((f) => [f.id, f]));
  transferObjects(project, [source], 'secondary', {
    preserveAttributes: true, childrenOf, lookup: (id) => byId.get(id),
  });
  assert.ok(members.filter((f) => f.extensions.smartPart.role === 'main').every((f) =>
    f.category === 'secondary' && resolvedStyle(project, f, 18).color === '#a1b2c3'));
  assert.ok(members.filter((f) => f.extensions.smartPart.role === 'side').every((f) =>
    f.category === 'service'));
});
test('boolean union, difference, intersection and xor preserve exact areas', () => {
  const p = createProject(),
    a = addFeature(p, 'water', rect(0, 0, 100, 100)),
    b = addFeature(p, 'water', rect(50, 0, 100, 100));
  for (const [op, expected] of [
    ['union', 15000],
    ['difference', 5000],
    ['intersection', 5000],
    ['xor', 10000],
  ])
    assert.equal(area(booleanPreview(p, [a.id, b.id], op)), expected);
});
test('holes remain real empty geometry through save, selection, copy and move', () => {
  const p = createProject(),
    a = addFeature(p, 'water', rect(0, 0, 100, 100), { name: '湖', properties: { notes: '保留' } }),
    b = addFeature(p, 'water', rect(20, 20, 40, 40));
  const [f] = applyAreaResult(p, [a.id, b.id], booleanPreview(p, [a.id, b.id], 'difference'), {
    preserveIds: [b.id],
  });
  assert.equal(f.name, '湖');
  assert.ok(p.features.some((feature) => feature.id === b.id), '相减面应保留为独立对象');
  assert.equal(f.holes.length, 1);
  assert.equal(containsPoint(p, f, { x: 30, y: 30 }), false);
  assert.equal(containsPoint(p, f, { x: 10, y: 10 }), true);
  assert.equal(featureInBox(p, f, { x: 25, y: 25, x2: 35, y2: 35 }), false);
  assert.match(drawing(p), /fill-rule="evenodd"/);
  assert.equal(validateProject(JSON.parse(JSON.stringify(p))).features.find((feature) => feature.id === f.id).holes.length, 1);
  const payload = copyObjects(p, [f.id]);
  const [copy] = pasteObjects(p, payload, { x: 0, y: 0 });
  assert.ok(copy.holes[0].every((id) => !f.holes[0].includes(id)));
  const original = structuredClone(ringPoints(p, f));
  moveObjects(p, [copy.id], { x: 200, y: 0 });
  assert.deepEqual(ringPoints(p, f), original);
  assert.equal(ringPoints(p, copy)[1][0].x, original[1][0].x + 200);
  removeFeature(p, copy.id);
  assert.ok(f.holes[0].every((id) => p.nodes[id]));
});

test('freehand selection follows the lasso boundary and preserves scope semantics', () => {
  const p = createProject(),
    inside = addFeature(p, 'street', pts([20, 20], [80, 20])),
    crossing = addFeature(p, 'street', pts([-20, 50], [120, 50])),
    outside = addFeature(p, 'street', pts([120, 120], [160, 120])),
    area = addFeature(p, 'water', rect(10, 10, 90, 90)),
    contained = addFeature(p, 'water', rect(30, 30, 20, 20)),
    lasso = pts([0, 0], [100, 0], [100, 70], [0, 70]);
  assert.equal(featureInRegion(p, inside, lasso), true);
  assert.equal(featureInRegion(p, crossing, lasso), true, 'crossing paths are selected');
  assert.equal(featureInRegion(p, outside, lasso), false);
  assert.equal(featureInRegion(p, area, lasso), true, 'a lasso inside a surface selects the surface');
  assert.equal(featureInRegion(p, area, lasso, true), false, 'fully-inside mode rejects a clipped surface');
  assert.equal(featureInRegion(p, contained, pts([20, 20], [80, 20], [80, 80], [20, 80]), true), true);
});

test('box selection modes are independent and only sublayer selection implies layer selection', () => {
  assert.equal(DEFAULT_SETTINGS.boxFreeform, false);
  assert.equal(DEFAULT_SETTINGS.boxSameLayer, false);
  assert.equal(DEFAULT_SETTINGS.boxSameSublayer, false);
  validateSettings({ boxFreeform: true, boxSameLayer: false, boxSameSublayer: false });
  validateSettings({ boxFreeform: false, boxSameLayer: true, boxSameSublayer: false });
  validateSettings({ boxFreeform: true, boxSameLayer: true, boxSameSublayer: true });
  assert.throws(() => validateSettings({ boxFreeform: 'yes' }));
});

test('xor preserves each input face layer instead of assigning both pieces to the subject layer', () => {
  const p = createProject();
  const a = addFeature(p, 'water', rect(0, 0, 100, 100));
  const b = addFeature(p, 'park', rect(50, 0, 100, 100));
  const copies = applyAreaParts(p, xorParts(p, [a.id, b.id]));
  assert.equal(copies.length, 2);
  assert.deepEqual(new Set(copies.map((feature) => feature.category)), new Set(['water', 'park']));
  assert.ok(!p.features.some((feature) => feature.id === a.id && feature !== copies.find((item) => item.id === a.id)));
});
test('a hole cannot touch or cut outside the outer boundary', () => {
  const p = createProject(),
    f = addFeature(p, 'water', rect(0, 0, 100, 100));
  assert.equal(holePreview(p, f, rect(20, 20, 10, 10))[0].length, 2);
  assert.throws(() => holePreview(p, f, rect(-10, 0, 50, 50)));
  assert.throws(() => holePreview(p, f, rect(200, 200, 10, 10)));
});
test('disconnected results inherit metadata, while keeping originals is non-destructive', () => {
  const p = createProject(),
    a = addFeature(p, 'water', rect(0, 0, 10, 10), { name: '保留名称' }),
    b = addFeature(p, 'water', rect(20, 0, 10, 10));
  const result = applyAreaResult(p, [a.id, b.id], booleanPreview(p, [a.id, b.id], 'union'), { keepOriginals: true });
  assert.equal(p.features.length, 4);
  assert.ok(result.every((f) => f.name === a.name && f.id !== a.id));
});
test('local generated-route simplification keeps a closed circular route closed', () => {
  const points = Array.from({ length: 49 }, (_, i) => ({
    x: 10 * Math.cos(i * Math.PI / 24),
    y: 10 * Math.sin(i * Math.PI / 24),
  }));
  const result = simplifyPolylinePoints(points, 0.2);
  assert.ok(result.length > 4 && result.length < points.length);
  assert.ok(Math.hypot(result[0].x - result.at(-1).x,
    result[0].y - result.at(-1).y) < 1e-7);
});

test('simplification protects connections and span bounds and rejects degenerate loops', () => {
  const p = createProject(),
    f = addFeature(p, 'street', pts([0, 0], [10, 0.1], [20, 0], [30, 0.1], [40, 0], [50, 0]));
  const shared = f.nodes[2];
  const g = addFeature(p, 'street', pts([20, 0], [20, 10]));
  g.nodes[0] = shared;
  f.spans = [{ id: 'bridge', kind: 'bridge', from: f.nodes[3], to: f.nodes[4] }];
  const preview = simplifyPreview(p, [f.id], 1);
  assert.equal(preview.after, 6);
  applySimplification(p, preview);
  assert.ok(f.nodes.includes(shared));
  assert.ok(f.nodes.includes(f.spans[0].from));
  const loop = addFeature(p, 'street', pts([0, 0], [5, 5], [10, 0], [0, 0]));
  assert.throws(() => simplifyPreview(p, [loop.id], 100), /退化/);
});
test('map inspection reports malformed geometry and orphans without mutating map', () => {
  const p = createProject(),
    f = addFeature(p, 'water', pts([0, 0], [10, 10], [0, 10], [10, 0]));
  addFeature(p, 'street', pts([0, 0], [0, 0]));
  p.nodes.orphan = { x: 5, y: 5 };
  const original = JSON.stringify(p),
    issues = inspectMap(p);
  assert.ok(issues.some((i) => i.code === 'self-intersection' && i.features.includes(f.id)));
  assert.ok(issues.some((i) => i.code === 'zero-length'));
  assert.ok(issues.some((i) => i.code === 'orphan-node'));
  assert.equal(JSON.stringify(p), original);
});
test('history retains a 10 MB image once across 200 edits', () => {
  const codec = new HistoryCodec(),
    p = createProject(),
    image = 'data:image/png;base64,' + 'A'.repeat(10 * 1024 * 1024);
  p.references.push({ data: image });
  const history = [];
  for (let i = 0; i < 200; i++) {
    p.name = '地图 ' + i;
    history.push(codec.capture(p));
  }
  assert.equal([...codec.assets.values()].filter(value => value === image).length, 1);
  assert.ok(history.reduce((n, s) => n + s.length, 0) < 5 * 1024 * 1024);
  assert.equal(codec.restore(history[0]).references[0].data, image);
  console.log(
    'MEMORY_HISTORY',
    JSON.stringify({
      edits: 200,
      assetMB: codec.stats().assetCharacters / 1048576,
      historyMB: history.reduce((n, s) => n + s.length, 0) / 1048576,
      previousCopiesMB: (200 * image.length) / 1048576,
    }),
  );
});
test('SVG source spatial trees survive undo while materialized geometry is independent', () => {
  const codec = new HistoryCodec(), p = createProject();
  const source = addFeature(p, 'svg_line', pts([0, 0], [10, 0], [20, 0]), {
    extensions: { svgSource: { refId: 'source', key: 'path' } },
  });
  const data = codec.capture(p), first = codec.restore(data), second = codec.restore(data);
  const a = first.features[0], b = second.features[0];
  assert.equal(a.nodes, b.nodes);
  assert.equal(nodeWindow(first, a).roots, nodeWindow(second, b).roots);
  materializeSVG(first, [source.id]);
  first.nodes[a.nodes[1]].x = 99;
  assert.equal(second.nodes[b.nodes[1]].x, 10);
  assert.notEqual(a.nodes, b.nodes);
});
test('bulk removal preserves only nodes still referenced by surviving objects', () => {
  const p = createProject();
  const a = addFeature(p, 'street', pts([0, 0], [10, 0]));
  const b = addFeature(p, 'street', pts([10, 0], [20, 0]));
  const shared = a.nodes[1], removed = b.nodes[1];
  b.nodes[0] = shared;
  removeFeatures(p, [b.id]);
  assert.ok(p.nodes[shared]);
  assert.equal(p.nodes[removed], undefined);
  assert.equal(p.features.length, 1);
});
test('a moved source uses the local dirty overlay without rebuilding the whole source index', () => {
  const p = createProject();
  p.extensions.display = { lodEnabled: false };
  const f = addFeature(p, 'street', pts([0, 0], [10, 0]));
  const cache = new VectorTileCache();
  cache.sourceView(p, 1, 1, { x: -20, y: -20, w: 40, h: 40 });
  const index = cache.sourceIndex;
  for (const id of f.nodes) p.nodes[id].x += 10000;
  assert.equal(cache.markSourceDirty(p, 2, [f.id], f.nodes), true);
  assert.equal(cache.sourceIndex, index);
  assert.ok(!cache.querySource(p, 2, 1, { x: -20, y: -20, x2: 20, y2: 20 }).includes(f));
  assert.ok(cache.querySource(p, 2, 1, { x: 9980, y: -20, x2: 10020, y2: 20 }).includes(f));
});
test('local chain replacement registers new shared nodes for subsequent source invalidations', () => {
  const p = createProject(); p.extensions.display = { lodEnabled: false };
  const a = addFeature(p, 'rail', pts([0, 0], [10, 0]));
  const b = addFeature(p, 'rail', pts([10, 0], [20, 0]));
  const cache = new VectorTileCache();
  cache.sourceView(p, 1, 1, { x: -20, y: -20, w: 50, h: 40 });
  const removed = [a.nodes[1], b.nodes[0]];
  p.nodes.shared = { x: 10, y: 0 };
  a.nodes = [a.nodes[0], 'shared']; b.nodes = ['shared', b.nodes[1]];
  removed.forEach(id=>delete p.nodes[id]);
  assert.equal(cache.markSourceDirty(p, 2, [a.id,b.id], [...removed,'shared']), true);
  assert.ok(removed.every(id=>!cache.sourceNodeOwners.has(id)));
  p.nodes.shared = { x: 10000, y: 0 };
  assert.equal(cache.markSourceDirty(p, 3, [a.id], ['shared']), true);
  assert.ok(cache.querySource(p, 3, 1, { x: 9990, y: -5, x2: 10010, y2: 5 }).includes(b));
});

test('mutable tile overlay updates only spatially nearby edited objects', () => {
  const index = new DynamicBoundsIndex();
  for (let n = 0; n < 3000; n++)
    index.insert(`road-${n}`, n, { x: n * 1000, y: -30, x2: n * 1000 + 20, y2: 30 });
  assert.deepEqual(index.query({ x: 999995, y: -10, x2: 1000010, y2: 10 }), [1000]);
  index.insert('road-1000', 1000, { x: -200, y: -30, x2: -180, y2: 30 });
  assert.deepEqual(index.query({ x: 999995, y: -10, x2: 1000010, y2: 10 }), []);
  assert.deepEqual(index.query({ x: -205, y: -10, x2: -175, y2: 10 }), [1000]);
  index.remove('road-1000');
  assert.deepEqual(index.query({ x: -205, y: -10, x2: -175, y2: 10 }), []);
});
test('desktop history and named snapshots survive restart with one shared image blob', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ofmp-versions-'));
  try {
    const p = createProject();
    p.references.push({ data: 'data:image/png;base64,' + 'A'.repeat(10000) });
    const codec = new HistoryCodec(),
      before = codec.capture(p);
    p.name = '修改后';
    const after = codec.capture(p),
      store = createVersions(dir);
    await store.saveHistory({
      id: p.id,
      current: after,
      past: [before],
      future: [],
      assets: codec.unsent(),
      notes: [{ label: '命名' }],
    });
    const snapshot = await store.createSnapshot(p.id, '版本一', JSON.stringify(p, null, 2));
    await store.flush();
    const reopened = createVersions(dir),
      saved = await reopened.loadHistory(p.id),
      loaded = new HistoryCodec();
    loaded.import(saved.assets);
    assert.equal(loaded.restore(saved.past[0]).name, '新地图');
    const lazy = await reopened.loadHistory(p.id, true);
    const cached = await reopened.readHistoryState(p.id, lazy.past[0], loaded.assetIds());
    assert.deepEqual(cached.assets, {});
    const missing = await reopened.readHistoryState(p.id, lazy.past[0], []);
    assert.ok(Object.keys(missing.assets).length > 0);
    assert.equal(JSON.parse((await reopened.readSnapshot(p.id, snapshot.id)).data).name, '修改后');
    assert.equal(JSON.parse((await reopened.recoverLatest()).data).name, '修改后');
    assert.equal(Object.values(saved.assets).filter(value => value === p.references[0].data).length, 1);
    await reopened.deleteSnapshot(p.id, snapshot.id);
    assert.equal((await reopened.listSnapshots(p.id)).length, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
test('object drag anchors snap only to compatible unselected objects', () => {
  const p = createProject(),
    a = addFeature(p, 'street', pts([0, 0], [100, 0])),
    b = addFeature(p, 'street', pts([105, 2], [200, 2]));
  addFeature(p, 'rail', pts([100, 1], [200, 1]));
  const result = dragSnap(p, [a], { x: 40, y: 0 }, { enabled: true, tolerance: 8 });
  assert.equal(result.targetId, b.id);
  assert.equal(result.dx, 5);
  assert.equal(result.dy, 2);
});
test('layout cache follows absolute OSM-z intervals rather than wheel event count', () => {
  const z = new ZoomLevels(1);
  const first = z.layoutScale;
  z.step(0.01);
  assert.ok(z.scale > 1);
  assert.equal(z.layoutScale, first);
  z.step(2.99);
  assert.equal(z.layoutScale, first * 2);
});
test('bridge black casing hides at far zoom but geometry and spans remain intact', () => {
  const p = createProject();
  p.extensions.display.lodEnabled = false;
  const f = addFeature(p, 'primary', pts([0, 0], [1000, 0]));
  addBridgeSpan(p, f, { x: 200, y: 0 }, { x: 800, y: 0 });
  assert.match(drawing(p, { scale: 2 }), /stroke="#000000"/);
  assert.doesNotMatch(drawing(p, { scale: 0.01 }), /stroke="#000000"/);
  assert.equal(f.spans.length, 1);
});
test('point label offset stays constant in screen pixels between layout rebuilds', () => {
  const p = createProject();
  p.extensions.display = { lodEnabled: false };
  addFeature(p, 'label_suburb', [{ x: 100, y: 100 }], { name: '地名', label: { offsetPx: 20, position: 'right' } });
  const cache = new VectorTileCache(),
    coordinates = (scale) => {
      const svg = drawing(p, { scale, layoutScale: 1, cache, revision: 1 });
      const text = svg.match(/<text data-label=[^>]+ x="([^"]+)" y="([^"]+)"/);
      return [(+text[1] - 100) * scale, (+text[2] - 100) * scale];
    };
  const a = coordinates(1),
    b = coordinates(1.5);
  assert.ok(a.every((n, i) => Math.abs(n - b[i]) < 1e-8));
  assert.equal(cache.stats.builds, 1);
});
test('walking routes do not receive driving arrows by default, explicit direction survives', () => {
  const p = createProject();
  for (const id of ['pedestrian', 'footway', 'path', 'steps', 'bridleway'])
    assert.equal(addFeature(p, id, pts([0, 0], [100, 0])).properties.oneway, '');
  assert.equal(
    addFeature(p, 'footway', pts([0, 0], [100, 0]), { properties: { oneway: 'yes' } }).properties.oneway,
    'yes',
  );
  assert.equal(addFeature(p, 'street', pts([0, 0], [100, 0])).properties.oneway, 'no');
});
test('a zero-fill operand combines as an empty area', () => {
  const p = createProject(),
    a = addFeature(p, 'water', pts([0, 0], [10, 0], [20, 0])),
    b = addFeature(p, 'water', rect(0, 0, 50, 50));
  assert.equal(area(booleanPreview(p, [a.id, b.id], 'union')), 2500);
  assert.deepEqual(booleanPreview(p, [a.id, b.id], 'difference'), []);
  assert.deepEqual(booleanPreview(p, [a.id, b.id], 'intersection'), []);
  assert.equal(area(booleanPreview(p, [b.id, a.id], 'difference')), 2500);
  assert.equal(p.features.length, 2);
});

test('area operations use the rendered even-odd fill for crossings and invalid holes', () => {
  const p = createProject();
  const a = addFeature(p, 'park', pts([0, 0], [40, 40], [0, 40], [40, 0]));
  a.holes = [rect(5, 6, 14, 12), rect(12, 8, 17, 15), rect(41, 8, 8, 15)].map((ring, i) =>
    ring.map((q, j) => {
      const id = `invalid-hole-${i}-${j}`;
      p.nodes[id] = q;
      return id;
    }));
  const b = addFeature(p, 'park', rect(8, 13, 28, 17));
  const covers = (rings, q) => rings.reduce((filled, ring) => filled !== pointInPolygon(q, ring), false);
  const check = {
    union: (a, b) => a || b, difference: (a, b) => a && !b,
    intersection: (a, b) => a && b, xor: (a, b) => a !== b,
  };
  const inputs = [ringPoints(p, a), ringPoints(p, b)];
  assert.equal(inputs[0].length, 4);
  for (const [operation, predicate] of Object.entries(check)) {
    const result = booleanPreview(p, [a.id, b.id], operation);
    for (let x = 0.41; x < 50; x += .92) for (let y = 0.83; y < 41; y += .94) {
      const q = { x, y };
      assert.equal(result.some(poly => covers(poly, q)), predicate(...inputs.map(rings => covers(rings, q))),
        `${operation} at ${x},${y}`);
    }
  }
});
test('very long roads cap direction markers while retaining uniform spacing', () => {
  const p = createProject();
  p.extensions.display = { lodEnabled: false };
  const f = addFeature(p, 'street', pts([0, 0], [10000000, 0]), { properties: { oneway: 'no' } });
  f.style.arrowSpacingPx = 1;
  const marks = arrowLayout(p, f, 100);
  assert.ok(marks.length <= 2001);
  assert.ok(marks.length > 100);
  const gaps = marks.slice(1).map((m, i) => m.distance - marks[i].distance);
  assert.ok(Math.max(...gaps) - Math.min(...gaps) < 1e-6);
});
test('long-road arrow tiles calculate the visible end independently', () => {
  const p = createProject();
  p.extensions.display = { lodEnabled: false };
  const f = addFeature(p, 'street', pts([0, 0], [10000000, 0]), { properties: { oneway: 'no' } });
  f.style.arrowSpacingPx = 1;
  const near = arrowLayout(p, f, 100, p.features, true, { x: 0, y: -10, w: 1000, h: 20 }),
    far = arrowLayout(p, f, 100, p.features, true, { x: 9999000, y: -10, w: 1000, h: 20 });
  assert.ok(near.length > 0 && far.length > 0);
  assert.ok(Math.max(...near.map((m) => m.x)) < 2000);
  assert.ok(Math.min(...far.map((m) => m.x)) > 9998000);
});
