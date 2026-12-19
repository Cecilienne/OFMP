import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { generateBuildingsAlongLine, createSeededRandom } from '../../src/building/src/index.mjs';
import { polygon, close, area, clip, contains } from '../../src/editor/fill/geometry.js';
import { simplifyLandRings } from '../../src/editor/fill/land-simplification.js';
import { fillOptions, switchBuildingMode } from '../../src/editor/fill/options.js';
import { openLandSite } from '../../src/editor/fill/open-land-site.js';
const box = (x, y, w, h) =>
  close([
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ]);
test('the default open green site approaches the upper building frontage without restoring the spur or tight loop', () => {
  const fixture = JSON.parse(
      fs.readFileSync(new URL('../fixtures/fill/reported-green-frontages.json', import.meta.url)),
    ),
    site = openLandSite(fixture.geometry, fixture.context.point, fixture.context),
    result = simplifyLandRings(site, 0.7, [polygon(site)], {
      ...fixture.context,
      followBuildingFrontages: true,
    });
  assert.ok(!contains(fixture.before, { x: 13875, y: 11990 }));
  assert.ok(contains(result, { x: 13875, y: 11990 }), 'the default top edge still stops at the old straight cap');
  assert.ok(!contains(result, { x: 13963, y: 12020 }), 'following buildings restored the upper-right spur');
  assert.ok(!contains(result, { x: 13957, y: 12093 }), 'following buildings restored the narrow loop');
  assert.ok(contains(result, fixture.context.point));
  assert.ok(area(clip.difference([polygon(result)], fixture.geometry)) < 0.005);
  assert.ok(
    result.reduce((s, r) => s + r.length, 0) < site.reduce((s, r) => s + r.length, 0) * 0.4,
    'whole-room fitting retained most wall samples',
  );
  const loose = openLandSite(fixture.geometry, fixture.context.point, {
    ...fixture.context,
    buildingFit: 0,
  });
  assert.deepEqual(loose, site, 'building-fit preference changed room identification instead of outline detail');
});
test('the reported real land-fill example loses its spur and tight building loop', () => {
  const fixture = JSON.parse(fs.readFileSync(new URL('../fixtures/fill/reported-green-infill.json', import.meta.url))),
    result = simplifyLandRings(fixture.rings, fixture.tolerance, fixture.available, fixture.context);
  assert.ok(!contains(result, { x: 13963, y: 12020 }), 'reported upper-right spur remains');
  assert.ok(!contains(result, { x: 13957, y: 12093 }), 'reported building-side loop remains');
  assert.ok(contains(result, fixture.context.point));
  assert.ok(area([polygon(result)]) >= area([polygon(fixture.before)]) * 0.88);
  assert.ok(area(clip.difference([polygon(result)], fixture.available)) < 0.005);
});
test('strict frontage fitting cannot turn a curved road end into a long inward miter', () => {
  const fixture = JSON.parse(
      fs.readFileSync(new URL('../fixtures/fill/reported-green-frontages.json', import.meta.url)),
    ),
    context = { ...fixture.context, point: { x: 13900, y: 11990 }, buildingFit: 1 },
    site = openLandSite(fixture.geometry, context.point, context),
    result = simplifyLandRings(site, 0.7, [polygon(site)], context);
  assert.ok(
    contains(result, { x: 13855, y: 12090 }),
    'a numerical supporting-line intersection cut a long dent into the main room',
  );
  assert.ok(
    !result[0].some((p) => Math.hypot(p.x - 13864.334, p.y - 12098.271) < 2),
    'the reported inward miter remains',
  );
  assert.ok(area(clip.difference([polygon(result)], fixture.geometry)) < 0.005);
});
test('a row keeps one footprint direction despite contradictory street orientations in source templates', () => {
  const pack = {
    templates: Array.from({ length: 16 }, (_, i) => ({
      ring_dm: box(0, 0, 100, 100).map((p) => [p.x * 10, p.y * 10]),
      internal_roads: [
        {
          points_dm:
            i % 2
              ? [
                  [200, 0],
                  [200, 1000],
                ]
              : [
                  [0, 200],
                  [1000, 200],
                ],
        },
      ],
      buildings: [
        {
          tags: { building: 'house' },
          ring_dm: box(40, 40, 7 + (i % 4), 18).map((p) => [p.x * 10, p.y * 10]),
        },
      ],
    })),
  };
  const seen = new Set();
  for (let seed = 0; seed < 8; seed++) {
    const made = generateBuildingsAlongLine(
      pack,
      [
        { x: 10, y: 50 },
        { x: 430, y: 50 },
      ],
      {
        available: [polygon([box(0, 0, 450, 100)])],
        averageArea: 150,
        houseGap: 5,
        random: createSeededRandom('unified-' + seed),
      },
    );
    assert.ok(made.buildings.length > 12);
    made.buildings.forEach((r, i) => {
      const width = Math.max(...r.map((p) => p.x)) - Math.min(...r.map((p) => p.x)),
        depth = Math.max(...r.map((p) => p.y)) - Math.min(...r.map((p) => p.y));
      assert.ok(depth > width * 1.4, 'one row mixed parallel and perpendicular main building axes');
      seen.add(made.source[i].template % 2);
    });
  }
  assert.equal(seen.size, 2, 'orientation consistency was obtained by excluding half the templates');
});
test('a row keeps the same facing side through a junction with competing nearest roads', () => {
  const pack = {
      templates: Array.from({ length: 8 }, () => ({
        ring_dm: box(0, 0, 100, 100).map((p) => [p.x * 10, p.y * 10]),
        buildings: [
          {
            tags: { building: 'house' },
            ring_dm: box(40, 40, 8, 16).map((p) => [p.x * 10, p.y * 10]),
          },
        ],
      })),
    },
    roads = [
      {
        points: [
          { x: 0, y: 0 },
          { x: 180, y: 0 },
        ],
        role: 'road',
        widthM: 6,
      },
      {
        points: [
          { x: 180, y: 130 },
          { x: 360, y: 130 },
        ],
        role: 'road',
        widthM: 6,
      },
    ],
    made = generateBuildingsAlongLine(
      pack,
      [
        { x: 10, y: 65 },
        { x: 350, y: 65 },
      ],
      {
        available: [polygon([box(0, -100, 360, 350)])],
        roads,
        averageArea: 128,
        random: createSeededRandom('same-facing-side'),
      },
    );
  assert.ok(made.buildings.length > 10);
  const facing = made.placements.map((p) => Math.sign(Math.sin(p.angle + p.frontAngle)));
  assert.equal(new Set(facing).size, 1, 'nearest-road changes flipped the row halfway along the guide');
});
test('long-side, short-side and original-template orientations remain distinct remembered choices', () => {
  const pack = {
    templates: [
      {
        ring_dm: box(0, 0, 100, 100).map((p) => [p.x * 10, p.y * 10]),
        internal_roads: [
          {
            points_dm: [
              [0, 200],
              [1000, 200],
            ],
          },
        ],
        buildings: [
          {
            tags: { building: 'house' },
            ring_dm: box(40, 40, 8, 18).map((p) => [p.x * 10, p.y * 10]),
          },
        ],
      },
    ],
  };
  for (const houseOrientation of ['long-perpendicular', 'short-perpendicular', 'source']) {
    const value = fillOptions({ buildingMode: 'line', houseOrientation }),
      restored = switchBuildingMode(switchBuildingMode(value, 'single'), 'line');
    assert.equal(restored.houseOrientation, houseOrientation);
    const made = generateBuildingsAlongLine(
      pack,
      [
        { x: 10, y: 50 },
        { x: 290, y: 50 },
      ],
      {
        available: [polygon([box(0, 0, 300, 100)])],
        averageArea: 144,
        houseOrientation,
        random: createSeededRandom('direction-choices'),
      },
    );
    assert.ok(made.buildings.length > 5);
    for (const r of made.buildings) {
      const w = Math.max(...r.map((p) => p.x)) - Math.min(...r.map((p) => p.x)),
        h = Math.max(...r.map((p) => p.y)) - Math.min(...r.map((p) => p.y));
      assert.ok(houseOrientation === 'short-perpendicular' ? w > h * 2 : h > w * 2);
    }
  }
  assert.equal(fillOptions({ houseOrientation: 'broken' }).houseOrientation, 'long-perpendicular');
});
test('a land site trims a two-corner building spur while retaining the main garden and its road frontage', () => {
  const rings = [
      close([
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 103, y: 16 },
        { x: 78, y: 7 },
        { x: 74, y: 70 },
        { x: 100, y: 70 },
        { x: 100, y: 100 },
        { x: 0, y: 100 },
      ]),
    ],
    available = [polygon(rings)],
    buildings = [polygon([box(80, 18, 30, 45)])];
  const result = simplifyLandRings(rings, 0.7, available, {
    point: { x: 30, y: 40 },
    buildings,
    buildingFit: 0.5,
    minWidth: 8,
    roads: [
      {
        points: [
          { x: 0, y: 110 },
          { x: 110, y: 110 },
        ],
        widthM: 20,
      },
    ],
  });
  assert.ok(!result[0].some((p) => p.x > 99 && p.y < 25), 'the narrow upper spur was kept');
  assert.ok(contains(result, { x: 30, y: 40 }));
  assert.ok(area([polygon(result)]) > area(available) * 0.85);
  assert.ok(area(clip.difference([polygon(result)], available)) < 0.005);
});
test('moderate land fitting provides a simple yard around a building hole instead of a tightly traced loop', () => {
  const outer = box(0, 0, 100, 100),
    hole = box(78, 35, 18, 25),
    rings = [outer, hole],
    available = [polygon(rings)],
    buildings = [polygon([box(80, 37, 14, 21)])];
  const result = simplifyLandRings(rings, 0.7, available, {
    point: { x: 30, y: 50 },
    buildings,
    buildingFit: 0.5,
    minWidth: 8,
    roads: [
      {
        points: [
          { x: 110, y: 0 },
          { x: 110, y: 100 },
        ],
        widthM: 20,
      },
    ],
  });
  assert.ok(!contains(result, { x: 98, y: 45 }), 'a 4m loop remained around the isolated building');
  assert.ok(contains(result, { x: 30, y: 50 }));
  assert.ok(area([polygon(result)]) > area(available) * 0.85);
  assert.ok(area(clip.difference([polygon(result)], available)) < 0.005);
  const strict = simplifyLandRings(rings, 0.7, available, {
    point: { x: 30, y: 50 },
    buildings,
    buildingFit: 1,
    minWidth: 8,
  });
  assert.ok(contains(strict, { x: 98, y: 45 }), 'strict wall fitting lost its original footprint clearance');
});
