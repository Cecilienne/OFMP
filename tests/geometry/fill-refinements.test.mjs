import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { createProject, addFeature } from '../../src/editor/model/model.js';
import { fillSnapshot } from '../../src/editor/fill/snapshot.js';
import { fillOptions } from '../../src/editor/fill/options.js';
import { parcelAt } from '../../src/editor/fill/parcels.js';
import { executeFill } from '../../src/editor/fill/worker.js';
import { contains, polygon, clip, area } from '../../src/editor/fill/geometry.js';
import { prepareSegments } from '../../src/building/src/prepared-ring.mjs';
const ring = (coords) => coords.map(([x, y]) => ({ x, y }));
globalThis.crypto ??= webcrypto;
function narrowIndex(excludeBuildings, groups = []) {
  const outline = ring([
    [10, 10],
    [90, 10],
    [90, 58],
    [130, 58],
    [130, 10],
    [210, 10],
    [210, 110],
    [130, 110],
    [130, 62],
    [90, 62],
    [90, 110],
    [10, 110],
    [10, 10],
  ]);
  return {
    faces: [{ ring: outline, widths: outline.map(() => 0), centerlineAreaM2: 18000 }],
    mode: 'land',
    snapshot: { extent: { width: 250, height: 150 } },
    options: fillOptions({
      excludeBuildings,
      setback: 0,
      randomness: 0,
      simplify: 0,
      minWidth: 12,
    }),
    groups,
    existing: [],
    wet: [],
    landAnchors: [],
    roads: [],
    roadSegments: prepareSegments([]),
    maxRoadRadius: 0,
    roadFootprints: new WeakMap(),
  };
}
for (const exclude of [false, true])
  test('road-only narrow connection is cut independently of buildings, excludeBuildings=' + exclude, () => {
    const result = parcelAt(narrowIndex(exclude), { x: 40, y: 50 });
    assert.ok(
      result && !contains(result.rings, { x: 180, y: 50 }),
      'a road/road neck must follow the same local width rule',
    );
  });
function fixture() {
  const p = createProject();
  p.extent = { width: 420, height: 320 };
  for (const [a, b] of [
    [
      [20, 20],
      [400, 20],
    ],
    [
      [400, 20],
      [400, 300],
    ],
    [
      [400, 300],
      [20, 300],
    ],
    [
      [20, 300],
      [20, 20],
    ],
  ])
    addFeature(p, 'tertiary', ring([a, b]), {
      style: { widthM: 8 },
      extensions: { smartRoad: { enabled: false } },
    });
  return p;
}
test('land under the pointer is ignored while other existing land remains excluded, preview and commit agree', async () => {
  const p = fixture();
  addFeature(
    p,
    'residential',
    ring([
      [40, 40],
      [170, 40],
      [170, 280],
      [40, 280],
    ]),
  );
  addFeature(
    p,
    'retail',
    ring([
      [240, 40],
      [380, 40],
      [380, 280],
      [240, 280],
    ]),
  );
  const request = {
    snapshot: fillSnapshot(p),
    revision: 'land-pointer',
    mode: 'land',
    point: { x: 90, y: 140 },
    options: {
      excludeLand: true,
      excludeBuildings: false,
      setback: 0,
      randomness: 0,
    },
  };
  const preview = await executeFill({ ...request, previewOnly: true });
  assert.ok(preview && contains(preview.rings, request.point), 'existing clicked land makes the entire fill disappear');
  assert.equal(contains(preview.rings, { x: 300, y: 140 }), false);
  const committed = await executeFill({
    ...request,
    snapshot: undefined,
    selectionToken: preview.selectionToken,
  });
  assert.deepEqual(committed.rings, preview.rings);
});
test('building block preview excludes other land but retains the pointed land', async () => {
  const p = fixture();
  addFeature(
    p,
    'residential',
    ring([
      [40, 40],
      [170, 40],
      [170, 280],
      [40, 280],
    ]),
  );
  addFeature(
    p,
    'retail',
    ring([
      [240, 40],
      [380, 40],
      [380, 280],
      [240, 280],
    ]),
  );
  const result = await executeFill({
    snapshot: fillSnapshot(p),
    revision: 'building-land-pointer',
    mode: 'building',
    point: { x: 90, y: 140 },
    previewOnly: true,
    options: {
      style: 'china',
      buildingMode: 'block',
      excludeLand: true,
      excludeBuildings: false,
    },
  });
  assert.ok(result && contains(result.rings, { x: 90, y: 140 }));
  assert.equal(contains(result.rings, { x: 300, y: 140 }), false, 'building preview ignores excludeLand');
});
test('fill snapshot shares joined-road terminal caps instead of restoring round ends', () => {
  const p = createProject();
  p.extent = { width: 500, height: 400 };
  addFeature(
    p,
    'primary',
    ring([
      [80, 200],
      [420, 200],
    ]),
    { style: { widthM: 10 }, extensions: { smartRoad: { enabled: false } } },
  );
  const branch = addFeature(
    p,
    'primary',
    ring([
      [200, 80],
      [200, 199],
    ]),
    { style: { widthM: 40 }, extensions: { smartRoad: { enabled: false } } },
  );
  const result = fillSnapshot(p).features.find((f) => f.id === branch.id);
  assert.equal(result.endCap, 'butt');
});
test('building road-edge clearance defaults to three metres', () => assert.equal(fillOptions().roadClearance, 3));

test('building generation respects excluded land in both the preview and committed source placement', async () => {
  const p = fixture();
  addFeature(
    p,
    'residential',
    ring([
      [40, 40],
      [170, 40],
      [170, 280],
      [40, 280],
    ]),
  );
  const other = ring([
    [240, 40],
    [380, 40],
    [380, 280],
    [240, 280],
  ]);
  addFeature(p, 'retail', other);
  const request = {
    snapshot: fillSnapshot(p),
    revision: 'building-land-commit',
    mode: 'building',
    point: { x: 90, y: 140 },
    options: {
      style: 'japan',
      buildingMode: 'block',
      excludeLand: true,
      excludeBuildings: false,
    },
    seed: 'land-exclusion-commit',
  };
  const preview = await executeFill({ ...request, previewOnly: true });
  const result = await executeFill({
    ...request,
    snapshot: undefined,
    selectionToken: preview.selectionToken,
  });
  assert.ok(result.buildings.length > 0);
  for (const building of result.buildings)
    assert.ok(
      area(clip.intersection([polygon([building])], [polygon([other])])) < 0.001,
      'a committed building crosses another excluded land surface',
    );
});

test('narrow necks are cut with and without a building on the same face', () => {
  const group = polygon([
    ring([
      [90, 20],
      [130, 20],
      [130, 58],
      [90, 58],
      [90, 20],
    ]),
  ]);
  const enabled = parcelAt(narrowIndex(true, [group]), { x: 40, y: 50 });
  assert.ok(
    enabled && !contains(enabled.rings, { x: 180, y: 50 }),
    'an excluded building must still separate narrow pockets',
  );
  const disabled = parcelAt(narrowIndex(false), { x: 40, y: 50 });
  assert.ok(!contains(disabled.rings, { x: 180, y: 50 }));
});
