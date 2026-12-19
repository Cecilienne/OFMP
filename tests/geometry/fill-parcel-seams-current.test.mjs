import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { regionalIndex } from '../../src/editor/fill/regional-index.js';
import { parcelAt, landParcelAt } from '../../src/editor/fill/parcels.js';
import { fillOptions } from '../../src/editor/fill/options.js';
import { executeFill } from '../../src/editor/fill/worker.js';
import { area, polygon, clip, contains, lineBuffer, offset } from '../../src/editor/fill/geometry.js';
import { localRegions } from '../../src/editor/fill/local-regions.js';
import { majorRoads } from '../../src/editor/fill/options.js';
import { selfIntersects } from '../../src/building/src/geometry.mjs';
import { buildingTarget } from '../../src/editor/fill/targets.js';

const snapshot = JSON.parse(
  await fs.readFile(new URL('../fixtures/fill/nov19-haiba-road-parcel.json', import.meta.url)),
);
const point = { x: 20550, y: 9800 };
const options = fillOptions({
  ignoreLowRoads: true,
  ignoreTunnels: true,
  excludeLand: false,
  excludeBuildings: false,
  buildingFit: 0.8,
  randomness: 0.25,
  minWidth: 8,
  simplify: 0.7,
});

// A valid contour can still contain a long almost-retraced seam. The former
// self-intersection-only tests accepted this 102 m inward spike, whose two
// banks differ by less than one millimetre after re-clipping a terminal mask.
function assertNoSeams(rings) {
  for (const closed of rings) {
    assert.equal(selfIntersects(closed), false);
    const ring = closed.slice(0, -1);
    for (let i = 0; i < ring.length; i++) {
      const a = ring[(i + ring.length - 1) % ring.length],
        b = ring[i],
        c = ring[(i + 1) % ring.length];
      const u = { x: a.x - b.x, y: a.y - b.y },
        v = { x: c.x - b.x, y: c.y - b.y };
      const small = Math.min(Math.hypot(u.x, u.y), Math.hypot(v.x, v.y));
      const seam = small > 40 && u.x * v.x + u.y * v.y > 0 && Math.abs(u.x * v.y - u.y * v.x) / small < 0.002;
      assert.equal(seam, false, 'long millimetre-scale seam at ' + JSON.stringify(b));
    }
  }
}

// A hairline notch can have an extra short edge at its tip. Checking only
// consecutive triples, or only notches longer than 40 m, misses those shapes.
function assertNoRetracedBanks(rings) {
  for (const ring of rings) {
    const edges = ring.slice(1).map((b, i) => ({ a: ring[i], b }));
    for (let i = 0; i < edges.length; i++)
      for (let j = i + 2; j < edges.length; j++) {
        const { a, b } = edges[i],
          { a: c, b: d } = edges[j];
        const dx = b.x - a.x,
          dy = b.y - a.y,
          ex = d.x - c.x,
          ey = d.y - c.y,
          l = Math.hypot(dx, dy),
          m = Math.hypot(ex, ey);
        if (Math.min(l, m) < 0.05 || dx * ex + dy * ey > -0.99 * l * m) continue;
        const width =
          Math.max(Math.abs(dx * (c.y - a.y) - dy * (c.x - a.x)), Math.abs(dx * (d.y - a.y) - dy * (d.x - a.x))) / l;
        const times = [c, d].map((q) => ((q.x - a.x) * dx + (q.y - a.y) * dy) / l);
        const overlap = Math.min(l, Math.max(...times)) - Math.max(0, Math.min(...times));
        assert.ok(
          width > 0.01 || overlap < 0.1,
          'retraced millimetre-scale banks: ' + JSON.stringify({ a, b, c, d, width, overlap }),
        );
      }
  }
}

function includedRoadMasks(index) {
  return (
    index.roadSegments.items
      .filter(
        (s) =>
          ['road', 'path'].includes(s.road.role) && (!index.options.ignoreLowRoads || majorRoads.has(s.road.category)),
      )
      // Clipper uses millimetre coordinates. Compare road interiors, excluding
      // its 2 mm rounding band, rather than accumulating quantisation slivers
      // along kilometres of common parcel/road boundary.
      .flatMap((s) =>
        offset(lineBuffer([s.a, s.b], s.road.widthM / 2, { startCap: s.startCap, endCap: s.endCap }), -0.002),
      )
  );
}

test('near-coincident accepted neck cuts remain complete cross-sections', async () => {
  const source = JSON.parse(
    await fs.readFile(new URL('../fixtures/fill/nov19-near-coincident-neck.json', import.meta.url)),
  );
  for (const mirror of [1, -1]) {
    const geometry = [source.map((r) => r.map(([x, y]) => [x * mirror, y]))];
    const regions = localRegions(geometry, { minArea: 9, minWidth: 8 });
    assert.ok(regions.length > 1);
    for (const rings of regions) {
      assertNoSeams(rings);
      assertNoRetracedBanks(rings);
    }
    assert.ok(area(clip.difference(regions.map(polygon), offset(geometry, 0.002))) < 0.001);
    assert.ok(area(geometry) - area(regions.map(polygon)) < 1, 'cross-section kerfs must not remove rooms');
  }
});

test('the whole reported land contour has no short retraced banks at the southern ramp junction', () => {
  const index = regionalIndex(snapshot, options, 'land', point);
  const target = landParcelAt(index, point);
  assertNoRetracedBanks(target.rings);
});

test('reported land never restores occupied ground roads, including tunnel portals and connected ramps', () => {
  const index = regionalIndex(snapshot, options, 'land', point);
  const target = landParcelAt(index, point);
  const overlap = area(clip.intersection(target.geometry, includedRoadMasks(index)));
  assert.ok(overlap < 0.05, 'land overlaps physical included roads by ' + overlap + ' square metres');
});

for (const ignoreTunnels of [false, true])
  for (const ignoreLowRoads of [false, true])
    test(`whole saved land remains valid with tunnel exclusion ${ignoreTunnels}, minor-road exclusion ${ignoreLowRoads}`, async () => {
      const settings = fillOptions({ ...options, ignoreTunnels, ignoreLowRoads, excludeBuildings: true });
      const index = regionalIndex(snapshot, settings, 'land', point),
        target = landParcelAt(index, point);
      assert.ok(target?.parts?.length);
      for (const rings of target.parts) {
        assertNoSeams(rings);
        assertNoRetracedBanks(rings);
      }
      assert.ok(area(clip.intersection(target.geometry, includedRoadMasks(index))) < 0.05);
      const preview = await executeFill({
        snapshot,
        revision: `whole-land-${ignoreTunnels}-${ignoreLowRoads}`,
        point,
        mode: 'land',
        options: settings,
        previewOnly: true,
      });
      assert.ok(preview?.rings?.length);
      assertNoSeams(preview.rings);
      assertNoRetracedBanks(preview.rings);
      assert.ok(area(clip.intersection([polygon(preview.rings)], includedRoadMasks(index))) < 0.05);
    });

test('reported Haiba road land identification does not leave a diagonal terminal-mask seam', () => {
  const index = regionalIndex(snapshot, options, 'land', point);
  const target = landParcelAt(index, point);
  assert.ok(target && target.area > 44000 && target.area < 47000, 'occupied road surfaces must remain excluded');
  assertNoSeams(target.rings);
  assertNoRetracedBanks(target.rings);
});

for (const [randomness, minWidth] of [
  [0, 0],
  [0, 8],
  [0.25, 20],
  [1, 8],
])
  test(`physical land remains seamless at randomness ${randomness}, minimum width ${minWidth}`, () => {
    const settings = fillOptions({ ...options, randomness, minWidth });
    const target = landParcelAt(regionalIndex(snapshot, settings, 'land', point), point);
    assert.ok(target?.parts?.length);
    assertNoSeams(target.rings);
    assertNoRetracedBanks(target.rings);
    const overlap = area(
      clip.intersection(target.geometry, includedRoadMasks(regionalIndex(snapshot, settings, 'land', point))),
    );
    assert.ok(overlap < 0.05, 'land crossed an included road: ' + overlap);
  });

test('mirrored reported diagonal road boundary is also seamless', () => {
  const mirrored = structuredClone(snapshot),
    width = snapshot.extent.width;
  for (const f of mirrored.features) for (const ring of f.rings) for (const q of ring) q.x = width - q.x;
  const q = { ...point, x: width - point.x };
  const target = landParcelAt(regionalIndex(mirrored, options, 'land', q), q);
  assert.ok(target?.parts?.length);
  assertNoSeams(target.rings);
  assertNoRetracedBanks(target.rings);
});

test('reported parcel land preview and commit preserve the same valid geometry', async () => {
  const revision = 'nov19-haiba-seam',
    message = { snapshot, revision, point, mode: 'land', options, previewOnly: true };
  const preview = await executeFill(message);
  assert.ok(preview?.rings?.length);
  assertNoSeams(preview.rings);
  assertNoRetracedBanks(preview.rings);
  assert.ok(
    area(
      clip.intersection([polygon(preview.rings)], includedRoadMasks(regionalIndex(snapshot, options, 'land', point))),
    ) < 0.05,
  );
  const committed = await executeFill({
    ...message,
    snapshot: undefined,
    previewOnly: false,
    selectionToken: preview.selectionToken,
  });
  assert.deepEqual(committed.rings, preview.rings);
});

test('road boundaries never fill buildings, water or existing land along the diagonal', () => {
  const saved = structuredClone(snapshot);
  const obstacles = [
    ['building', 20580, 9730],
    ['water', 20605, 9715],
    ['land', 20625, 9704],
  ].map(([role, x, y]) => ({
    id: 'restoration-obstacle-' + role,
    role,
    geometry: 'polygon',
    rings: [
      [
        { x: x - 4, y: y - 4 },
        { x: x + 4, y: y - 4 },
        { x: x + 4, y: y + 4 },
        { x: x - 4, y: y + 4 },
        { x: x - 4, y: y - 4 },
      ],
    ],
  }));
  saved.features.push(...obstacles);
  const settings = fillOptions({ ...options, excludeBuildings: true, excludeLand: true, buildingGap: 0 });
  const target = landParcelAt(regionalIndex(saved, settings, 'land', point), point);
  assert.ok(target?.parts?.length);
  assertNoSeams(target.rings);
  for (const obstacle of obstacles)
    assert.ok(area(clip.intersection(target.geometry, [polygon(obstacle.rings)])) < 0.001, obstacle.role);
  for (const rings of target.parts) for (const hole of rings.slice(1)) assert.ok(contains([rings[0]], hole[0]));
});

test('the same saved roads produce valid building target faces without using land terminal restoration', () => {
  const settings = fillOptions({ ...options, ignoreLowRoads: false, excludeBuildings: true, buildingMode: 'block' });
  // (20600,9600) is occupied by an existing house. Use its genuinely free
  // frontage pocket, not an assertion that a building footprint is available.
  for (const point of [
    { x: 20550, y: 9800 },
    { x: 20500, y: 9500 },
    { x: 20600, y: 9610 },
  ]) {
    const index = regionalIndex(snapshot, settings, 'building', point);
    const target = parcelAt(index, point);
    assert.ok(target?.parts?.length, JSON.stringify(point));
    for (const rings of target.parts) {
      assertNoSeams(rings);
      assertNoRetracedBanks(rings);
      assert.ok(contains(rings, point));
      for (const hole of rings.slice(1)) assert.ok(contains([rings[0]], hole[0]));
    }
    assert.ok(area(clip.xor(target.geometry, target.parts.map(polygon))) < 0.0001);
    const buildings = snapshot.features.filter((f) => f.role === 'building').map((f) => polygon(f.rings));
    assert.ok(
      area(clip.intersection(target.geometry, buildings)) < 0.01,
      'identified building site must not include existing houses',
    );
    assert.ok(
      area(clip.intersection(target.geometry, includedRoadMasks(index))) < 0.05,
      'building site crossed a road',
    );
  }
});

for (const mode of ['draw', 'land'])
  test(`explicit ${mode} building sites preserve complete road exclusion and valid contours`, () => {
    const settings = fillOptions({ ...options, ignoreLowRoads: false, excludeBuildings: true, buildingMode: mode });
    const index = regionalIndex(snapshot, settings, 'building', point);
    const outline = [
      { x: 20400, y: 9450 },
      { x: 20800, y: 9450 },
      { x: 20800, y: 10050 },
      { x: 20400, y: 10050 },
      { x: 20400, y: 9450 },
    ];
    const target = buildingTarget(index, [outline], point, true);
    assert.ok(target?.parts?.length);
    for (const rings of target.parts) {
      assertNoSeams(rings);
      assertNoRetracedBanks(rings);
      for (const hole of rings.slice(1)) assert.ok(contains([rings[0]], hole[0]));
    }
    assert.ok(area(clip.intersection(target.geometry, includedRoadMasks(index))) < 0.05);
    const buildings = snapshot.features.filter((f) => f.role === 'building').map((f) => polygon(f.rings));
    assert.ok(area(clip.intersection(target.geometry, offset(buildings, -0.002))) < 0.01);
  });
