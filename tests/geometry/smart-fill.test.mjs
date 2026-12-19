import test from 'node:test';
import assert from 'node:assert/strict';
import { parcelIndex, parcelAt } from '../../src/editor/fill/parcels.js';
import { fillOptions, defaultIgnoreLowRoads } from '../../src/editor/fill/options.js';
import {
  contains,
  polygonArea,
  removeNarrow,
  polygon,
  points,
  close,
  buildingGroups,
} from '../../src/editor/fill/geometry.js';
import { postMatchBuildings } from '../../src/editor/fill/post-match.js';
const road = (id, pts, category = 'tertiary', extra = {}) => ({
  id,
  role: 'road',
  geometry: 'line',
  category,
  rings: [pts.map(([x, y]) => ({ x, y }))],
  widthM: 10,
  kinds: pts.slice(1).map(() => 'ground'),
  ...extra,
});
const square = (x, y, w, h) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
];
const block = () => ({
  extent: { width: 400, height: 300 },
  features: [
    road('box', [
      [40, 40],
      [240, 40],
      [240, 240],
      [40, 240],
      [40, 40],
    ]),
  ],
});
test('land fill remains connected around a cul-de-sac without covering its surface', () => {
  const s = block();
  s.features.push(
    road(
      'dead',
      [
        [40, 140],
        [100, 140],
      ],
      'tertiary',
    ),
  );
  const p = parcelAt(parcelIndex(s, { randomness: 0, setback: 3, minWidth: 0, simplify: 0 }), { x: 120, y: 120 });
  assert.ok(p);
  assert.ok(Math.min(...p.rings[0].map((q) => q.x)) >= 48 - 1e-6);
  assert.equal(contains(p.rings, { x: 90, y: 140 }), false, 'dead-end carriageway must remain excluded');
  for (const y of [120, 160])
    assert.ok(contains(p.rings, { x: 90, y }), 'a cul-de-sac must not discard land on either side');
});
test('minor roads and tunnels split blocks only when requested', () => {
  const s = block();
  s.features.push(
    road(
      'minor',
      [
        [140, 40],
        [140, 240],
      ],
      'street',
    ),
  );
  const high = parcelAt(parcelIndex(s, { minWidth: 0 }), { x: 80, y: 100 }),
    all = parcelAt(parcelIndex(s, { ignoreLowRoads: false, minWidth: 0 }), { x: 80, y: 100 });
  assert.ok(high.area > all.area * 1.5);
  s.features.at(-1).kinds = ['tunnel'];
  assert.ok(parcelAt(parcelIndex(s, { ignoreLowRoads: false, minWidth: 0 }), { x: 80, y: 100 }).area > all.area * 1.5);
  const withTunnels = parcelAt(parcelIndex(s, { ignoreLowRoads: false, ignoreTunnels: false, minWidth: 0 }), {
    x: 80,
    y: 100,
  });
  assert.equal(withTunnels.area, all.area, 'a tunnel participates like a surface segment when the option is off');
});
test('building exclusions close small alleys rather than leaving land ribbons', () => {
  const s = block();
  s.features.push(
    ...[80, 94].map((x, i) => ({ id: 'b' + i, role: 'building', geometry: 'polygon', rings: [square(x, 80, 10, 60)] })),
  );
  const p = parcelAt(parcelIndex(s, { minWidth: 0, buildingGap: 10, buildingClearance: 0 }), { x: 180, y: 180 });
  assert.ok(p);
  assert.equal(contains(p.rings, { x: 92, y: 100 }), false);
});
test('existing land and isolated water holes remain excluded', () => {
  const s = block();
  s.features.push({ id: 'lake', role: 'water', geometry: 'polygon', rings: [square(100, 100, 30, 30)] });
  const p = parcelAt(parcelIndex(s, { minWidth: 0 }), { x: 70, y: 70 });
  assert.ok(p);
  assert.equal(contains(p.rings, { x: 110, y: 110 }), false);
  assert.equal(parcelAt(parcelIndex(s), { x: 110, y: 110 }), null);
});
test('narrow-neck removal happens before template matching', () => {
  const ring = [
    { x: 0, y: 0 },
    { x: 40, y: 0 },
    { x: 40, y: 18 },
    { x: 80, y: 18 },
    { x: 80, y: 0 },
    { x: 120, y: 0 },
    { x: 120, y: 40 },
    { x: 80, y: 40 },
    { x: 80, y: 22 },
    { x: 40, y: 22 },
    { x: 40, y: 40 },
    { x: 0, y: 40 },
  ];
  const result = points(removeNarrow([polygon([ring])], 8));
  assert.equal(result.length, 2);
  assert.ok(result.every((r) => polygonArea(r[0]) > 1000));
});
test('style default hierarchy choices follow generator documentation', () => {
  for (const style of ['china', 'global-office', 'global-industrial']) assert.equal(defaultIgnoreLowRoads(style), true);
  for (const style of ['japan', 'europe', 'north-america', 'global-commercial'])
    assert.equal(defaultIgnoreLowRoads(style), false);
  assert.equal(fillOptions().ignoreLowRoads, true);
});
test('post-match setbacks move a rigid building before shrinking and preserve already valid buildings', () => {
  const originals = [square(10, 4.5, 8, 8), square(40, 40, 10, 10)],
    target = [polygon([square(0, 0, 100, 100)])],
    result = postMatchBuildings(
      originals,
      target,
      [
        {
          points: [
            { x: 0, y: 0 },
            { x: 100, y: 0 },
          ],
          widthM: 8,
          role: 'road',
        },
      ],
      [],
      { roadClearance: 2.5 },
    );
  assert.equal(result.buildings.length, 2);
  assert.ok(Math.min(...result.buildings[0].map((q) => q.y)) >= 6.5 - 1e-6);
  assert.ok(Math.abs(polygonArea(close(result.buildings[0])) - 64) < 1e-6, 'translated building was needlessly shrunk');
  assert.deepEqual(result.buildings[1], originals[1]);
});
test('non-motor paths and blind alleys use distinct post-match clearance rules', () => {
  const target = [polygon([square(0, 0, 100, 100)])],
    ring = square(10, 3.75, 10, 10),
    road = {
      points: [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
      ],
      widthM: 4,
      role: 'path',
    };
  assert.deepEqual(postMatchBuildings([ring], target, [road]).buildings[0], ring);
  assert.deepEqual(
    postMatchBuildings([ring], target, [{ ...road, role: 'road', deadEnd: true }], [], {
      roadClearance: 1,
    }).buildings[0],
    ring,
  );
  assert.notDeepEqual(
    postMatchBuildings([ring], target, [{ ...road, role: 'road' }], [], { roadClearance: 2 }).buildings[0],
    ring,
  );
});
test('a zero-area or entirely narrow polygon cannot become a generation target', () => {
  assert.deepEqual(removeNarrow([polygon([square(0, 0, 50, 2)])], 8), []);
});

test('building clusters remain valid across dense rotated footprints and touching buffers', () => {
  for (let phase = 0; phase < 20; phase++) {
    const angle = 0.017 * (phase + 1),
      cs = Math.cos(angle),
      sn = Math.sin(angle),
      features = [];
    for (let y = 0; y < 10; y++)
      for (let x = 0; x < 12; x++)
        features.push({
          role: 'building',
          rings: [
            close(
              square(x * 13, y * 14, 9, 10).map((q) => ({
                x: 200 + q.x * cs - q.y * sn,
                y: 100 + q.x * sn + q.y * cs,
              })),
            ),
          ],
        });
    assert.ok(buildingGroups(features, 10, 2).length, 'all footprints disappeared');
  }
});

test('a self-closed road is not classified as a blind alley for building setbacks', () => {
  const index = parcelIndex(block(), {}, 'building');
  assert.equal(index.roads.find((r) => r.sourceId === 'box').deadEnd, false);
});

test('an island does not erase a smaller positive lake from fill exclusions', () => {
  const s = block();
  s.features.push(
    { id: 'sea', role: 'water', geometry: 'polygon', rings: [square(0, 0, 300, 300)] },
    { id: 'island', role: 'island', geometry: 'polygon', rings: [square(45, 45, 190, 190)] },
    { id: 'lake', role: 'water', geometry: 'polygon', rings: [square(100, 100, 20, 20)] },
  );
  const index = parcelIndex(s, { minWidth: 0 });
  assert.equal(parcelAt(index, { x: 110, y: 110 }), null);
  assert.ok(parcelAt(index, { x: 80, y: 80 }));
});

test('building-only edits reuse the road graph, while moved road geometry invalidates it', () => {
  const s = block(),
    cache = new Map(),
    a = parcelIndex(s, {}, 'building', undefined, cache);
  s.features.push({ id: 'house', role: 'building', geometry: 'polygon', rings: [square(80, 80, 20, 20)] });
  const b = parcelIndex(s, {}, 'building', undefined, cache);
  assert.equal(b.faces, a.faces);
  assert.notDeepEqual(b.groups, a.groups);
  s.features[0].rings[0][0].x += 10;
  assert.notEqual(parcelIndex(s, {}, 'building', undefined, cache).faces, a.faces);
});
