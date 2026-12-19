import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { createProject, addFeature, category } from "../../src/editor/model/model.js";
import { minimumZoom, baseMinimumZoom } from "../../src/editor/state/settings.js";
import {
  cycleLineOverlap,
  effectiveLineRelation,
  lineRelation,
  setLineOverlap,
} from "../../src/editor/model/line-overlaps.js";
import { syncSmartOverlaps } from "../../src/editor/model/smart-overlaps.js";
import { clearNodeWindows } from "../../src/editor/geometry/node-window.js";
import { createPlanet } from "../../src/planet/project.js";
import { longitudeLabel } from "../../src/planet/coordinates.js";
import { drawing } from "../../src/editor/render/render.js";
import { BoundsIndex } from "../../src/editor/render/bounds-index.js";
import { overviewFeatures } from "../../src/planet/overview-features.js";
import { VectorTileCache } from "../../src/editor/render/tiles.js";
import { planPaint } from "../../src/editor/render/paint-plan.js";
import { overlapBatches } from "../../src/editor/model/line-overlaps.js";
import { crossingLocations } from "../../src/editor/model/crossing-location.js";
import { structuredRoadOcclusion } from "../../src/editor/render/structured-road-occlusion.js";
import { roadOverlapRegions } from "../../src/editor/geometry/road-overlap-regions.js";

test('explicit crossing order remains available for non-road lines', () => {
  const features = ['a', 'b', 'c'].map((id) => ({ id, category: 'boundary' }));
  const p = {
    extensions: {
      lineOverlaps: [
        { above: 'a', below: 'b' },
        { above: 'b', below: 'c' },
      ],
    },
  };
  const result = planPaint(
    p,
    features,
    (f) => f.id,
    () => false,
  );
  assert.deepEqual(
    result.features.map((f) => f.id),
    ['c', 'b', 'a'],
  );
  assert.equal(result.masked.size, 0);
  p.extensions.lineOverlaps.push({ above: 'c', below: 'a' });
  const cycle = planPaint(
    p,
    features,
    (f) => f.id,
    () => false,
  );
  assert.equal(cycle.features.length, 3);
  assert.equal(cycle.masked.size, 3);
});

test('road edge planes are automatic: same bridge level shares a batch and different levels do not', () => {
  const p = {
    extensions: {
      lineOverlaps: [
        { above: 'a', below: 'b', flat: true },
        { above: 'b', below: 'c', flat: true },
        { above: 'a', below: 'c' },
      ],
    },
  };
  const features = ['a', 'b', 'c'].map((id) => ({ id, category: 'primary', structure: 'bridge', level: 0 }));
  const key = overlapBatches(p, features);
  assert.equal(key(features[0]), key(features[2]));
  features[2].level = 1;
  const splitKey = overlapBatches(p, features);
  assert.notEqual(splitKey(features[0]), splitKey(features[2]));
  const result = planPaint(p, features, key, (feature) => feature.category === 'primary');
  assert.deepEqual(result.features, features, 'legacy road relations do not reorder automatic grade planes');
});

test('road offset applies once to default, layer and object thresholds', () => {
  const p = createProject();
  p.extensions.display = { roadZoomOffset: 8, minZoom: { street: 10 } };
  assert.equal(baseMinimumZoom(category('street'), p), 10);
  assert.equal(minimumZoom(category('street'), p), 18);
  assert.equal(minimumZoom(category('street'), p, 9), 17);
  assert.ok(minimumZoom(category('motorway_link'), p) <= 24);
  p.extensions.display.lodEnabled = false;
  assert.equal(minimumZoom(category('street'), p, 24), -Infinity);
});

test('road overlap is local to the crossing nearest the pointer and never becomes a pair-wide relation', () => {
  const p = createProject();
  const a = addFeature(p, 'street', [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
  ]);
  const b = addFeature(p, 'street', [
    { x: 5, y: -5 },
    { x: 5, y: 5 },
  ]);
  const selected = [a.id, b.id];
  cycleLineOverlap(p, selected);
  assert.equal(lineRelation(p, ...selected), undefined);
  cycleLineOverlap(p, selected, { x: 5, y: 0 });
  const saved = p.extensions.lineOverlaps[0];
  assert.ok(saved.crossing);
  assert.ok(Math.hypot(saved.crossing.x - 5, saved.crossing.y) < 1e-7);
  syncSmartOverlaps(p);
  assert.equal(p.extensions.lineOverlaps.length, 1, 'opening or editing retains the keyed local relation');
});

test('the first Q press reverses the currently visible bridge order at one crossing', () => {
  const p = createProject();
  const a = addFeature(p, 'street', [
      { x: 0, y: 50 },
      { x: 100, y: 50 },
    ]),
    b = addFeature(p, 'service', [
      { x: 50, y: 0 },
      { x: 50, y: 100 },
    ]);
  a.structure = b.structure = 'bridge';
  const crossing = crossingLocations(p, a, b)[0],
    before = effectiveLineRelation(p, a, b, crossing);
  cycleLineOverlap(p, [a.id, b.id], crossing);
  const after = lineRelation(p, a.id, b.id, crossing);
  assert.equal(after.above, before.below);
  assert.equal(after.below, before.above);
  assert.equal(after.flat, undefined);
});

test('ground crossing order changes fill only and bridge span relations resolve from source IDs', () => {
  const p = createProject();
  p.extensions.display = { ...p.extensions.display, lodEnabled: false };
  const a = addFeature(p, 'street', [
      { x: 0, y: 50 },
      { x: 100, y: 50 },
    ]),
    b = addFeature(p, 'service', [
      { x: 50, y: 0 },
      { x: 50, y: 100 },
    ]);
  const crossing = crossingLocations(p, a, b)[0];
  setLineOverlap(p, a.id, b.id, false, crossing);
  let svg = drawing(p, { scale: 1, labels: false });
  assert.match(svg, /data-structure-overlays="ground"/);
  assert.doesNotMatch(svg, /structured-edge-ground-\d+"/);

  a.spans = [{ id: 'a-deck', kind: 'bridge', from: a.nodes[0], to: a.nodes[1], level: 1 }];
  b.spans = [{ id: 'b-deck', kind: 'bridge', from: b.nodes[0], to: b.nodes[1], level: 1 }];
  svg = drawing(p, { scale: 1, labels: false });
  assert.match(svg, /data-structure-overlays="bridge"/);
  assert.match(svg, /stroke-width="4" stroke-linejoin="round"/);
});

test('a local bridge crossing creates one exact clipped overlay without cutting either path', () => {
  const p = createProject();
  const a = addFeature(p, 'primary', [
      { x: 0, y: 0 },
      { x: 10, y: 10 },
    ]),
    b = addFeature(p, 'secondary', [
      { x: 0, y: 10 },
      { x: 10, y: 0 },
    ]);
  a.structure = b.structure = 'bridge';
  a.level = b.level = 1;
  const crossing = crossingLocations(p, a, b)[0];
  setLineOverlap(p, a.id, b.id, false, crossing);
  const result = structuredRoadOcclusion(p, [a, b], {
    width: () => 8,
    bounds: { x: 0, y: 0, w: 10, h: 10 },
  });
  assert.equal(result.components.length, 1);
  assert.equal(result.overlays.length, 1);
  assert.equal(result.overlays[0].feature.id, a.id);
  assert.equal(a.nodes.length, 2);
  assert.equal(b.nodes.length, 2);
});

test('a local decision cannot override an absolute bridge-ground crossing, including span structure', () => {
  const p = createProject();
  const bridge = addFeature(p, 'primary', [
      { x: 0, y: 5 },
      { x: 10, y: 5 },
    ]),
    ground = addFeature(p, 'secondary', [
      { x: 5, y: 0 },
      { x: 5, y: 10 },
    ]);
  bridge.spans = [{ id: 'deck', kind: 'bridge', from: bridge.nodes[0], to: bridge.nodes[1], level: 1 }];
  const crossing = crossingLocations(p, bridge, ground)[0];
  setLineOverlap(p, ground.id, bridge.id, false, crossing);
  assert.equal(p.extensions.lineOverlaps?.length || 0, 0);
  assert.equal(effectiveLineRelation(p, bridge, ground, crossing).above, bridge.id);
});

test('display overlap batches join only touching silhouettes when a painted width is supplied', () => {
  const p = createProject();
  const a = addFeature(p, 'street', [
      { x: 0, y: 0 },
      { x: 20, y: 0 },
    ]),
    b = addFeature(p, 'secondary', [
      { x: 10, y: -10 },
      { x: 10, y: 10 },
    ]),
    far = addFeature(p, 'street', [
      { x: 1000, y: 0 },
      { x: 1020, y: 0 },
    ]);
  const batch = overlapBatches(p, [a, b, far], () => 8);
  assert.equal(batch(a), batch(b));
  assert.notEqual(batch(a), batch(far));
});

test('triple overlap resolves transitive local order inside only the shared connected region', () => {
  const p = createProject();
  const a = addFeature(p, 'primary', [
      { x: 0, y: 50 },
      { x: 100, y: 50 },
    ]),
    b = addFeature(p, 'primary', [
      { x: 50, y: 0 },
      { x: 50, y: 100 },
    ]),
    c = addFeature(p, 'primary', [
      { x: 0, y: 0 },
      { x: 100, y: 100 },
    ]);
  a.structure = b.structure = c.structure = 'bridge';
  const ab = crossingLocations(p, a, b)[0],
    bc = crossingLocations(p, b, c)[0];
  p.extensions.lineOverlaps = [
    { above: a.id, below: b.id, crossing: ab },
    { above: b.id, below: c.id, crossing: bc },
  ];
  const masks = structuredRoadOcclusion(p, [a, b, c], {
    width: () => 20,
    bounds: { x: 0, y: 0, w: 100, h: 100 },
  });
  assert.equal(masks.hidden.has(a.id), false, 'top road keeps its edge');
  assert.ok(masks.hidden.has(b.id));
  assert.ok(masks.hidden.has(c.id));
  assert.ok(masks.components.some((component) => component.effectiveRelation?.inferred));
});

test('two nearby crossings remain separate when their overlap regions are disconnected', () => {
  const p = createProject();
  const horizontal = addFeature(p, 'street', [
      { x: -20, y: 0 },
      { x: 20, y: 0 },
    ]),
    loop = addFeature(p, 'street', [
      { x: -4, y: -20 },
      { x: -4, y: 20 },
      { x: 4, y: 20 },
      { x: 4, y: -20 },
    ]);
  horizontal.style.widthM = loop.style.widthM = 2;
  assert.equal(roadOverlapRegions(p, horizontal, loop).length, 2);
  const crossings = crossingLocations(p, horizontal, loop);
  assert.equal(crossings.length, 2);
  assert.notEqual(crossings[0].key, crossings[1].key);
  setLineOverlap(p, horizontal.id, loop.id, false, crossings[0]);
  assert.ok(lineRelation(p, horizontal.id, loop.id, crossings[0]));
  assert.equal(lineRelation(p, horizontal.id, loop.id, crossings[1]), undefined);
});

test('detailed roads compose tunnel, ground and bridge layers without runtime crossing fragments', () => {
  const p = createProject();
  const tunnel = addFeature(p, 'street', [
      { x: 0, y: 10 },
      { x: 100, y: 10 },
    ]),
    ground = addFeature(p, 'street', [
      { x: 0, y: 30 },
      { x: 100, y: 30 },
    ]),
    bridge = addFeature(p, 'street', [
      { x: 0, y: 50 },
      { x: 100, y: 50 },
    ]);
  tunnel.structure = 'tunnel';
  bridge.structure = 'bridge';
  const svg = drawing(p, { scale: 1, labels: false });
  const below = svg.indexOf('data-structure-layer="tunnel"'),
    middle = svg.indexOf('data-structure-layer="ground"'),
    above = svg.indexOf('data-structure-layer="bridge"');
  assert.ok(below >= 0 && below < middle && middle < above);
  assert.doesNotMatch(svg, /:crossing:/);
  assert.doesNotMatch(svg, /id="road-edge-/);
  assert.ok(svg.includes(`data-id="${ground.id}"`) || svg.includes(`data-smart-child=`));
});

test('bridge and tunnel height levels paint as separate planes while equal levels share one plane', () => {
  const p = createProject();
  p.extensions.display = { ...p.extensions.display, lodEnabled: false };
  const low = addFeature(p, 'street', [
      { x: 0, y: 50 },
      { x: 100, y: 50 },
    ]),
    peer = addFeature(p, 'service', [
      { x: 25, y: 0 },
      { x: 25, y: 100 },
    ]),
    high = addFeature(p, 'street', [
      { x: 75, y: 0 },
      { x: 75, y: 100 },
    ]);
  low.structure = peer.structure = high.structure = 'bridge';
  low.level = peer.level = 1;
  high.level = 2;
  const svg = drawing(p, { scale: 1, labels: false });
  assert.equal((svg.match(/data-structure-layer="bridge"/g) || []).length, 2);
  assert.equal((svg.match(/structured-edge-bridge-/g) || []).length, 0, 'automatic planes need no polygon masks');
  const lowAt = svg.indexOf('data-road-level="1"'),
    highAt = svg.indexOf('data-road-level="2"');
  assert.ok(lowAt >= 0 && highAt > lowAt, 'the higher bridge plane paints after the lower plane');
});

test('far zoom bypasses structured masks and uses one conventional road layer', () => {
  const p = createProject();
  p.extensions.display = { ...p.extensions.display, lodEnabled: false };
  const bridge = addFeature(p, 'street', [
      { x: 0, y: 50 },
      { x: 100, y: 50 },
    ]),
    tunnel = addFeature(p, 'street', [
      { x: 50, y: 0 },
      { x: 50, y: 100 },
    ]);
  bridge.structure = 'bridge';
  tunnel.structure = 'tunnel';
  const svg = drawing(p, { scale: 1e-5, labels: false });
  assert.match(svg, /data-structure-layer="ground"/);
  assert.doesNotMatch(svg, /data-structure-layer="bridge"|data-structure-layer="tunnel"/);
  assert.doesNotMatch(svg, /structured-edge-/);
});

test('bridge and tunnel state boundaries overlap slightly and leave no internal cap seam', () => {
  const p = createProject();
  const road = addFeature(p, 'footway', [
    { x: 0, y: 0 },
    { x: 50, y: 0 },
    { x: 100, y: 0 },
  ]);
  road.spans = [{ id: 'deck', kind: 'bridge', from: road.nodes[1], to: road.nodes[2], level: 1 }];
  const svg = drawing(p, { scale: 1, labels: false });
  assert.match(svg, /L50\.7,0/);
  assert.match(svg, /M49\.3,0 L100,0/);
  assert.doesNotMatch(svg, /cx="50" cy="0"/);
});

test('rail and building objects retain physical tunnel-ground-bridge order around the road renderer', () => {
  const p = createProject();
  const tunnelRail = addFeature(p, 'rail', [
      { x: 0, y: 20 },
      { x: 100, y: 20 },
    ]),
    building = addFeature(p, 'building', [
      { x: 20, y: 30 },
      { x: 80, y: 30 },
      { x: 80, y: 70 },
      { x: 20, y: 70 },
    ]),
    bridgeRail = addFeature(p, 'rail', [
      { x: 0, y: 80 },
      { x: 100, y: 80 },
    ]);
  tunnelRail.structure = 'tunnel';
  bridgeRail.structure = 'bridge';
  const svg = drawing(p, { scale: 1, labels: false });
  const tunnelAt = svg.indexOf(`data-id="${tunnelRail.id}"`),
    buildingAt = svg.indexOf(`data-id="${building.id}"`),
    bridgeAt = svg.indexOf(`data-id="${bridgeRail.id}"`);
  assert.ok(tunnelAt >= 0 && tunnelAt < buildingAt && buildingAt < bridgeAt);
});

test('source tiles cull offscreen and below-LOD objects before runtime derivation', () => {
  const p = createProject();
  const near = addFeature(p, 'primary', [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ]),
    far = addFeature(p, 'primary', [
      { x: 5000, y: 5000 },
      { x: 5100, y: 5000 },
    ]);
  const cache = new VectorTileCache();
  const tile = cache.sourceView(p, 1, 1, { x: -50, y: -50, w: 200, h: 200 });
  assert.ok(tile.project.features.includes(near));
  assert.equal(tile.project.features.includes(far), false);
  const overview = cache.sourceView(p, 1, 1e-5, { x: -50, y: -50, w: 200, h: 200 });
  assert.equal(overview.project.features.includes(near), false, 'a hidden detail never enters smart-road derivation');
});

test('moving bridge roads never creates a persistent pair overlap record', () => {
  const p = createProject();
  const a = addFeature(p, 'trunk', [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
  ]);
  const b = addFeature(p, 'trunk_link', [
    { x: 50, y: 30 },
    { x: 50, y: 50 },
  ]);
  a.structure = b.structure = 'bridge';
  syncSmartOverlaps(p);
  setLineOverlap(p, b.id, a.id);
  p.nodes[b.nodes[0]].y = 0;
  clearNodeWindows(p);
  syncSmartOverlaps(p);
  assert.equal(lineRelation(p, a.id, b.id, { order: 0 }), undefined);
  p.nodes[b.nodes[0]].y = 30;
  clearNodeWindows(p);
  syncSmartOverlaps(p);
  assert.equal(lineRelation(p, a.id, b.id, { order: 0 }), undefined);
});

test('world background uses unclamped paths and distinguishes both antimeridian edges', () => {
  const p = createPlanet();
  const markup = drawing(p, { labels: false, scale: 1e-5 });
  assert.ok(markup.includes(`M0 0H${p.extent.width}V${p.extent.height}H0Z`));
  assert.equal(longitudeLabel(180), '180°E');
  assert.equal(longitudeLabel(-180), '180°W');
});

test('world-spanning objects occupy one index record and local queries exclude remote objects', () => {
  const index = new BoundsIndex();
  index.insert('coastline', { x: 0, y: 0, x2: 4e7, y2: 4e7 });
  for (let i = 0; i < 10000; i++) index.insert(i, { x: i * 1000, y: 0, x2: i * 1000 + 10, y2: 10 });
  assert.equal(index.records.length, 10001);
  assert.deepEqual(new Set(index.query({ x: 4999999, y: 0, x2: 5000020, y2: 10 })), new Set(['coastline', 5000]));
});

test('globe overview simplifies long geometry without changing persistent node IDs', () => {
  const p = createPlanet();
  const points = Array.from({ length: 50000 }, (_, i) => ({ x: 1000 + i, y: 1000 + Math.sin(i / 100) }));
  const f = addFeature(p, 'island', points);
  const original = f.nodes;
  const result = overviewFeatures(p);
  assert.equal(f.nodes, original);
  assert.equal(f.nodes.length, 50000);
  assert.ok(result.length === 0 || result[0].nodes.length < 1000);
});

test('point and area geometry cannot poison the shared viewport index with undefined widths', () => {
  const p = createProject();
  p.extensions.display = { lodEnabled: false };
  const point = addFeature(p, 'label_poi', [{ x: 50, y: 50 }]);
  const road = addFeature(p, 'street', [
    { x: 0, y: 50 },
    { x: 100, y: 50 },
  ]);
  const cache = new VectorTileCache();
  const entry = cache.layout(p, 0, 1);
  const found = cache.query(entry, { x: 0, y: 0, w: 100, h: 100 }).features;
  assert.ok(found.includes(point));
  assert.ok(found.includes(road));
});
