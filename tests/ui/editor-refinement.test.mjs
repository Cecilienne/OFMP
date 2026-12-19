import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { webcrypto } from 'node:crypto';
import { createProject, addFeature, validateProject } from "../../src/editor/model/model.js";
import { settings } from "../../src/editor/state/settings.js";
import { operationHint } from "../../src/editor/ui/operation-hints.js";
import { pathPromptPosition } from "../../src/editor/ui/path-prompt-position.js";
import { readImportPreferences, rememberImportPreferences } from "../../src/editor/import/import-preferences.js";
import { VectorTileCache, arrowLayout } from "../../src/editor/render/tiles.js";
import { drawing } from "../../src/editor/render/render.js";
import { simplifyPreview, applySimplification } from "../../src/editor/geometry/simplify.js";
import { connectSmartRoadCrossings } from "../../src/smart-roads/model/smart-topology.js";
import { deriveSmartProject } from "../../src/smart-roads/model/derived-project.js";
import { expectedMemberPath } from "../../src/smart-roads/model/member-reflow.js";
import { spanAt, ownsPathHeight } from "../../src/editor/geometry/structures.js";
import { layerMarkup } from "../../src/editor/ui/editor-ui.js";
import { nearestOrthogonalGuide } from "../../src/editor/geometry/orthogonal-guide.js";
import { sceneGestureOptions } from "../../src/editor/render/gesture-options.js";
globalThis.crypto ??= webcrypto;

test('canvas pan uses the full ordinary scene renderer, including labels, arrows and road joins', () => {
  assert.deepEqual(sceneGestureOptions({ type: 'pan', moved: true }, true), {
    labels: true, fastDrag: false, arrows: true,
  });
  assert.deepEqual(sceneGestureOptions(null, true), {
    labels: true, fastDrag: false, arrows: true,
  });
  assert.deepEqual(sceneGestureOptions({ type: 'node', moved: true }, true), {
    labels: false, fastDrag: true, arrows: false,
  });
  assert.deepEqual(sceneGestureOptions({ type: 'node', moved: true, smartSourceIds: ['smart-1'] }, true), {
    labels: true, fastDrag: false, arrows: true,
  }, 'smart-road geometry drags use the complete scene because no overlay is used');
  for (const type of ['reference', 'box', 'freehand', 'pathMovePending', 'legacyInsert']) {
    assert.deepEqual(sceneGestureOptions({ type, moved: true }, true), {
      labels: true, fastDrag: false, arrows: true,
    }, `${type} must retain the ordinary scene renderer`);
  }
  const source = fs.readFileSync(new URL('../../src/app.js', import.meta.url), 'utf8');
  assert.match(source, /if \(drag\?\.moved && drag\.type !== 'pan'\) drag\.renderToken/);
  assert.match(source, /\.\.\.sceneGestureOptions\(drag, showLabels\)/);
  assert.match(source, /if \(window\.__ofmpPerformanceLegacySourceRevision \|\| !drag \|\| drag\.type === 'pan'/,
    'panning must never enter the geometry-only overlay');
  assert.match(source, /!\['node', 'objects'\]\.includes\(drag\.type\)/,
    'only geometry drags may enter the geometry-only overlay');
  const project = createProject();
  project.extent = { width: 1000, height: 600 };
  addFeature(project, 'primary', [{ x: 100, y: 300 }, { x: 900, y: 300 }], {
    name: '主路', properties: { oneway: 'yes' },
  });
  addFeature(project, 'label_city', [{ x: 500, y: 200 }], { name: '城市' });
  const markup = drawing(project, {
    scale: 1, layoutScale: 16, viewport: { x: 0, y: 0, w: 1000, h: 600 },
    ...sceneGestureOptions({ type: 'pan', moved: true }, true),
  });
  assert.match(markup, /data-label=/, 'pan scene must still paint labels');
  assert.match(markup, /data-direction=/, 'pan scene must still paint arrows');
});

test('orthogonal guide picking includes closed polygon boundaries and hole edges', () => {
  const project = createProject();
  const polygon = addFeature(project, 'park', [
    { x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 },
  ]);
  const hole = [
    { x: 30, y: 30 }, { x: 70, y: 30 }, { x: 70, y: 70 }, { x: 30, y: 70 },
  ].map((point) => {
    const id = crypto.randomUUID(); project.nodes[id] = point; return id;
  });
  polygon.holes = [hole];
  const candidates = [polygon];
  const outer = nearestOrthogonalGuide(project, { x: 45, y: 1 }, 2, candidates);
  assert.equal(outer.featureId, polygon.id);
  assert.deepEqual(outer.a, { x: 0, y: 0 });
  assert.deepEqual(outer.b, { x: 100, y: 0 });
  const inner = nearestOrthogonalGuide(project, { x: 45, y: 31 }, 2, candidates);
  assert.equal(inner.featureId, polygon.id);
  assert.deepEqual(new Set([JSON.stringify(inner.a), JSON.stringify(inner.b)]),
    new Set([JSON.stringify({ x: 30, y: 30 }), JSON.stringify({ x: 70, y: 30 })]));
});

test('orthogonal direction click is consumed before the drawing click handler', () => {
  const source = fs.readFileSync(new URL('../../src/app.js', import.meta.url), 'utf8');
  const picking = source.match(/if \(e\.button === 0 && orthogonalDirectionPicking\) \{([\s\S]*?)\n  \}/)?.[1] || '';
  assert.match(picking, /drawingPointerCommitted\s*=\s*true/,
    'direction picking must consume the pointer gesture so no draft point is appended');
});

test('the marker layer is always the first visible layer group', () => {
  const project = createProject();
  const markup = layerMarkup(project, {
    active: 'street',
    hidden: new Set(),
    locked: new Set(),
    viewOnly: null,
    expanded: new Set(['标记', '路网', '水系']),
  });
  assert.ok(markup.includes('>地名 '));
  assert.ok(markup.indexOf('>地名 ') < markup.indexOf('>道路 '));
});

test('marker text paints above point symbols at the same anchor', () => {
  const project = createProject();
  project.extent = { width: 1000, height: 800 };
  const station = addFeature(project, 'rail_station', [{ x: 500, y: 400 }]);
  const label = addFeature(project, 'label_suburb', [{ x: 500, y: 400 }], { name: '中心地名' });
  label.display = { maxZoom: 18 };
  const markup = drawing(project, { scale: 1, labels: true, viewport: { x: 0, y: 0, w: 1000, h: 800 } });
  assert.ok(markup.lastIndexOf(`data-id="${station.id}"`) < markup.indexOf(`data-label="${label.id}"`));
});

test('height belongs to physical paths rather than smart-road design centrelines', () => {
  assert.equal(ownsPathHeight({geometry:'line'}),true);
  assert.equal(ownsPathHeight({geometry:'line',extensions:{smartRoad:{enabled:true,version:2}}}),false);
  assert.equal(ownsPathHeight({geometry:'line',extensions:{smartRoad:{enabled:true,version:1}}}),false);
  assert.equal(ownsPathHeight({geometry:'line',extensions:{smartPart:{parent:'source',role:'main'}}}),true);
  assert.equal(ownsPathHeight({geometry:'line',extensions:{smartPart:{parent:'source',role:'side'}}}),true);
  assert.equal(ownsPathHeight({geometry:'line',extensions:{smartRoad:{enabled:false}}}),true);
});

test('geometry shortcuts appear for eligible selection; old span shortcut is retired', () => {
  const project = createProject();
  project.extensions.display = { shortcuts: { deleteSpan: 'shift+delete' } };
  const shortcuts = settings(project).shortcuts;
  assert.equal(shortcuts.boolean, 'ctrl+shift+b'); assert.equal(shortcuts.fill,'f'); assert.equal(shortcuts.deleteSpan, undefined);
  for (const [canBoolean, canSimplify, canSmooth] of [[false,false,false], [false,true,false], [false,true,true], [true,true,false]]) {
    const rows = operationHint({ tool: 'select', shortcuts, canBoolean, canSimplify, canSmooth }).split('\n');
    for (const [label, enabled] of [['简化(G)', canSimplify], ['平滑(H)', canSmooth]]) {
      assert.equal(rows[0].includes(label), enabled);
      assert.equal(rows[1].includes(label), false);
    }
    assert.equal(rows.join('').includes('布尔(F)'), false);
  }
  assert.doesNotMatch(operationHint({ tool: 'line', shortcuts, canSimplify: true }), /简化\(G\)/);
});
test('import preferences remember units, scale and position across projects and survive damaged storage', () => {
  let stored;
  const storage = { getItem: () => stored, setItem: (key, value) => { stored = value; } };
  const project = createProject();
  assert.equal(readImportPreferences(project, storage).placement, 'origin');
  const preferences = { source: 'width', world: 'km', scale: 12.5, placement: 'view' };
  rememberImportPreferences(project, preferences, storage);
  assert.deepEqual(readImportPreferences(JSON.parse(JSON.stringify(project)), storage), preferences);
  assert.deepEqual(readImportPreferences(createProject(), storage), preferences);
  stored = '{broken'; assert.equal(readImportPreferences(createProject(), storage).placement, 'origin');
  stored = 'null'; assert.equal(readImportPreferences(createProject(), storage).scale, 1);
});
test('source picking respects disabled LOD but continues to exclude hidden detail when LOD is enabled', () => {
  const project = createProject();
  const line = addFeature(project, 'service', [{x:0,y:0},{x:1000,y:0}]);
  const cache = new VectorTileCache(), box = {x:300,y:-10,x2:350,y2:10};
  project.extensions.display = { lodEnabled: false };
  assert.ok(cache.querySource(project, 1, .001, box).includes(line));
  project.extensions.display.lodEnabled = true;
  assert.equal(cache.querySource(project, 2, .001, box).includes(line), false);
});
test('wide stroke and imported text bounds remain in the source picking index', () => {
  const project = createProject();
  const line = addFeature(project, 'svg_line', [{x:0,y:0},{x:1000,y:0}], {
    extensions: {svgSource:{refId:'ref',key:'path'}}, style:{widthM:200} });
  const text = addFeature(project, 'svg_text', [{x:0,y:500}], {extensions: {
    svgSource:{refId:'ref',key:'text'}, svgTextBox:{x:0,y:-20,x2:500,y2:0} }});
  const cache = new VectorTileCache();
  assert.ok(cache.querySource(project, 1, 1, {x:300,y:80,x2:310,y2:90}).includes(line));
  assert.ok(cache.querySource(project, 1, 1, {x:400,y:485,x2:410,y2:495}).includes(text));
});
test('simplifying a smart source updates inherited main and frontage paths without losing their identities', () => {
  const project = createProject();
  const source = addFeature(project, 'primary', [{x:0,y:0},{x:100,y:4},{x:200,y:-3},{x:300,y:2},{x:500,y:0}], {
    extensions:{smartRoad:{enabled:true,version:2,mode:'undivided',forwardWidth:8,backwardWidth:8,
      medianWidth:2,sideLeft:true,sideRight:true,sideWidth:6,sideGap:3}} });
  connectSmartRoadCrossings(project, source);
  const members = project.features.filter((f) => f.extensions?.smartPart?.parent === source.id);
  assert.ok(members.length >= 4);
  const before = new Map(members.map((f) => [f.id, JSON.stringify(f.nodes.map((id) => project.nodes[id]))]));
  const preview = simplifyPreview(project, [source.id], 10);
  assert.ok(preview.after < preview.before);
  applySimplification(project, preview);
  for (const member of members.filter((f) => f.geometry === 'line')) {
    assert.ok(project.features.includes(member));
    const actual = member.nodes.map((id) => project.nodes[id]);
    const expected = expectedMemberPath(project, source, member.extensions.smartPart);
    assert.equal(actual.length, expected.length);
    actual.forEach((point, i) => assert.ok(Math.hypot(point.x - expected[i].x, point.y - expected[i].y) < 1e-6));
    assert.notEqual(JSON.stringify(actual), before.get(member.id));
  }
  validateProject(project);
});
test('undivided intelligent main paths and frontages render their individual direction arrows', () => {
  const project = createProject();
  const source = addFeature(project, 'primary', [{x:0,y:0},{x:1000,y:0}], {
    extensions:{smartRoad:{enabled:true,version:2,mode:'undivided',forwardWidth:8,backwardWidth:8,
      medianWidth:2,sideLeft:true,sideRight:true,sideWidth:6,sideGap:3}} });
  connectSmartRoadCrossings(project, source);
  const scene = deriveSmartProject(project, 1);
  const members = scene.features.filter((f) => f.extensions?.smartPart?.parent === source.id &&
    ['main','side'].includes(f.extensions.smartPart.role));
  assert.ok(members.length >= 4);
  members.forEach((member) => assert.ok(arrowLayout(scene, member, 3, [member]).length > 0, member.id));
});
test('height prompt remains close to the pointer, clears path strokes and stays within viewport edges', () => {
  for (const cursor of [{x:400,y:300},{x:10,y:10},{x:790,y:590}]) {
    const position = pathPromptPosition({cursor, viewport:{width:800,height:600},
      paths:[{points:[{x:0,y:cursor.y},{x:800,y:cursor.y}],width:30}]});
    assert.ok(Math.hypot(position.x + position.width / 2 - cursor.x,
      position.y + position.height / 2 - cursor.y) <= 115);
    assert.ok(position.y + position.height <= cursor.y - 15 || position.y >= cursor.y + 15);
    assert.ok(position.x >= 2 && position.x + position.width <= 798);
    assert.ok(position.y >= 2 && position.y + position.height <= 598);
  }
});
test('span selection tolerates missing source objects and ignores obsolete span node IDs', () => {
  const project = createProject();
  assert.equal(spanAt(project, null, {x:0,y:0}, 12), null);
  const line = addFeature(project, 'primary', [{x:0,y:0},{x:100,y:0}]);
  line.spans = [{id:'bad',from:'missing',to:line.nodes[1]},
    {id:'bridge',from:line.nodes[0],to:line.nodes[1],kind:'bridge'}];
  assert.equal(spanAt(project, line, {x:50,y:0}, 12).spanId, 'bridge');
});
