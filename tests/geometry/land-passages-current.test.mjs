import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { createProject, addFeature } from '../../src/editor/model/model.js';
import { fillSnapshot } from '../../src/editor/fill/snapshot.js';
import { parcelIndex, landParcelAt, constrainedLandFaceAt } from '../../src/editor/fill/parcels.js';
import { localRegionAt } from '../../src/editor/fill/local-regions.js';
import { regionalIndex } from '../../src/editor/fill/regional-index.js';
import { openLandSite } from '../../src/editor/fill/open-land-site.js';
import { simplifyLandRings } from '../../src/editor/fill/land-simplification.js';
import { fillOptions } from '../../src/editor/fill/options.js';
import { polygon, contains, area, clip } from '../../src/editor/fill/geometry.js';
globalThis.crypto ??= webcrypto;
const ring = (a) => a.map(([x, y]) => ({ x, y }));
test('building fit has a moderate remembered default and controls wall detail without crossing constraints', () => {
  assert.equal(fillOptions().buildingFit, 0.5);
  assert.equal(fillOptions({ buildingFit: 2 }).buildingFit, 1);
  assert.equal(fillOptions({ buildingFit: -1 }).buildingFit, 0);
  const outline = ring([
      [0, 0],
      [100, 0],
      [100, 100],
      [0, 100],
      [0, 70],
      [15, 70],
      [15, 50],
      [0, 50],
      [0, 30],
      [10, 30],
      [10, 10],
      [0, 10],
    ]),
    available = [polygon([outline])],
    buildings = [
      polygon([
        ring([
          [-20, 10],
          [10, 10],
          [10, 30],
          [-20, 30],
        ]),
      ]),
      polygon([
        ring([
          [-20, 50],
          [15, 50],
          [15, 70],
          [-20, 70],
        ]),
      ]),
    ],
    strict = simplifyLandRings([outline], 0.7, available, {
      buildings,
      minWidth: 8,
      buildingFit: 1,
    }),
    simple = simplifyLandRings([outline], 0.7, available, {
      buildings,
      minWidth: 8,
      buildingFit: 0,
    });
  assert.ok(strict[0].length > simple[0].length, 'fit setting did not change geometric detail');
  assert.ok(area([polygon(strict)]) > area([polygon(simple)]), 'strict fitting should retain wall recesses');
  assert.ok(simple[0].length <= 5, 'loose fitting still follows every building step');
});
test('one-sided frontages and a short diagonal fragment cannot invent an enclosing rectangle', () => {
  const geometry = [
      polygon([
        ring([
          [0, 0],
          [1000, 0],
          [1000, 1000],
          [0, 1000],
        ]),
      ]),
    ],
    q = { x: 500, y: 500 },
    buildings = [430, 490, 550].map((x) =>
      polygon([
        ring([
          [x, 350],
          [x + 30, 350],
          [x + 30, 390],
          [x, 390],
        ]),
      ]),
    ),
    roads = [
      {
        category: 'primary',
        widthM: 10,
        points: ring([
          [200, 100],
          [200, 900],
        ]),
      },
      {
        category: 'street',
        widthM: 4,
        points: ring([
          [495, 520],
          [498, 523],
        ]),
      },
    ],
    result = openLandSite(clip.difference(geometry, buildings), q, {
      buildings,
      roads,
      extent: { width: 1000, height: 1000 },
    });
  assert.equal(result, null, 'unsupported sides were fabricated from pointer distance or a short road fragment');
});
const tail = (w) => [
  polygon([
    ring([
      [0, 0],
      [100, 0],
      [100, 100],
      [w, 100],
      [w, 180],
      [0, 180],
    ]),
  ]),
];
test('land removes a long building/road sliver even when the opposite road boundary has no reflex corner', () => {
  const result = localRegionAt(
    tail(5),
    { x: 50, y: 50 },
    { minWidth: 8, minArea: 40, landPassages: true, acceptCut: () => true },
  );
  assert.equal(result.length, 1);
  assert.ok(!contains(result[0], { x: 2, y: 160 }), 'one-sided narrow strip remained attached');
  assert.ok(area(result.map(polygon)) > 9900, 'a whole usable room was fragmented');
});
test('land keeps a broad side of a building as one usable region, rather than removing every long appendage', () => {
  const result = localRegionAt(
    tail(24),
    { x: 50, y: 50 },
    { minWidth: 8, minArea: 40, landPassages: true, acceptCut: () => true },
  );
  assert.ok(contains(result[0], { x: 12, y: 160 }));
});
test('a broad two-corner garden frontage is not mistaken for a thin terminal strip', () => {
  const geometry = [
    polygon([
      ring([
        [0, 0],
        [120, 0],
        [120, 100],
        [75, 100],
        [75, 190],
        [45, 190],
        [45, 100],
        [0, 100],
      ]),
    ]),
  ];
  const result = localRegionAt(
    geometry,
    { x: 60, y: 50 },
    { minWidth: 8, minArea: 40, landPassages: true, acceptCut: () => true },
  );
  assert.ok(contains(result[0], { x: 60, y: 160 }), 'a 30m usable frontage was cut off');
});
test('a wide connection between ordinary empty rooms remains continuous for land fill', () => {
  const geometry = [
    polygon([
      ring([
        [0, 0],
        [100, 0],
        [100, 35],
        [180, 35],
        [180, 0],
        [280, 0],
        [280, 100],
        [180, 100],
        [180, 65],
        [100, 65],
        [100, 100],
        [0, 100],
      ]),
    ]),
  ];
  const result = localRegionAt(
    geometry,
    { x: 50, y: 50 },
    { minWidth: 8, minArea: 40, landPassages: true, acceptCut: () => true },
  );
  assert.ok(contains(result[0], { x: 230, y: 50 }), '30m connection was fragmented into isolated pockets');
});
test('real parcel pipeline removes a narrow strip and lets an off-road strip click select the broad room', () => {
  const p = createProject();
  p.extent = { width: 100, height: 180 };
  addFeature(
    p,
    'building',
    ring([
      [5, 100],
      [100, 100],
      [100, 180],
      [5, 180],
    ]),
  );
  const options = {
    excludeLand: false,
    excludeBuildings: true,
    buildingGap: 0,
    buildingClearance: 0,
    setback: 0,
    randomness: 0,
    minWidth: 8,
  };
  const index = parcelIndex(fillSnapshot(p), options, 'land');
  const main = landParcelAt(index, { x: 50, y: 50 });
  assert.ok(main);
  assert.ok(!contains(main.rings, { x: 2, y: 160 }));
  const strip = landParcelAt(index, { x: 2, y: 160 });
  assert.ok(strip, 'an off-road click must still find available land');
  assert.ok(!contains(strip.rings, { x: 2, y: 160 }));
  assert.ok(contains(strip.rings, { x: 50, y: 50 }));
});
test('a room larger than the first search window expands locally instead of grouping the entire map', () => {
  const p = createProject();
  p.extent = { width: 30000, height: 20000 };
  for (const a of [
    [
      [1000, 1000],
      [2300, 1000],
    ],
    [
      [2300, 1000],
      [2300, 2100],
    ],
    [
      [2300, 2100],
      [1000, 2100],
    ],
    [
      [1000, 2100],
      [1000, 1000],
    ],
  ])
    addFeature(p, 'primary', ring(a), { style: { widthM: 10 } });
  for (let i = 0; i < 300; i++)
    addFeature(
      p,
      'building',
      ring([
        [10000 + (i % 30) * 40, 10000 + Math.floor(i / 30) * 40],
        [10020 + (i % 30) * 40, 10000 + Math.floor(i / 30) * 40],
        [10020 + (i % 30) * 40, 10020 + Math.floor(i / 30) * 40],
        [10000 + (i % 30) * 40, 10020 + Math.floor(i / 30) * 40],
      ]),
    );
  const index = regionalIndex(
    fillSnapshot(p),
    { ignoreLowRoads: true, excludeBuildings: false, excludeLand: false },
    'land',
    { x: 1600, y: 1500 },
  );
  assert.ok(!index.fullCoverage, 'a valid large local room triggered a whole-map recovery');
  assert.ok(index.snapshot.features.length < 20, 'irrelevant remote buildings entered the parcel calculation');
  assert.ok(landParcelAt(index, { x: 1600, y: 1500 }).area > 1000000);
});
test('land building exclusions use straight geometric corners rather than rounded buffering arcs', () => {
  const p = createProject();
  p.extent = { width: 300, height: 300 };
  addFeature(
    p,
    'building',
    ring([
      [100, 100],
      [200, 100],
      [200, 200],
      [100, 200],
    ]),
  );
  const index = parcelIndex(
    fillSnapshot(p),
    {
      excludeBuildings: true,
      excludeLand: false,
      buildingGap: 10,
      buildingClearance: 2,
    },
    'land',
  );
  assert.ok(index.groups[0][0].length <= 5, 'rectangular building exclusion generated rounded corner samples');
});
test('a setback-inset search frame cannot masquerade as a genuine land boundary', () => {
  const p = createProject();
  p.extent = { width: 3000, height: 3000 };
  addFeature(
    p,
    'building',
    ring([
      [1150, 1100],
      [1250, 1100],
      [1250, 1250],
      [1150, 1250],
    ]),
  );
  const index = parcelIndex(fillSnapshot(p), { excludeBuildings: true, excludeLand: false, setback: 1 }, 'land');
  index.coverage = { minX: 1000, minY: 1000, maxX: 1400, maxY: 1400 };
  assert.equal(
    constrainedLandFaceAt(index, { x: 1050, y: 1200 }),
    null,
    'one metre of retreat hid an artificial vertical search-window edge',
  );
});
test('one-sided sparse buildings never become a fixed-area or clearance-capped site', () => {
  const rectangle = (x, y, w, h) =>
    polygon([
      ring([
        [x, y],
        [x + w, y],
        [x + w, y + h],
        [x, y + h],
      ]),
    ]);
  const geometry = [rectangle(0, 0, 1000, 1000)],
    q = { x: 500, y: 500 },
    buildings = [rectangle(430, 350, 30, 40), rectangle(490, 350, 30, 40), rectangle(550, 350, 30, 40)],
    base = {
      buildings,
      roads: [],
      extent: { width: 1000, height: 1000 },
      minWidth: 8,
      setback: 1,
    };
  const a = openLandSite(geometry, q, {
    ...base,
    coverage: { minX: 0, minY: 0, maxX: 1000, maxY: 1000 },
  });
  const b = openLandSite(geometry, q, {
    ...base,
    coverage: { minX: 50, minY: 50, maxX: 950, maxY: 950 },
  });
  assert.equal(a, null, 'three buildings on one side invented a rectangular site');
  assert.equal(b, null, 'a different processing window invented a site');
  const farther = buildings.map((poly) => poly.map((r) => r.map(([x, y]) => [x, y - 50])));
  const bigger = openLandSite(geometry, q, { ...base, buildings: farther });
  assert.equal(bigger, null, 'moving the same one-sided buildings merely enlarged the fabricated cap');
  assert.equal(
    openLandSite(geometry, q, { ...base, buildings: buildings.slice(0, 1) }),
    null,
    'fallback activated without complex urban context',
  );
});
test('an off-road click in sparse open land uses the real canvas instead of a fabricated local rectangle', () => {
  const p = createProject();
  p.extent = { width: 6000, height: 6000 };
  for (const [x, y] of [
    [1000, 1000],
    [1080, 1000],
    [1160, 1000],
    [1000, 1100],
  ])
    addFeature(
      p,
      'building',
      ring([
        [x, y],
        [x + 30, y],
        [x + 30, y + 40],
        [x, y + 40],
      ]),
    );
  const stages = [],
    q = { x: 1015, y: 1020 },
    index = regionalIndex(
      fillSnapshot(p),
      {
        ignoreLowRoads: true,
        excludeBuildings: true,
        excludeLand: false,
        buildingGap: 0,
      },
      'land',
      q,
      { onStage: (s) => stages.push(s) },
    ),
    result = landParcelAt(index, q);
  assert.ok(result);
  assert.ok(index.fullCoverage, 'a sparse unbounded scene should use actual canvas bounds');
  assert.ok(result.area > 30000000, 'an artificial local patch replaced the actual open component');
  assert.ok(
    index.groups.reduce((sum, g) => sum + area(clip.intersection([polygon(result.rings)], [g])), 0) < 0.005,
    'recovery overlaps excluded buildings',
  );
});
test('a genuinely closed major-road block keeps the complete room and never uses open-site fallback', () => {
  const p = createProject();
  p.extent = { width: 4000, height: 4000 };
  for (const a of [
    [
      [100, 100],
      [1100, 100],
    ],
    [
      [1100, 100],
      [1100, 1100],
    ],
    [
      [1100, 1100],
      [100, 1100],
    ],
    [
      [100, 1100],
      [100, 100],
    ],
  ])
    addFeature(p, 'primary', ring(a), { style: { widthM: 10 } });
  for (let i = 0; i < 3; i++)
    addFeature(
      p,
      'building',
      ring([
        [200 + i * 50, 150],
        [220 + i * 50, 150],
        [220 + i * 50, 190],
        [200 + i * 50, 190],
      ]),
    );
  const index = regionalIndex(
    fillSnapshot(p),
    { ignoreLowRoads: true, excludeBuildings: true, excludeLand: false },
    'land',
    { x: 600, y: 600 },
  );
  const result = landParcelAt(index, { x: 600, y: 600 });
  assert.ok(result.area > 800000, 'whole closed block was replaced by a local patch');
  assert.ok(!result.face.contextualOpenRegion);
});
