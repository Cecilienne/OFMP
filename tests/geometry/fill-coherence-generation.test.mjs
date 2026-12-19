import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { localRegions } from '../../src/editor/fill/local-regions.js';
import { parcelIndex, parcelAt } from '../../src/editor/fill/parcels.js';
import { polygon, close, area, contains } from '../../src/editor/fill/geometry.js';
import { executeFill } from '../../src/editor/fill/worker.js';
import * as generator from '../../src/building/src/index.mjs';
globalThis.crypto ??= webcrypto;
const box = (x, y, w, h) =>
    close([
      { x, y },
      { x: x + w, y },
      { x: x + w, y: y + h },
      { x, y: y + h },
    ]),
  L = close(
    [
      [0, 0],
      [260, 0],
      [260, 30],
      [80, 30],
      [80, 240],
      [0, 240],
    ].map(([x, y]) => ({ x, y })),
  ),
  road = (id, ring, category = 'tertiary') => ({
    id,
    category,
    role: 'road',
    geometry: 'line',
    widthM: 6,
    rings: [ring],
    kinds: ring.slice(1).map(() => 'ground'),
  }),
  template = (ring, buildings) => ({
    ring_dm: ring.map((p) => [p.x * 10, p.y * 10]),
    buildings: buildings.map((r) => ({ ring_dm: r.map((p) => [p.x * 10, p.y * 10]), tags: { building: 'yes' } })),
  }),
  pack = generator.preparePack({
    styleFamily: 'china',
    templates: [
      template(box(0, 0, 100, 100), [box(20, 20, 20, 20)]),
      template(box(0, 0, 40, 40), [box(10, 10, 12, 12)]),
    ],
  });

test('a connected L-shaped strip beside a building stays one usable land region', () => {
  const regions = localRegions([polygon([L])], { minArea: 40 });
  assert.equal(regions.length, 1, 'ordinary concave corners were treated as narrow necks');
  assert.ok(area([polygon(regions[0])]) > area([polygon([L])]) * 0.99);
});
test('dissolving false pocket cuts leaves no internal diagonal edges', () => {
  const regions = localRegions([polygon([L])], { minArea: 40 });
  assert.ok(
    regions.some((r) => contains(r, { x: 200, y: 15 }) && contains(r, { x: 40, y: 180 })),
    'the same empty area was divided by an artificial chord',
  );
});
test('land changes do not rebuild the whole road topology', () => {
  const cache = new Map(),
    snapshot = { extent: { width: 600, height: 500 }, features: [road('outer', box(50, 50, 400, 350))] },
    options = { excludeLand: true },
    first = parcelIndex(snapshot, options, 'land', undefined, cache),
    second = parcelIndex(
      {
        ...snapshot,
        features: [
          { id: 'new-land', role: 'land', geometry: 'polygon', rings: [box(120, 120, 40, 40)] },
          ...snapshot.features,
        ],
      },
      options,
      'land',
      undefined,
      cache,
    );
  assert.strictEqual(first.faces, second.faces, 'adding a land polygon rebuilt the road graph');
  assert.notDeepEqual(parcelAt(first, { x: 200, y: 200 }).rings, parcelAt(second, { x: 200, y: 200 }).rings);
});
test('tiny circular structures cannot be selected as a residential source block', () => {
  const circle = (cx, cy) =>
      close(
        Array.from({ length: 20 }, (_, i) => ({
          x: cx + 1.3 * Math.cos((i * Math.PI) / 10),
          y: cy + 1.3 * Math.sin((i * Math.PI) / 10),
        })),
      ),
    small = generator.preparePack({
      styleFamily: 'china',
      templates: [template(box(0, 0, 20, 20), [circle(5, 5), circle(10, 10)])],
    });
  assert.equal(
    generator.rankTemplates(small, box(0, 0, 20, 20)).length,
    0,
    'two decorative/tower footprints were ranked as a residential block',
  );
});
test('clicking an unmatched block never silently replaces the previewed area', async () => {
  const rings = [
      close(
        [
          [180, 100],
          [220, 100],
          [220, 180],
          [300, 180],
          [300, 220],
          [220, 220],
          [220, 300],
          [180, 300],
          [180, 220],
          [100, 220],
          [100, 180],
          [180, 180],
        ].map(([x, y]) => ({ x, y })),
      ),
    ],
    request = {
      snapshot: { extent: { width: 500, height: 500 }, features: [] },
      revision: 'coherent-cross',
      mode: 'building',
      options: { buildingMode: 'draw', maxBlockArea: 1e9 },
      rings,
      point: { x: 200, y: 200 },
      seed: 'coherent-cross',
    },
    preview = await executeFill({ ...request, previewOnly: true }, { loadPack: async () => pack }),
    made = await executeFill(request, { loadPack: async () => pack });
  assert.deepEqual(made.rings, preview.rings, 'the previewed region shrank after clicking');
  assert.ok(made.buildings.length);
});
test('small residential plots produce a useful building rather than fail full-block matching', async () => {
  const result = await executeFill(
    {
      snapshot: { extent: { width: 500, height: 500 }, features: [] },
      revision: 'tiny-plot',
      mode: 'building',
      options: { buildingMode: 'draw' },
      rings: [box(100, 100, 18, 18)],
      point: { x: 109, y: 109 },
      seed: 'one-house',
    },
    { loadPack: async () => pack },
  );
  assert.ok(result.buildings.length >= 1);
});
test('the building package exposes single and along-line shape matching', () => {
  assert.equal(typeof generator.generateSingleBuilding, 'function');
  assert.equal(typeof generator.generateBuildingsAlongLine, 'function');
});

test('ignored minor roads may divide buildable geometry without selecting only one side of the street block', () => {
  const snapshot = {
      extent: { width: 600, height: 500 },
      features: [
        road('outer', box(50, 50, 400, 350)),
        road(
          'minor',
          [
            { x: 220, y: 50 },
            { x: 220, y: 400 },
          ],
          'street',
        ),
      ],
    },
    index = parcelIndex(snapshot, { ignoreLowRoads: true, minWidth: 0 }, 'building'),
    target = parcelAt(index, { x: 150, y: 220 });
  assert.ok(target);
  assert.ok(
    (target.parts || [target.rings]).some((r) => contains(r, { x: 300, y: 220 })),
    'ignored local road silently changed the selected block',
  );
  assert.ok(
    !(target.parts || [target.rings]).some((r) => contains(r, { x: 220, y: 220 })),
    'buildable region includes the road surface',
  );
});

test('changing style or placing labels cannot rebuild a geometrically unchanged worker index', async () => {
  const snapshot = {
      extent: { width: 500, height: 500 },
      features: [road('stable-worker-block', box(100, 100, 200, 200))],
    },
    stages = [],
    base = { mode: 'building', options: { style: 'japan' }, point: { x: 200, y: 200 }, previewOnly: true };
  await executeFill({ ...base, snapshot, revision: 'worker-warm-a' }, { onStage: (s) => stages.push(s) });
  assert.ok(stages.length > 0);
  stages.length = 0;
  await executeFill(
    {
      ...base,
      snapshot: structuredClone(snapshot),
      revision: 'worker-warm-b',
      options: { style: 'china', seed: 'another-building-seed' },
    },
    { onStage: (s) => stages.push(s) },
  );
  assert.deepEqual(stages, [], 'style or non-geometric edit rebuilt the spatial index');
});

test('land generation cannot fall back to a house outside any selected land polygon', async () => {
  const r = await executeFill(
    {
      snapshot: { extent: { width: 500, height: 500 }, features: [] },
      revision: 'no-land-here',
      mode: 'building',
      options: { buildingMode: 'land' },
      point: { x: 200, y: 200 },
      seed: 'land-fallback',
    },
    { loadPack: async () => pack },
  );
  assert.equal(r, null);
});
test('small-range fallback retains water exclusions rather than replacing the whole available mask', async () => {
  const r = await executeFill(
    {
      snapshot: {
        extent: { width: 500, height: 500 },
        features: [{ id: 'lake', role: 'water', geometry: 'polygon', rings: [box(100, 100, 80, 80)] }],
      },
      revision: 'tiny-in-water',
      mode: 'building',
      options: { buildingMode: 'draw' },
      rings: [box(120, 120, 4, 4)],
      point: { x: 122, y: 122 },
      seed: 'water-fallback',
    },
    { loadPack: async () => pack },
  ).catch(() => null);
  assert.equal(r, null);
});

test('a click during pending cursor movement commits the visible preview rather than a shifted fringe', async () => {
  const request = {
      snapshot: {
        extent: { width: 2000, height: 1400 },
        features: [
          road('anchored-street', [
            { x: 100, y: 600 },
            { x: 1600, y: 600 },
          ]),
        ],
      },
      revision: 'visible-selection-anchor',
      mode: 'building',
      options: { maxBlockArea: 10000 },
      point: { x: 700, y: 625 },
    },
    preview = await executeFill({ ...request, previewOnly: true }, { loadPack: async () => pack });
  assert.ok(preview);
  const made = await executeFill(
    {
      ...request,
      point: { x: 715, y: 625 },
      selectionToken: preview.selectionToken,
      targetSeed: preview.targetSeed,
      seed: 'anchored-click',
    },
    { loadPack: async () => pack },
  );
  assert.ok(made.buildings.length);
  assert.deepEqual(made.rings, preview.rings, 'the click recomputed and shifted the visible range');
});

test('cached road topology still combines a pruned road with an existing land boundary to enclose a parcel', () => {
  const snapshot = {
      extent: { width: 500, height: 500 },
      features: [
        { id: 'existing-land', role: 'land', geometry: 'polygon', rings: [box(200, 100, 200, 300)] },
        road('C-shaped-street', [
          { x: 200, y: 150 },
          { x: 120, y: 150 },
          { x: 120, y: 300 },
          { x: 200, y: 300 },
        ]),
      ],
    },
    index = parcelIndex(snapshot, { ignoreLowRoads: false, excludeLand: true, excludeBuildings: false }, 'land'),
    target = parcelAt(index, { x: 160, y: 220 });
  assert.ok(target);
  assert.equal(
    contains(target.rings, { x: 60, y: 220 }),
    false,
    'road/land boundary closure was lost when caching the graph',
  );
});

test('an unrelated land polygon cannot turn a blind alley into a parcel boundary', () => {
  const snapshot = {
      extent: { width: 600, height: 500 },
      features: [
        road('outer-blind', box(50, 50, 400, 350)),
        road('blind-spur', [
          { x: 50, y: 200 },
          { x: 120, y: 200 },
        ]),
        { id: 'unrelated-land', role: 'land', geometry: 'polygon', rings: [box(350, 300, 30, 30)] },
      ],
    },
    target = parcelAt(
      parcelIndex(snapshot, { ignoreLowRoads: false, excludeLand: true, excludeBuildings: false, minWidth: 0 }, 'land'),
      { x: 160, y: 180 },
    );
  assert.ok(target);
  assert.equal(
    contains(target.rings, { x: 100, y: 200 }),
    false,
    'a physical blind alley must remain excluded even though it cannot divide the topological block',
  );
  for (const y of [180, 220])
    assert.ok(contains(target.rings, { x: 100, y }), 'unrelated land discarded a side of the block');
});

test('if post-match exclusion removes every block building, the same area still tries a single fitted building', async () => {
  const centred = generator.preparePack({
      styleFamily: 'china',
      templates: [template(box(0, 0, 100, 100), [box(35, 35, 30, 30)])],
    }),
    result = await executeFill(
      {
        snapshot: {
          extent: { width: 250, height: 250 },
          features: [{ id: 'occupied-middle', role: 'building', geometry: 'polygon', rings: [box(70, 70, 80, 80)] }],
        },
        revision: 'post-match-empty-fallback',
        mode: 'building',
        options: { buildingMode: 'draw' },
        rings: [box(50, 50, 120, 120)],
        point: { x: 60, y: 110 },
        seed: 'post-match-fallback',
      },
      { loadPack: async () => centred },
    );
  assert.ok(result.buildings.length);
  for (const ring of result.buildings) assert.equal(contains([ring], { x: 110, y: 110 }), false);
});
