import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { webcrypto } from 'node:crypto';
import { createProject, addFeature } from '../../src/editor/model/model.js';
import { fillSnapshot } from '../../src/editor/fill/snapshot.js';
import { executeFill } from '../../src/editor/fill/worker.js';
import { FILL_DEFAULTS, singleSizeRequest, fillOptions } from '../../src/editor/fill/options.js';
import { area, clip, polygon } from '../../src/editor/fill/geometry.js';
import { generateSingleBuilding } from '../../src/building/src/individual-buildings.mjs';
import { createSeededRandom } from '../../src/building/src/ofmp-generator.mjs';
import { parcelIndex, landParcelAt } from '../../src/editor/fill/parcels.js';

const ring = (coords) => coords.map(([x, y]) => ({ x, y }));
globalThis.crypto ??= webcrypto;
let serial = 0;
function closeTestBlock(project, coordinates) {
  addFeature(project, 'tertiary', ring(coordinates), {
    style: { widthM: 10 }, extensions: { smartRoad: { enabled: false } },
  });
}
for (const mode of ['land', 'building'])
  test('the canvas cannot close an open block: ' + mode, async () => {
    const project = createProject();
    project.extent = { width: 300, height: 260 };
    closeTestBlock(project, [[0, 100], [300, 100]]);
    const preview = (revision) => executeFill({
      snapshot: fillSnapshot(project), revision,
      point: { x: 0.2, y: 180 }, mode, previewOnly: true,
      options: { excludeBuildings: false, excludeLand: false, seed: 'unchanged-frontage' },
    });
    const result = await preview('open-canvas-edge-' + mode);
    if (mode === 'land') {
      assert.equal(result, null);
    } else {
      assert.equal(result?.kind, 'city-edge');
      project.extent = { width: 450, height: 420 };
      const wider = await preview('open-canvas-edge-wider');
      assert.deepEqual(wider?.rings, result.rings, 'moving the canvas edge changed the road-led building target');
    }
  });
for (const fixture of ['road-setback', 'small-block', 'building-margin', 'building-interior'])
  test('land always produces a parcel away from the physical road: ' + fixture, async () => {
    const p = createProject();
    p.extent = { width: 300, height: 260 };
    let point = { x: 150, y: 105.3 };
    addFeature(
      p,
      'tertiary',
      ring([
        [0, 100],
        [300, 100],
      ]),
      { style: { widthM: 10 }, extensions: { smartRoad: { enabled: false } } },
    );
    if (fixture === 'road-setback') closeTestBlock(p, [[55, 100], [55, 220], [245, 220], [245, 100]]);
    if (fixture === 'small-block') {
      for (const coords of [
        [
          [142, 156],
          [158, 156],
        ],
        [
          [158, 156],
          [158, 172],
        ],
        [
          [158, 172],
          [142, 172],
        ],
        [
          [142, 172],
          [142, 156],
        ],
      ])
        addFeature(p, 'tertiary', ring(coords), {
          style: { widthM: 1 },
          extensions: { smartRoad: { enabled: false } },
        });
      point = { x: 150, y: 164 };
    }
    if (fixture.startsWith('building')) {
      addFeature(
        p,
        'building',
        ring([
          [120, 140],
          [180, 140],
          [180, 200],
          [120, 200],
        ]),
      );
      point = { x: fixture === 'building-margin' ? 119.9 : 150, y: 170 };
    }
    const request = {
      snapshot: fillSnapshot(p),
      revision: 'land-current-' + serial++,
      point,
      mode: 'land',
      options: { excludeBuildings: true, excludeLand: true },
    };
    const preview = await executeFill({ ...request, previewOnly: true });
    assert.ok(preview?.rings?.length, 'valid off-road click returned no parcel');
    assert.ok(preview.area > 0);
    const committed = await executeFill({ ...request, snapshot: undefined, selectionToken: preview.selectionToken });
    assert.deepEqual(committed.rings, preview.rings, 'preview/commit differ');
  });
test('click on a physical road is rejected even if the hierarchy ignores it', async () => {
  const p = createProject();
  p.extent = { width: 300, height: 260 };
  addFeature(
    p,
    'street',
    ring([
      [0, 100],
      [300, 100],
    ]),
    { style: { widthM: 10 }, extensions: { smartRoad: { enabled: false } } },
  );
  assert.equal(
    await executeFill({
      snapshot: fillSnapshot(p),
      revision: 'on-road',
      point: { x: 150, y: 100 },
      mode: 'land',
      previewOnly: true,
      options: { ignoreLowRoads: true, excludeBuildings: false },
    }),
    null,
  );
});
test('a click in a setback margin selects the nearby parcel without discarding its available setback', async () => {
  const p = createProject();
  p.extent = { width: 300, height: 260 };
  addFeature(
    p,
    'tertiary',
    ring([
      [0, 100],
      [300, 100],
    ]),
    { style: { widthM: 10 }, extensions: { smartRoad: { enabled: false } } },
  );
  closeTestBlock(p, [[55, 100], [55, 220], [245, 220], [245, 100]]);
  const result = await executeFill({
    snapshot: fillSnapshot(p),
    revision: 'margin-preserves-retreat',
    point: { x: 150, y: 105.25 },
    mode: 'land',
    previewOnly: true,
    options: { excludeBuildings: false, excludeLand: false, setback: 1, randomness: 0 },
  });
  assert.ok(result);
  assert.ok(Math.min(...result.rings[0].map((p) => p.y)) >= 105.99, 'the default retreat was unnecessarily removed');
});
test('physical road edges recover the complete real room when a centreline face is unavailable', () => {
  const p = createProject();
  p.extent = { width: 1200, height: 900 };
  for (const points of [
    [
      [100, 100],
      [900, 100],
    ],
    [
      [900, 100],
      [900, 700],
    ],
    [
      [900, 700],
      [100, 700],
    ],
    [
      [100, 700],
      [100, 100],
    ],
  ])
    addFeature(p, 'tertiary', ring(points), { style: { widthM: 10 }, extensions: { smartRoad: { enabled: false } } });
  const index = parcelIndex(fillSnapshot(p), { excludeBuildings: false, excludeLand: false, setback: 1 }, 'land');
  index.faces = [];
  const result = landParcelAt(index, { x: 300, y: 300 });
  assert.ok(result?.area > 400000, 'the real room was rejected or replaced by an arbitrary small rectangle');
  for (const q of result.rings[0])
    assert.ok(q.x >= 105 - 1e-5 && q.x <= 895 + 1e-5 && q.y >= 105 - 1e-5 && q.y <= 695 + 1e-5);
});
test('default single footprint adjustment is 75 percent', () => assert.equal(FILL_DEFAULTS.singleSizeStep, 75));
test('old default 25 percent migrates to 75 while an explicitly remembered new value is retained', () => {
  assert.equal(fillOptions({ singleSizeStep: 25, generatorVersion: 2 }).singleSizeStep, 75);
  assert.equal(fillOptions({ singleSizeStep: 25, singleSizeStepVersion: 1 }).singleSizeStep, 25);
});
test('footprint changes have substantial variation while preserving the requested direction', () => {
  const changes = [];
  for (const direction of [-1, 1])
    for (const draw of [0.05, 0.25, 0.5, 0.75, 0.95]) {
      const request = singleSizeRequest(100, direction, 75, () => draw);
      assert.equal(request.previous, 100);
      assert.equal(request.direction, direction);
      assert.ok(direction > 0 ? request.target > 100 : request.target < 100);
      changes.push(request.target);
    }
  assert.equal(new Set(changes).size, 10);
  assert.ok(Math.max(...changes) - Math.min(...changes) > 100);
});
test('regenerating a single building avoids its previous real source footprint', async () => {
  const p = createProject();
  p.extent = { width: 300, height: 260 };
  const pack = JSON.parse(gunzipSync(await fs.readFile('src/building/runtime-data/japan/templates-v1.json.gz')));
  let previous = null;
  const sources = new Set(),
    footprints = new Set();
  for (let i = 0; i < 20; i++) {
    const result = await executeFill(
      {
        snapshot: fillSnapshot(p),
        revision: 'single-current',
        point: { x: 150, y: 140 },
        mode: 'building',
        seed: 'single-' + i,
        previousBuildingSource: previous,
        options: { buildingMode: 'single', style: 'japan' },
      },
      { loadPack: async () => pack },
    );
    const source = result.source[0],
      identity = JSON.stringify([source.template, source.building]);
    if (previous)
      assert.notEqual(
        identity,
        JSON.stringify([previous.template, previous.building]),
        'same template building used twice in succession',
      );
    previous = source;
    sources.add(identity);
    footprints.add(JSON.stringify(result.buildings[0]));
  }
  assert.ok(sources.size >= 10, 'source diversity collapsed: ' + sources.size);
  assert.ok(footprints.size >= 15);
  const request = {
    snapshot: fillSnapshot(p),
    revision: 'single-same-random',
    point: { x: 150, y: 140 },
    mode: 'building',
    seed: 'same-random-order',
    options: { buildingMode: 'single', style: 'japan' },
  };
  const first = await executeFill(request, { loadPack: async () => pack });
  const second = await executeFill(
    { ...request, previousBuildingSource: first.source[0] },
    { loadPack: async () => pack },
  );
  assert.notDeepEqual(second.source[0], first.source[0], 'a repeat random draw must still choose a different source');
});
test('different source records cannot disguise an identical final fitted building', () => {
  const box = (x, y, w, h) =>
      ring([
        [x, y],
        [x + w, y],
        [x + w, y + h],
        [x, y + h],
        [x, y],
      ]),
    footprint = box(0, 0, 20, 10),
    pack = {
      templates: [0, 1].map(() => ({
        ring_dm: box(-10, -10, 40, 30).map((q) => [q.x * 10, q.y * 10]),
        buildings: [{ tags: { building: 'house' }, ring_dm: footprint.map((q) => [q.x * 10, q.y * 10]) }],
      })),
    };
  const settings = {
    point: { x: 50, y: 50 },
    available: [polygon([box(30, 40, 40, 20)])],
    random: createSeededRandom('duplicate-shapes'),
  };
  const first = generateSingleBuilding(pack, settings),
    second = generateSingleBuilding(pack, {
      ...settings,
      random: createSeededRandom('duplicate-shapes'),
      excludeSources: [first.source],
      excludeFootprints: [first.ring],
    });
  assert.ok(second);
  assert.ok(
    area(clip.difference([polygon([first.ring])], [polygon([second.ring])])) +
      area(clip.difference([polygon([second.ring])], [polygon([first.ring])])) >
      0.01,
    'the screen footprint did not change',
  );
});
test('a preview token from another block cannot commit the previous block', async () => {
  const p = createProject();
  p.extent = { width: 300, height: 260 };
  addFeature(
    p,
    'tertiary',
    ring([
      [150, 0],
      [150, 260],
    ]),
    { style: { widthM: 10 }, extensions: { smartRoad: { enabled: false } } },
  );
  closeTestBlock(p, [[15, 15], [285, 15], [285, 245], [15, 245], [15, 15]]);
  const request = {
    snapshot: fillSnapshot(p),
    revision: 'token-location-current',
    point: { x: 60, y: 130 },
    mode: 'land',
    previewOnly: true,
    options: { excludeBuildings: false, excludeLand: false },
  };
  const preview = await executeFill(request),
    result = await executeFill({
      ...request,
      snapshot: undefined,
      previewOnly: false,
      point: { x: 240, y: 130 },
      selectionToken: preview.selectionToken,
    });
  assert.ok(
    result.rings[0].every((q) => q.x > 150),
    'the stale left-block preview was committed on the right',
  );
});
for (const category of ['rail', 'river'])
  test('physical recovery still fills beside a non-road boundary: ' + category, () => {
    const p = createProject();
    p.extent = { width: 300, height: 260 };
    addFeature(
      p,
      category,
      ring([
        [0, 100],
        [300, 100],
      ]),
    );
    closeTestBlock(p, [[15, 15], [285, 15], [285, 245], [15, 245], [15, 15]]);
    const index = parcelIndex(
      fillSnapshot(p),
      { excludeBuildings: false, excludeLand: false, setback: 1 },
      'land',
      () => {},
      null,
      { physicalOnly: true },
    );
    const result = landParcelAt(index, { x: 150, y: 100 });
    assert.ok(result?.rings?.length, 'a rail/water-line click was incorrectly rejected as if it were a road');
    assert.ok(result.area > 0);
  });
