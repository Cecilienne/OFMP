import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { createProject, addFeature, validateProject } from '../../src/editor/model/model.js';
import { fillSnapshot } from '../../src/editor/fill/snapshot.js';
import { builtUpArea, scatterCoverage, recordScatterCoverage } from '../../src/editor/scatter/built-up.js';
import { objectVisibilityAllowed, resolvedTextStyle } from '../../src/editor/model/style-resolver.js';
import { geometryVisibleAtZoom, labelVisibleAtZoom } from '../../src/editor/render/tiles.js';
import { builtInStylePreset, applyStyleBundle } from '../../src/editor/model/style-io.js';
import { contains } from '../../src/editor/fill/geometry.js';
import { scatterFacilities } from '../../src/editor/scatter/generator.js';
import { classifyRouteBackbone, routePreferenceWeights } from '../../src/editor/scatter/route-backbone.js';
import { executeFill } from '../../src/editor/fill/worker.js';
import { SCATTER_TYPES } from '../../src/editor/scatter/generator.js';
import { OUTDOOR_DATA, scatterOutdoors } from '../../src/editor/scatter/outdoors.js';
import { LABEL_TYPES } from '../../src/editor/model/catalog.js';
import { adminLevel } from '../../src/editor/model/administrative-semantics.js';
import { orderedLayers } from '../../src/editor/ui/layer-picker.js';
import { inside } from '../../src/editor/scatter/context-geometry.js';
import { pointInPolygon } from '../../src/editor/geometry/line-math.js';
const box = (x, y, w, h) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
];

test('scatter uses the same polygon boundary and hole rules for indexed rings', () => {
  const circle = (radius) => Array.from({ length: 120 }, (_, i) => ({
    x: 50 + radius * Math.cos(i * Math.PI / 60), y: 60 + radius * Math.sin(i * Math.PI / 60),
  }));
  const rings = [circle(30), circle(9)];
  const probes = [...rings.flat()];
  for (let x = 18; x <= 82; x += 2)
    for (let y = 28; y <= 92; y += 2) probes.push({ x, y });
  for (const point of probes)
    assert.equal(inside(rings, point), pointInPolygon(point, rings[0]) && !pointInPolygon(point, rings[1]));
  for (const id of ['food_court', 'department_store', 'waste_disposal', 'telephone', 'social_facility', 'vending_machine'])
    assert.equal(SCATTER_TYPES.includes(id), false, id);
});

test('place catalog covers every administrative level and migrates the old order once', () => {
  const p = createProject(),
    levels = LABEL_TYPES.map((type) =>
      adminLevel(addFeature(p, 'label_' + type.id, [{ x: 10, y: 10 }], { name: type.name })),
    );
  assert.deepEqual([...new Set(levels)], [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  delete p.extensions.placeCatalogVersion;
  p.extensions.layerOrder = { 标记: ['label_hamlet', 'label_country', 'label_suburb', 'label_city'] };
  validateProject(p);
  const markerLayers = orderedLayers(p, '标记');
  const facilities = orderedLayers(p, '设施');
  assert.equal(facilities[facilities.findIndex(layer => layer.id === 'spring') + 1]?.id, 'waterfall');
  const ordered = markerLayers.filter((layer) => layer.type === 'text').map(
    (c) => LABEL_TYPES.find((type) => 'label_' + type.id === c.id).adminLevel,
  );
  assert.deepEqual(
    ordered,
    ordered.slice().sort((a, b) => a - b),
  );
  const frozen = JSON.stringify(p);
  validateProject(p);
  assert.equal(JSON.stringify(p), frozen);
});

test('backbone classification retains corridors between two junctions but peels attached side branches', () => {
  const features = [
      { id: 'main', category: 'primary' },
      { id: 'through', category: 'tertiary' },
      { id: 'branch', category: 'tertiary' },
      { id: 'twig', category: 'tertiary' },
      { id: 'second', category: 'secondary' },
    ],
    junctions = [
      { id: 'a', roads: ['main', 'through', 'branch'] },
      { id: 'b', roads: ['through', 'main'] },
      { id: 'c', roads: ['branch', 'twig'] },
      { id: 'd', roads: ['twig', 'second'] },
    ];
  let roles = classifyRouteBackbone(features, junctions);
  assert.equal(roles.get('through'), 'through', 'two contacts on the same arterial remain a through connection');
  assert.equal(roles.get('branch'), 'through', 'a connector reaching another arterial remains useful');
  roles = classifyRouteBackbone(features, junctions.slice(0, 3));
  assert.equal(roles.get('branch'), 'branch');
  assert.equal(roles.get('twig'), 'branch');
  assert.equal(roles.get('main'), 'arterial');
  const weights = routePreferenceWeights(features, junctions.slice(0, 3), roles);
  assert.ok(weights.get('main') > weights.get('through'));
  assert.ok(weights.get('through') > weights.get('branch'));
  assert.equal(
    routePreferenceWeights([{ id: 'local', category: 'tertiary' }], [], new Map([['local', 'branch']])).get('local'),
    1,
    'a distant arterial must not affect an independent local network',
  );
});

test('expanded outdoor facilities use aggregate six-site evidence and avoid occupied ground', () => {
  assert.equal(OUTDOOR_DATA.sources.length, 6);
  for (const id of ['toilets', 'cinema', 'drinking_water', 'bicycle_parking', 'post_box'])
    assert.ok(SCATTER_TYPES.includes(id), id);
  for (const id of ['tree','fountain','peak', 'power_tower', 'parking_entrance']) assert.ok(!SCATTER_TYPES.includes(id), id);
  const p = createProject();
  p.extent = { width: 1400, height: 1000 };
  addFeature(p, 'park', box(10, 10, 1380, 980));
  addFeature(p, 'footway', [
    { x: 40, y: 400 },
    { x: 1360, y: 400 },
  ]);
  addFeature(
    p,
    'primary',
    [
      { x: 40, y: 650 },
      { x: 1360, y: 650 },
    ],
    { style: { widthM: 20 }, extensions: { smartRoad: { enabled: false } } },
  );
  const blocked = addFeature(p, 'building', box(500, 300, 200, 250)),
    snapshot = fillSnapshot(p),
    rings = [box(10, 10, 1380, 980)],
    result = scatterFacilities({ snapshot, rings, category: 'toilets', density: 10, seed: 'outdoors' });
  assert.ok(result.points.length > 0);
  assert.ok(
    result.points.every((q) => !contains([blocked.nodes.map((id) => p.nodes[id])], q) && Math.abs(q.y - 650) >= 10),
  );
  const again = scatterFacilities({
    snapshot,
    rings,
    category: 'toilets',
    density: 10,
    seed: 'outdoors',
    existing: result.points,
  });
  assert.equal(
    again.points.length,
    0,
    'existing facilities must suppress the fixed plan, rather than trigger more random retries',
  );
});

test('all-facilities worker applies per-type coverage and creates no duplicate signals after a city extension', async () => {
  const p = createProject();
  p.extent = { width: 3000, height: 1800 };
  addFeature(p, 'residential', box(50, 50, 1500, 1500));
  const road = (id, points) =>
    addFeature(p, 'primary', points, { id, style: { widthM: 20 }, extensions: { smartRoad: { enabled: false } } });
  road('east-west', [
    { x: 100, y: 800 },
    { x: 1450, y: 800 },
  ]);
  road('north-south', [
    { x: 800, y: 100 },
    { x: 800, y: 1450 },
  ]);
  let snapshot = fillSnapshot(p, 1),
    result = await executeFill({
      mode: 'scatter',
      snapshot,
      revision: 'batch:1',
      point: { x: 500, y: 500 },
      scatterRange: 'built',
      scatterCategories: ['traffic_signals', 'bus_stop', 'toilets'],
      seed: 'batch',
    });
  assert.ok(result.coverages.length === 3);
  assert.equal(result.scatter.filter((q) => q.category === 'traffic_signals').length, 1);
  for (const entry of result.coverages)
    recordScatterCoverage(p, entry.category, entry.parts, entry.category, entry.manifest);
  const first = result.scatter.filter((q) => q.category === 'traffic_signals');
  addFeature(p, 'residential', box(1450, 50, 1400, 1500));
  road('extension', [
    { x: 1450, y: 800 },
    { x: 2800, y: 800 },
  ]);
  road('new-crossing', [
    { x: 2100, y: 100 },
    { x: 2100, y: 1450 },
  ]);
  snapshot = fillSnapshot(p, 2);
  result = await executeFill({
    mode: 'scatter',
    snapshot,
    revision: 'batch:2',
    point: { x: 500, y: 500 },
    scatterRange: 'built',
    scatterCategories: ['traffic_signals', 'bus_stop'],
    scatterExistingByCategory: { traffic_signals: first },
    scatterCoverageByCategory: Object.fromEntries(
      ['traffic_signals', 'bus_stop'].map((id) => [id, scatterCoverage(p, id)]),
    ),
    seed: 'extended',
  });
  const next = result.scatter.filter((q) => q.category === 'traffic_signals');
  assert.equal(next.length, 1);
  assert.equal(next[0].x, 2100);
  assert.ok(
    result.scatter
      .filter((q) => q.category === 'bus_stop')
      .every((q) => Math.abs(q.y - 800) >= 10 || Math.abs(q.x - 2100) >= 10),
  );
  for (const entry of result.coverages)
    recordScatterCoverage(p, entry.category, entry.parts, 'extended-' + entry.category, entry.manifest);
  const completed = await executeFill({
    mode: 'scatter',
    snapshot,
    revision: 'batch:2',
    point: { x: 500, y: 500 },
    scatterRange: 'built',
    scatterCategories: ['traffic_signals', 'bus_stop'],
    scatterCoverageByCategory: Object.fromEntries(
      ['traffic_signals', 'bus_stop'].map((id) => [id, scatterCoverage(p, id)]),
    ),
    seed: 'repeat',
  });
  assert.equal(completed.complete, true);
  assert.equal(completed.scatter.length, 0);
});

test('a batch preview and its click share the same seed, placements and coverage', async () => {
  const p = createProject();
  p.extent = { width: 1200, height: 1200 };
  const snapshot = fillSnapshot(p);
  const options = { mode: 'scatter', revision: 'preview:1', point: { x: 200, y: 200 },
    rings: [box(0, 0, 1200, 1200)], scatterCategories: ['bus_stop', 'crossing'], options: {} };
  const preview = await executeFill({ ...options, snapshot, previewOnly: true });
  const committed = await executeFill({ ...options, seed: preview.seed, point: { x: 250, y: 250 }, previousFootprint: null });
  assert.deepEqual(preview.scatter, committed.scatter);
  assert.equal(preview.coverages, undefined);
  assert.deepEqual(committed.coverages.map(record => record.category), options.scatterCategories);
  assert.strictEqual(preview.parts, committed.parts);
  await assert.rejects(executeFill({ ...options, revision: 'preview:2' }), /地图状态已变化/);
});

test('nested and overlapping land polygons count outdoor area only once', () => {
  const p = createProject();
  p.extent = { width: 1200, height: 1200 };
  const rings = [box(0, 0, 1200, 1200)];
  addFeature(p, 'park', box(100, 100, 1000, 1000));
  const sample = () =>
      scatterOutdoors({
        snapshot: fillSnapshot(p, p.features.length),
        rings,
        category: 'toilets',
        seed: 'overlapping-land',
        density: 1,
        random: () => 0.5,
      }),
    first = sample();
  addFeature(p, 'grass', box(300, 300, 300, 300));
  addFeature(p, 'park', box(100, 100, 1000, 1000));
  const nested = sample();
  assert.equal(nested.diagnostics.contexts['green:area'].expected, first.diagnostics.contexts['green:area'].expected);
  addFeature(p, 'plaza', box(700, 700, 200, 200));
  const mixed = sample();
  const ratio = mixed.diagnostics.contexts['green:area'].expected / first.diagnostics.contexts['green:area'].expected;
  assert.ok(
    Math.abs(ratio - 0.96) < 1e-9,
    'the smaller plaza must have its own context, without also counting as green area',
  );
});

test('bridge decks, platforms, roofs and unfinished structures are not indoor business hosts', () => {
  const p = createProject();
  p.extent = { width: 2400, height: 1400 };
  const rings = [box(0, 0, 2400, 1400)];
  for (const [i, id] of ['bridge_area', 'platform_area', 'building_roof', 'building_construction'].entries())
    addFeature(p, id, box(50 + i * 550, 100, 500, 1000));
  const snapshot = fillSnapshot(p, 1);
  for (const category of ['restaurant', 'clothes', 'cinema', 'atm']) {
    const result = scatterFacilities({ snapshot, rings, category, density: 10, seed: 'non-host-' + category });
    assert.equal(result.diagnostics.hosts, 0);
    assert.equal(result.points.length, 0);
  }
});

test('a complete all-facilities batch including new host landmarks does not reopen itself', async () => {
  const p = createProject();
  p.extent = { width: 1800, height: 1400 };
  addFeature(p, 'commercial', box(50, 50, 1700, 1300));
  addFeature(p, 'building_commercial', box(400, 350, 500, 400), { id: 'large-commercial' });
  addFeature(p, 'building_retail', box(1050, 350, 350, 400), { id: 'large-retail' });
  addFeature(
    p,
    'primary',
    [
      { x: 100, y: 850 },
      { x: 1650, y: 850 },
    ],
    { style: { widthM: 20 }, extensions: { smartRoad: { enabled: false } } },
  );
  const point = { x: 700, y: 800 },
    preview = await executeFill({
      mode: 'scatter',
      snapshot: fillSnapshot(p, 1),
      revision: 'complete-all:1',
      point,
      scatterRange: 'built',
      scatterCategories: SCATTER_TYPES,
      scatterDensity: 10,
      options: { seed: 'all-host-markers' },
      previewOnly: true,
    }),
    first = await executeFill({
      mode: 'scatter',
      snapshot: fillSnapshot(p, 1),
      revision: 'complete-all:1',
      point,
      scatterRange: 'built',
      scatterCategories: SCATTER_TYPES,
      scatterDensity: 10,
      seed: preview.seed,
    });
  assert.deepEqual(
    first.scatter,
    preview.scatter,
    'all-facilities commit must preserve preview positions and host identities',
  );
  assert.ok(
    first.scatter.some((q) => q.featureId),
    'the batch must include a newly generated host landmark',
  );
  for (const q of first.scatter)
    addFeature(p, q.category, [{ x: q.x, y: q.y }], q.featureId ? { id: q.featureId } : {});
  for (const c of first.coverages) recordScatterCoverage(p, c.category, c.parts, c.category, c.manifest);
  const again = await executeFill({
    mode: 'scatter',
    snapshot: fillSnapshot(p, 2),
    revision: 'complete-all:2',
    point,
    scatterRange: 'built',
    scatterCategories: SCATTER_TYPES,
    scatterCoverageByCategory: Object.fromEntries(SCATTER_TYPES.map((id) => [id, scatterCoverage(p, id)])),
    seed: 'all-host-markers-again',
  });
  assert.equal(again.complete, true);
  assert.equal(again.scatter.length, 0);
});

test('signals ignore crossings on separate levels and private or express-road approaches', () => {
  const rings = [box(0, 0, 1000, 1000)],
    road = (id, points, extra = {}) => ({
      id,
      role: 'road',
      geometry: 'line',
      category: 'primary',
      widthM: 18,
      rings: [points],
      oneway: 'no',
      ...extra,
    }),
    a = road('a', [
      { x: 100, y: 500 },
      { x: 900, y: 500 },
    ]),
    b = road('b', [
      { x: 500, y: 100 },
      { x: 500, y: 900 },
    ]);
  const make = (features) =>
    scatterFacilities({ snapshot: { features }, rings, category: 'traffic_signals', seed: 'level-check' }).points;
  assert.equal(make([a, b]).length, 1);
  assert.equal(make([a, { ...b, level: 1 }]).length, 0);
  assert.equal(make([a, { ...b, access: 'private' }]).length, 0);
  assert.equal(make([a, { ...b, motorroad: 'yes' }]).length, 0);
  const stem = road('stem', [
    { x: 500, y: 100 },
    { x: 500, y: 491 },
  ]);
  assert.equal(make([a, stem]).length, 1, 'a two-way T ending at the physical road edge is connected');
  assert.equal(
    make([
      { ...a, oneway: 'yes' },
      { ...stem, oneway: 'yes' },
    ]).length,
    0,
    'one-way merging T remains uncontrolled',
  );
  assert.equal(make([a, { ...stem, level: 1 }]).length, 0, 'edge contact on another level cannot create a junction');
  assert.equal(
    make([
      a,
      road('parallel', [
        { x: 100, y: 493 },
        { x: 450, y: 493 },
      ]),
    ]).length,
    0,
  );
});

test('edits inside a covered city keep the coverage for shops and signals', () => {
  const p = createProject();
  p.extent = { width: 3000, height: 2000 };
  addFeature(p, 'commercial', box(200, 200, 2000, 1200));
  const first = fillSnapshot(p),
    scope = builtUpArea(first, { x: 800, y: 800 }, [], { category: 'restaurant', includeManifest: true });
  recordScatterCoverage(p, 'restaurant', scope.parts, 'old-shops', scope.coverageManifest);
  recordScatterCoverage(p, 'traffic_signals', scope.parts, 'old-signals', scope.coverageManifest);
  assert.equal(Object.keys(p.extensions.facilityScatter.manifests).length, 1, 'types share the same source manifest');
  assert.equal(builtUpArea(first, { x: 800, y: 800 }, scatterCoverage(p, 'restaurant')).complete, true);
  addFeature(p, 'building_commercial', box(900, 800, 80, 60));
  const changed = fillSnapshot(p, 2),
    shops = builtUpArea(changed, { x: 800, y: 800 }, scatterCoverage(p, 'restaurant'), { category: 'restaurant' });
  assert.equal(shops.complete, true);
  assert.equal(
    builtUpArea(changed, { x: 800, y: 800 }, scatterCoverage(p, 'traffic_signals'), { category: 'traffic_signals' })
      .complete,
    true,
    'an unrelated building cannot re-randomize traffic signals',
  );
  addFeature(
    p,
    'primary',
    [
      { x: 800, y: 600 },
      { x: 1500, y: 600 },
    ],
    { style: { widthM: 30 }, extensions: { smartRoad: { enabled: false } } },
  );
  const roadSnapshot = fillSnapshot(p, 3),
    roads = builtUpArea(roadSnapshot, { x: 800, y: 800 }, scatterCoverage(p, 'traffic_signals'), {
      category: 'traffic_signals',
      includeManifest: true,
    });
  assert.equal(roads.complete, true, 'a road wholly within the covered city does not reopen it');
  assert.equal(
    builtUpArea(roadSnapshot, { x: 800, y: 800 }, scatterCoverage(p, 'traffic_signals'), {
      category: 'traffic_signals',
    }).complete,
    true,
  );
  const restored = validateProject(JSON.parse(JSON.stringify(p)));
  assert.equal(
    builtUpArea(roadSnapshot, { x: 800, y: 800 }, scatterCoverage(restored, 'traffic_signals'), {
      category: 'traffic_signals',
    }).complete,
    true,
  );
});

test('visibility permission is independent of paint permission and the three presets enable place names', () => {
  for (const name of ['osm', 'gray', 'dark']) {
    const p = createProject();
    applyStyleBundle(p, builtInStylePreset(p, name), { replace: true });
    const city = addFeature(p, 'label_city', [{ x: 300, y: 300 }], { name: '测试城市' });
    assert.equal(objectVisibilityAllowed(p, city), true, name);
    city.display = { minZoom: 10, maxZoom: 13 };
    assert.equal(geometryVisibleAtZoom(p, city, 14), false);
    assert.equal(labelVisibleAtZoom(p, city, 14), false);
    if (name !== 'osm')
      for (const id of ['rail_station', 'metro_station', 'tram_stop']) {
        const station = addFeature(p, id, [{ x: 20, y: 20 }]);
        assert.equal(objectVisibilityAllowed(p, station), true, name + ':' + id);
      }
    const building = addFeature(p, 'building', box(10, 10, 20, 20));
    p.extensions.stylePolicies.building = { allowStyle: true, allowVisibility: false };
    assert.equal(objectVisibilityAllowed(p, building), false);
    p.extensions.stylePolicies.building.allowVisibility = true;
    assert.equal(objectVisibilityAllowed(p, building), true);
  }
});

test('checking one city cannot mark changes in a different covered city as examined', () => {
  const p = createProject();
  p.extent = { width: 7000, height: 2000 };
  addFeature(p, 'commercial', box(200, 200, 1400, 1200));
  addFeature(p, 'commercial', box(5000, 200, 1400, 1200));
  const pointA = { x: 800, y: 800 },
    pointB = { x: 5600, y: 800 },
    old = fillSnapshot(p);
  for (const point of [pointA, pointB]) {
    const scope = builtUpArea(old, point, [], { category: 'restaurant', includeManifest: true });
    recordScatterCoverage(p, 'restaurant', scope.parts, String(point.x), scope.coverageManifest);
  }
  addFeature(p, 'commercial', box(1550, 700, 180, 100));
  addFeature(p, 'commercial', box(6350, 700, 180, 100));
  const changed = fillSnapshot(p, 2),
    scopeA = builtUpArea(changed, pointA, scatterCoverage(p, 'restaurant'), {
      category: 'restaurant',
      includeManifest: true,
    });
  recordScatterCoverage(p, 'restaurant', scopeA.parts, 'new-a', scopeA.coverageManifest);
  assert.equal(
    builtUpArea(changed, pointA, scatterCoverage(p, 'restaurant'), { category: 'restaurant' }).complete,
    true,
    'the checked local patch must not reopen indefinitely',
  );
  const scopeB = builtUpArea(changed, pointB, scatterCoverage(p, 'restaurant'), { category: 'restaurant' });
  assert.equal(scopeB.complete, false, 'the other city still has unchecked new land');
  assert.ok(scopeB.parts.some((r) => contains(r, { x: 6460, y: 750 })));
});

test('legacy icon ranges above z24 normalize once and a saved project remains valid', () => {
  const p = createProject(),
    city = addFeature(p, 'label_city', [{ x: 30, y: 30 }], { name: '旧地名', label: { minZoom: 6, maxZoom: 14 } });
  delete p.extensions.display.pointTextStyleVersion;
  p.extensions.display.styleRanges.bench = [{ minZoom: 17, maxZoom: 24.999, style: { iconSizePx: 12 } }];
  p.extensions.display.styleRanges.waste_basket = [{ minZoom: '17', maxZoom: '24.999', style: { iconSizePx: 12 } }];
  city.styleRanges = [{ minZoom: 22, maxZoom: 25, style: { opacity: 0.8 } }];
  delete p.extensions.stylePolicies.label_city.allowVisibility;
  validateProject(p);
  assert.equal(p.extensions.display.styleRanges.bench[0].maxZoom, 24);
  assert.equal(p.extensions.display.styleRanges.waste_basket[0].maxZoom, 24);
  assert.equal(city.styleRanges[0].maxZoom, 24);
  assert.deepEqual(city.display, { minZoom: 6, maxZoom: 14 });
  assert.equal(city.label.minZoom, undefined);
  assert.equal(city.label.maxZoom, undefined);
  const restored = validateProject(JSON.parse(JSON.stringify(p)));
  assert.equal(resolvedTextStyle(restored, restored.features[0]).maxZoom, 14);
});
