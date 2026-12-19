import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { webcrypto } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { parcelIndex, parcelAt } from '../../src/editor/fill/parcels.js';
import { buildingTarget } from '../../src/editor/fill/targets.js';
import { executeFill } from '../../src/editor/fill/worker.js';
import { generationTarget } from '../../src/editor/fill/generation-target.js';
import { postMatchBuildings } from '../../src/editor/fill/post-match.js';
import { contains, polygon, close, area, clip, lineBuffer } from '../../src/editor/fill/geometry.js';
import { preparePack, extractEdgeTarget, createSeededRandom } from '../../src/building/src/ofmp-generator.mjs';
import { createProject } from '../../src/editor/model/model.js';
import { addGeneratedBuilding } from '../../src/editor/fill/result.js';
globalThis.crypto ??= webcrypto;

const box = (x, y, w, h) =>
  close([
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ]);
const road = (id, points, widthM = 20) => ({
  id,
  category: 'tertiary',
  role: 'road',
  geometry: 'line',
  widthM,
  rings: [points],
  kinds: points.slice(1).map(() => 'ground'),
});
const square = () => ({ extent: { width: 500, height: 500 }, features: [road('block', box(100, 100, 200, 200))] });
const rawPack = JSON.parse(
    gunzipSync(await fs.readFile(new URL('../../src/building/runtime-data/japan/templates-v1.json.gz', import.meta.url))),
  ),
  pack = preparePack(rawPack);

test('building block preview is bounded by physical road edges, not centre lines', () => {
  const target = parcelAt(parcelIndex(square(), { minWidth: 0, simplify: 0 }, 'building'), { x: 200, y: 200 });
  assert.ok(target);
  assert.ok(Math.min(...target.rings[0].map((p) => p.x)) >= 110 - 0.01, 'left border uses road centre');
  assert.ok(Math.max(...target.rings[0].map((p) => p.x)) <= 290 + 0.01);
});
test('drawn and land-based building ranges also exclude road footprints', () => {
  const index = parcelIndex(
      {
        extent: { width: 500, height: 500 },
        features: [
          road('through', [
            { x: 200, y: 50 },
            { x: 200, y: 400 },
          ]),
        ],
      },
      {},
      'building',
    ),
    target = buildingTarget(index, [box(100, 100, 200, 200)], { x: 140, y: 180 });
  assert.ok(target);
  assert.equal(contains(target.rings, { x: 200, y: 180 }), false, 'a physical road remains buildable');
  assert.ok(target.rings[0].every((p) => p.x <= 190 + 0.01));
});
test('hover preview never loads or searches source building templates', async () => {
  let calls = 0;
  const result = await executeFill(
    {
      snapshot: square(),
      revision: 'light-preview',
      mode: 'building',
      options: { buildingMode: 'block' },
      point: { x: 200, y: 200 },
      previewOnly: true,
    },
    {
      loadPack: async () => {
        calls++;
        return pack;
      },
    },
  );
  assert.ok(result);
  assert.equal(calls, 0, 'hover starts full template registration');
});
test('city-edge registration keeps its original road frontage and envelope consistent', () => {
  const point = { x: 700, y: 640 },
    options = { maxBlockArea: 10000, buildingMode: 'block' },
    index = parcelIndex(
      {
        extent: { width: 2000, height: 1400 },
        features: [
          road('street', [
            { x: 100, y: 600 },
            { x: 1000, y: 600 },
            { x: 1600, y: 680 },
          ]),
        ],
      },
      options,
      'building',
    ),
    target = parcelAt(index, point),
    seed = 'frontage-consistency',
    original = extractEdgeTarget(index.network, {
      point,
      length: index.options.edgeLength,
      depth: index.options.edgeDepth,
      random: createSeededRandom(seed),
      maxRoadDistance: 200,
    }),
    plan = generationTarget(index, target, point, pack, seed);
  assert.ok(plan?.frontage, 'city-edge silently switched to a closed-block generator');
  assert.deepEqual(plan.frontage.ring, original.ring, 'frontage envelope was independently clipped/regularized');
});
test('a city-edge generation never fabricates a road from an arbitrary range edge', () => {
  const index = parcelIndex(
      { extent: { width: 2000, height: 1400 }, features: [] },
      { maxBlockArea: 10000 },
      'building',
    ),
    target = buildingTarget(index, [box(200, 200, 1200, 600)], { x: 600, y: 230 }),
    plan = generationTarget(index, target, { x: 600, y: 230 }, pack, 'no-fictional-street');
  assert.ok(plan);
  assert.notEqual(plan.kind, 'city-edge', 'a virtual road was invented');
});
test('post-match city-edge correction preserves the relative layout of its source fragment', () => {
  const buildings = [box(10, 3.1, 8, 8), box(40, 40, 8, 8)],
    result = postMatchBuildings(
      buildings,
      [polygon([box(0, 0, 100, 100)])],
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
      { preserveLayout: true },
    );
  assert.equal(result.buildings.length, 2);
  const dx = result.buildings[0][0].x - buildings[0][0].x,
    dy = result.buildings[0][0].y - buildings[0][0].y;
  assert.ok(
    result.buildings.every((ring, i) =>
      ring.every((p, j) => Math.hypot(p.x - buildings[i][j].x - dx, p.y - buildings[i][j].y - dy) < 1e-7),
    ),
    'source buildings were moved or shrunk independently',
  );
});
test('generic source buildings cannot inherit a selected office generation layer', () => {
  const p = createProject(),
    f = addGeneratedBuilding(
      p,
      box(20, 20, 10, 10),
      { tags: { building: 'yes' } },
      { style: 'japan', seed: 'source-only' },
    );
  assert.equal(f.category, 'building');
});

for (const width of [4, 20, 42])
  test('full city-edge output preserves source geometry and clears a ' + width + ' m curved road', async () => {
    const street = road(
        'curve',
        [
          { x: 100, y: 600 },
          { x: 500, y: 600 },
          { x: 760, y: 650 },
          { x: 1000, y: 780 },
          { x: 1600, y: 820 },
        ],
        width,
      ),
      result = await executeFill(
        {
          snapshot: { extent: { width: 2000, height: 1400 }, features: [street] },
          revision: 'edge-width-' + width,
          mode: 'building',
          options: { maxBlockArea: 10000, edgeLength:160, edgeDepth:90, generatorVersion:2 },
          point: { x: 700, y: 680 },
          seed: 'edge-rigid-' + width,
          targetSeed: 'edge-rigid-' + width,
        },
        { loadPack: async () => pack },
      );
    assert.equal(result.kind, 'city-edge');
    assert.ok(result.buildings.length > 1);
    const originals = result.source.map((source) =>
      close(
        pack.templates[source.template].buildings[source.building].ring_dm.map(([x, y]) => ({ x: x / 10, y: y / 10 })),
      ),
    );
    assert.ok(
      result.source.every((source) => source.template === result.source[0].template),
      'fringe combined unrelated source blocks',
    );
    const a = originals[0][0],
      b = originals[0][1],
      c = result.buildings[0][0],
      d = result.buildings[0][1],
      denom = (b.x - a.x) ** 2 + (b.y - a.y) ** 2,
      real = ((d.x - c.x) * (b.x - a.x) + (d.y - c.y) * (b.y - a.y)) / denom,
      imag = ((d.y - c.y) * (b.x - a.x) - (d.x - c.x) * (b.y - a.y)) / denom;
    for (let i = 0; i < result.buildings.length; i++) {
      assert.equal(result.buildings[i].length, originals[i].length);
      for (let j = 0; j < originals[i].length; j++) {
        const p = originals[i][j],
          q = result.buildings[i][j],
          x = c.x + (p.x - a.x) * real - (p.y - a.y) * imag,
          y = c.y + (p.x - a.x) * imag + (p.y - a.y) * real;
        assert.ok(Math.hypot(x - q.x, y - q.y) < 1e-6, 'a building was independently moved, rescaled or distorted');
      }
      for (let j = 1; j < street.rings[0].length; j++)
        assert.ok(
          area(
            clip.intersection(
              [polygon([result.buildings[i]])],
              lineBuffer(street.rings[0].slice(j - 1, j + 1), width / 2),
            ),
          ) < 0.02,
          'building overlaps physical road',
        );
    }
  });
