import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { webcrypto } from 'node:crypto';
import { addFeature, validateProject } from '../../src/editor/model/model.js';
import { setAdminRelation } from '../../src/editor/model/administrative-semantics.js';
import { saveObjectAsLayer, deleteProjectLayer } from '../../src/editor/model/project-layers.js';
import { platformRails, previewPlatformPlan, applyPlatformPlan, platformEdit, commitPlatformEdit } from '../../src/editor/model/platforms.js';
import { insertAt, disconnectLineAt } from '../../src/editor/geometry/geometry.js';
import { moveNodes, deleteNodes, copyNodes, pasteNodes } from '../../src/editor/geometry/node-edit.js';
import { copyObjects, pasteObjects, transformObjects, transferObjects } from '../../src/editor/geometry/object-edit.js';
import { connectPaths } from '../../src/editor/geometry/connect-paths.js';
import { setStructureSpan } from '../../src/editor/geometry/bridges.js';
import { simplifyPreview, applySimplification } from '../../src/editor/geometry/simplify.js';
import { smoothPreview, applySmoothing } from '../../src/editor/geometry/smooth-line.js';
import { booleanPreview, applyAreaResult, holePreview } from '../../src/editor/geometry/area-operations.js';
import { parallelPlan } from '../../src/editor/geometry/alignment/parallel.js';
import { platformPick, PLATFORM_DEFAULTS } from '../../src/editor/geometry/alignment/platform.js';
import { turnoutPlan } from '../../src/editor/geometry/alignment/turnout-plan.js';
import { fillSnapshot } from '../../src/editor/fill/snapshot.js';
import { addGeneratedBuilding } from '../../src/editor/fill/result.js';
import { scatterFacilities } from '../../src/editor/scatter/generator.js';
import { recordScatterCoverage } from '../../src/editor/scatter/built-up.js';
import { inspectMap } from '../../src/editor/validation/map-check.js';
import { setWholeRoadStructure } from '../../src/smart-roads/model/structure-edit.js';
import { assembleEngineeringRoute } from '../../src/editor/geometry/engineering-route.js';
import { regionalIndex } from '../../src/editor/fill/regional-index.js';
import { landParcelAt } from '../../src/editor/fill/parcels.js';
import { fillOptions } from '../../src/editor/fill/options.js';
import { builtUpArea, scatterCoverage } from '../../src/editor/scatter/built-up.js';
import { HistoryCodec } from '../../src/editor/state/history-codec.js';
import { referenceVisible, referenceLocked, referenceLayerKey } from '../../src/editor/model/reference-layer.js';
import { applyLayerStyleEdit } from '../../src/editor/model/layer-style-edit.js';
import { createPlanet } from '../../src/planet/project.js';
import { archivePlanetEdits, planetWindow, replacePlanetArea } from '../../src/planet/atlas.js';
import { cropMap, importMap, placementBox } from '../../src/planet/transfer.js';
import { reprojectProject } from '../../src/planet/reproject.js';

const [input, outputDir] = process.argv.slice(2);
assert(input && outputDir, 'Usage: node scripts/benchmarks/planet-save-equivalence.mjs input.ofmp output-directory');
Object.defineProperty(globalThis, 'crypto', { configurable: true, writable: true, value: webcrypto });
fs.mkdirSync(outputDir, { recursive: true });
const read = file => validateProject(JSON.parse(fs.readFileSync(file, 'utf8')));
function saveReopen(name, p) {
  const file = path.join(outputDir, name + '.ofmp');
  fs.writeFileSync(file, JSON.stringify(p));
  return read(file);
}
let flat = read(input), globe = createPlanet({ editorProjection: 'mercator' });
const projection = { ...globe.extensions.planet };
const box = placementBox(flat, projection, { longitude: 120, latitude: -43.47 });
importMap(globe, flat, box);
archivePlanetEdits(globe);

const at = (x, y) => ({ x, y });
const rect = (x, y, w, h) => [at(x, y), at(x + w, y), at(x + w, y + h), at(x, y + h)];
const get = (p, id) => p.features.find(f => f.id === id);
const find = (name, pred) => {
  const feature = flat.features.find(pred);
  assert(feature, `Missing archive object: ${name}`);
  return feature.id;
};
const forest = find('forest', f => f.category === 'forest' && f.nodes.length > 10 && f.nodes.length < 100);
const road = find('ordinary road', f => f.geometry === 'line' && f.extensions?.ordinaryRoad && f.nodes.length > 10 && !f.extensions?.smartPart);
const smart = flat.features.find(f => f.extensions?.smartRoad?.enabled && f.name === '东宁北路')?.id ||
  find('smart road', f => f.extensions?.smartRoad?.enabled && f.nodes.length > 3);
const platform = find('platform', f => f.extensions?.railwayPlatform?.center?.length > 2);
const relation = flat.relations.find(r => r.type === 'administrative-boundary');
assert(relation);
const refs = flat.references.map(ref => ref.id);
assert(refs.length);
const created = {};
function object(p, key, category, points) {
  const f = addFeature(p, category, points);
  created[key] = f.id;
  return f;
}
function compare(a, b, location, tolerance = 2e-7) {
  if (a === b) return;
  if (typeof a === 'number' && typeof b === 'number') {
    const coordinate = /\.(?:x|y)$/u.test(location);
    if (coordinate) maxCoordinateDelta = Math.max(maxCoordinateDelta, Math.abs(a - b));
    assert(Math.abs(a - b) <= (coordinate ? tolerance : Math.max(1e-9, Math.abs(a) * 1e-11)),
      `${location}: ${a} != ${b}`);
    return;
  }
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b))
    assert.deepEqual(b, a, location);
  const absent = Object.keys(a).filter(key => !Object.hasOwn(b, key));
  const added = Object.keys(b).filter(key => !Object.hasOwn(a, key));
  assert(!absent.length && !added.length,
    `${location}: missing ${absent.length} [${absent.slice(0, 3)}], added ${added.length} [${added.slice(0, 3)}]`);
  for (const key of Object.keys(a)) compare(a[key], b[key], location + '.' + key, tolerance);
}
let maxCoordinateDelta = 0;
const records = values => Object.fromEntries(values.map(value => [value.id, value]));
function compareMaps(a, b, phase) {
  compare(records(a.features), records(b.features), phase + '.features');
  compare(a.nodes, b.nodes, phase + '.nodes');
  compare(records(a.relations), records(b.relations), phase + '.relations');
  const references = p => p.references.map(ref => ({
    id: ref.id, data: ref.data, x: ref.x, y: ref.y,
    width: ref.width, height: ref.height, rotation: ref.rotation || 0,
    locked: referenceLocked(p, ref), visible: referenceVisible(p, ref),
    opacity: p.extensions.layers?.opacity?.[referenceLayerKey(ref.id)] ?? 1,
  }));
  compare(references(a), references(b), phase + '.references', 2e-6);
  for (const key of ['platformLayout', 'facilityScatter', 'lineOverlaps', 'customLayers', 'engineeringGuides',
    'engineeringRouteIndex', 'drawingDefaults']) {
    const first = a.extensions[key], second = b.extensions[key];
    if ((Array.isArray(first) ? first.length : Object.keys(first || {}).length) ||
        (Array.isArray(second) ? second.length : Object.keys(second || {}).length))
      compare(first, second, phase + '.' + key);
  }
  compare(a.styles, b.styles, phase + '.styles');
}
const steps = [
  ['insert node', p => {
    const f = get(p, road), a = p.nodes[f.nodes[3]], b = p.nodes[f.nodes[4]];
    created.roadNode = insertAt(p, f, at((a.x + b.x) / 2, (a.y + b.y) / 2));
    assert(f.nodes.includes(created.roadNode));
  }],
  ['move node', p => moveNodes(p, get(p, road), [created.roadNode], at(0.4, -0.3))],
  ['copy and paste nodes', p => {
    const f = get(p, road);
    const copied = copyNodes(p, f, f.nodes.slice(2, 6));
    return pasteNodes(p, copied, at(25, 25));
  }],
  ['delete node', p => deleteNodes(p, get(p, road), [created.roadNode])],
  ['copy and paste object', p => {
    const result = pasteObjects(p, copyObjects(p, [forest]), at(25, 40));
    assert(result.length);
    created.forestCopy = result[0].id;
  }],
  ['affine transform', p => {
    const q = p.nodes[get(p, created.forestCopy).nodes[0]];
    transformObjects(p, [created.forestCopy], { center: q, scaleX: -1.1, scaleY: 0.95, rotation: 0.06 });
  }],
  ['layer transfer', p => transferObjects(p, [get(p, created.forestCopy)], 'grass', { preserveAttributes: true })],
  ['object appearance', p => { get(p, created.forestCopy).style.color = '#678255'; }],
  ['simplify nodes', p => {
    const preview = simplifyPreview(p, [created.forestCopy], 0.2);
    applySimplification(p, preview);
    return [preview.before, preview.after];
  }],
  ['smooth alignment', p => {
    const preview = smoothPreview(p, [created.forestCopy], 0.5);
    applySmoothing(p, preview);
    return [preview.before, preview.after];
  }],
  ['draw paths and structure spans', p => {
    const a = object(p, 'railA', 'rail', [at(100, 100), at(330, 100), at(650, 100), at(900, 100)]);
    const b = object(p, 'railB', 'rail', [at(100, 110), at(330, 110), at(650, 110), at(900, 110)]);
    const c = object(p, 'railC', 'rail', [at(900, 100), at(1000, 100), at(1100, 100)]);
    for (const track of [a, b, c]) track.level = 0;
    setStructureSpan(p, a, p.nodes[a.nodes[2]], p.nodes[a.nodes[3]], 'bridge');
    setStructureSpan(p, c, p.nodes[c.nodes[0]], p.nodes[c.nodes[1]], 'bridge');
  }],
  ['connect paths', p => {
    const a = get(p, created.railA), c = get(p, created.railC);
    const merged = connectPaths(p, a, c, a.nodes.at(-1), c.nodes[0]);
    assert.equal(merged.spans.length, 1);
  }],
  ['disconnect paths', p => {
    const f = get(p, created.railA);
    assert.equal(disconnectLineAt(p, f, f.nodes[1]).length, 2);
  }],
  ['parallel paths', p => {
    const f = get(p, created.railB);
    const result = parallelPlan(p, f, { spacing: 7, count: 2, side: 'left' });
    for (const points of result.paths) addFeature(p, f.category, points);
    return result.paths.length;
  }],
  ['turnout solution', p => {
    const rails = platformRails(p).filter(r => [created.railA, created.railB].includes(r.id));
    const plan = turnoutPlan(rails, at(195, 105), { radius: 170, selected: rails.map(r => r.id), snap: false });
    assert(plan?.points?.length > 2);
    const turnout = addFeature(p, 'rail', plan.points);
    turnout.extensions.railwayTurnout = { source: plan.source, target: plan.target, radius: plan.radius };
    return plan;
  }],
  ['island platform', p => {
    const rails = platformRails(p).filter(r => [created.railA, created.railB].includes(r.id));
    const pick = platformPick(rails, at(185, 105), 'island');
    assert(pick);
    const plan = previewPlatformPlan(p, pick, { ...PLATFORM_DEFAULTS.island, width: 6, length: 80 }, null, rails);
    assert(plan?.points?.length, plan?.blocked);
    return applyPlatformPlan(p, plan)?.id;
  }],
  ['existing platform endpoint', p => {
    const f = get(p, platform), center = f.extensions.railwayPlatform.center;
    const a = center[0], b = center[1];
    const edit = platformEdit(p, f, { kind: 'end', index: 0, q: at((a.x + b.x) / 2, (a.y + b.y) / 2) });
    assert(edit);
    return commitPlatformEdit(p, f, edit);
  }],
  ['smart road bridge', p => setWholeRoadStructure(p, get(p, smart), 'bridge')],
  ['polygon hole', p => {
    const f = object(p, 'area', 'forest', rect(50, 250, 150, 100));
    const result = holePreview(p, f, rect(70, 280, 30, 30));
    const [withHole] = applyAreaResult(p, [f.id], result);
    assert.equal(withHole.holes.length, 1);
  }],
  ['polygon boolean', p => {
    const other = object(p, 'otherArea', 'forest', rect(170, 290, 50, 40));
    const ids = [created.area, other.id];
    const result = booleanPreview(p, ids, 'union');
    assert.equal(result.length, 1);
    return applyAreaResult(p, ids, result).map(f => f.id);
  }],
  ['administrative relationship removal', p => setAdminRelation(p, get(p, relation.a), get(p, relation.b), false)],
  ['administrative relationship creation', p => setAdminRelation(p, get(p, relation.a), get(p, relation.b), true)],
  ['custom layer creation', p => {
    const f = object(p, 'custom', 'custom_line', [at(40, 150), at(145, 151), at(200, 149)]);
    const { layer } = saveObjectAsLayer(p, f, { group: '特殊线条', name: '星球对照测试' });
    created.layer = layer.id;
    assert.equal(f.category, layer.id);
  }],
  ['custom layer removal', p => deleteProjectLayer(p, created.layer)],
  ['generated building record', p => addGeneratedBuilding(p, rect(360, 220, 14, 9), { tags: { building: 'apartments' } }, { seed: 'dual-path' })?.id],
  ...['traffic_signals', 'crossing', 'bus_stop'].map(category => [category, p => {
    const snapshot = fillSnapshot(p, steps.length, 1);
    const rings = [rect(0, 0, p.extent.width, p.extent.height)];
    const placements = scatterFacilities({ snapshot, rings, category, seed: 'archive-dual-path' });
    const points = placements.points || placements;
    assert(points.length, category + ' did not generate any facilities');
    for (const point of points) addFeature(p, category, [point]);
    recordScatterCoverage(p, category, [rings], 'roundtrip-' + category);
    return points.length;
  }]),
  ['basemap layer state', p => { p.extensions.layers.opacity['reference:' + refs[0]] = 0.72; }],
  ['map inspection', p => {
    const issues = inspectMap(p);
    assert(issues.length, 'No issues to compare');
    return issues.map(issue => JSON.stringify(issue)).sort();
  }],
  ['engineering reference route', p => {
    const guides = [0, 10, 20].map((x, i) => ({
      id: 'roundtrip-guide-' + i, type: 'line', a: at(500 + x, 180), b: at(510 + x, 180),
    }));
    const result = assembleEngineeringRoute(guides, [guides[0].id, guides[2].id], 2);
    assert(guides.every(guide => result.guideIds.includes(guide.id)));
    p.extensions.engineeringGuides ??= { road: [], rail: [] };
    p.extensions.engineeringGuides.road.push(...guides);
    const feature = addFeature(p, 'tertiary', result.points);
    p.extensions.engineeringRouteIndex ??= { road: {}, rail: {} };
    for (const guide of guides) p.extensions.engineeringRouteIndex.road[guide.id] = [feature.id];
    return result;
  }],
  ['land parcel detection and fill', p => {
    const ring = rect(190, 600, 130, 85);
    addFeature(p, 'residential', [...ring, ring[0]], { style: { widthM: 7 } });
    const cursor = at(260, 638);
    const options = fillOptions({ minArea: 1, minWidth: 2, simplify: 0, setback: 1, excludeBuildings: true });
    const index = regionalIndex(fillSnapshot(p, 32, 1), options, 'land', cursor);
    const result = landParcelAt(index, cursor);
    assert(result?.rings?.length, 'Could not identify the enclosed parcel');
    const feature = addFeature(p, 'grass', result.rings[0]);
    return { id: feature.id, area: result.area, rings: result.rings };
  }],
  ['reopen scatter coverage', p => {
    const snapshot = fillSnapshot(p, 33, 1);
    const building = snapshot.features.find(f => f.role === 'building' && f.rings[0]?.length > 3);
    const ring = building.rings[0], q = ring.reduce((sum, v) => at(sum.x + v.x / ring.length, sum.y + v.y / ring.length), at(0, 0));
    return ['traffic_signals', 'crossing', 'bus_stop'].map(category => {
      const coverage = scatterCoverage(p, category);
      const result = builtUpArea(snapshot, q, coverage);
      assert(coverage.length > 0 && result?.complete, category + ' lost its saved coverage');
      return result;
    });
  }],
  ['undo and redo snapshot', p => {
    const codec = new HistoryCodec(), f = get(p, road), node = f.nodes[2];
    const old = { ...p.nodes[node] }, before = codec.capture(p);
    moveNodes(p, f, [node], at(0.3, 0.15));
    const moved = { ...p.nodes[node] }, after = codec.capture(p);
    assert.deepEqual(codec.restore(before).nodes[node], old);
    assert.deepEqual(codec.restore(after).nodes[node], moved);
    return { old, moved };
  }],
  ['global layer appearance', p => {
    const id = 'forest', display = p.extensions.display;
    applyLayerStyleEdit(p, id, {
      style: { ...p.styles[id], color: '#78a372' },
      styleRanges: display.styleRanges[id], minZoom: display.minZoom[id] ?? 10,
      maxZoom: display.maxZoom?.[id], policies: p.extensions.stylePolicies[id],
    });
    return p.styles[id].color;
  }],
];

function deterministic(index, run) {
  let serial = 0;
  globalThis.crypto = { randomUUID: () => `f0000000-0000-4000-8000-${(index * 1e6 + ++serial).toString(16).padStart(12, '0')}` };
  try { return run(); }
  finally { globalThis.crypto = webcrypto; }
}
const failures = [], completed = [];
let local;
function reopenLocal() {
  const window = planetWindow(globe, box, { projection, local: true, detached: true });
  window.styles = structuredClone(window.styles);
  window.defaults = structuredClone(window.defaults);
  window.extensions = structuredClone(window.extensions);
  window.extensions.planetOrigin = { planet: projection, box, editMode: 'full-geometry' };
  return window;
}
local = reopenLocal();
for (const [index, [name, action]] of steps.entries()) {
  try {
    const expected = deterministic(index + 1, () => action(flat));
    const actual = deterministic(index + 1, () => action(local));
    compare(expected, actual, name + '.result');
    compareMaps(flat, local, name);
    completed.push(name);
    console.log('PASS', name);
  } catch (error) {
    failures.push([name, error.message.split('\n')[0]]);
    console.log('FAIL', name, error.stack.split('\n').slice(0, 4).join('\n'));
    break;
  }
  if ((index + 1) % 5 === 0 || index === steps.length - 1) {
    try {
      replacePlanetArea(globe, local, box);
      if (index === 4 || index === 14) {
        const otherBox = { x: 100000, y: 100000, w: 5000, h: 4000 };
        const other = planetWindow(globe, otherBox, { projection, local: true, detached: true });
        other.extensions.planetOrigin = { planet: projection, box: otherBox, editMode: 'full-geometry' };
        addFeature(other, 'custom_point', [at(110, 140)]);
        replacePlanetArea(globe, other, otherBox);
      }
      const polar = index % 2 ? 'north' : 'south';
      reprojectProject(globe, { ...projection, editorProjection: polar });
      flat = saveReopen('planar', flat);
      globe = saveReopen('planet', globe);
      reprojectProject(globe, projection);
      local = reopenLocal();
      compareMaps(flat, local, 'after save and projection switch ' + (index + 1));
      console.log('PASS save, reopen and projection switch', index + 1, polar);
    } catch (error) {
      failures.push(['after save ' + (index + 1), error.message.split('\n')[0]]);
      console.log(error.stack.split('\n').slice(0, 8).join('\n'));
      break;
    }
  }
}
if (!failures.length) {
  const extracted = cropMap(planetWindow(globe, box, { projection }), box);
  saveReopen('extracted', extracted);
  try { compareMaps(flat, extracted, 'extracted'); }
  catch (error) { failures.push(['extracted', error.message.split('\n')[0]]); }
}
const report = { input, completed, failures, maxCoordinateDelta, featureCount: flat.features.length };
fs.writeFileSync(path.join(outputDir, 'report.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
if (failures.length) process.exitCode = 1;
