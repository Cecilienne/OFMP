import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { webcrypto } from 'node:crypto';
import { executeFill } from '../../src/editor/fill/worker.js';
import { preparePack, ringCrossesRoad, ringsOverlap } from '../../src/building/src/ofmp-generator.mjs';
import { polygon, clip, area, contains, close } from '../../src/editor/fill/geometry.js';
import { buildingTarget } from '../../src/editor/fill/targets.js';
import { parcelIndex } from '../../src/editor/fill/parcels.js';
import { BUILDING_STYLES, defaultIgnoreLowRoads, fillOptions } from '../../src/editor/fill/options.js';
globalThis.crypto ??= webcrypto;
const box = (x, y, w, h) =>
  close([
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ]);
const snapshot = () => ({
  extent: { width: 600, height: 450 },
  features: [
    {
      id: 'roads',
      category: 'tertiary',
      role: 'road',
      geometry: 'line',
      widthM: 8,
      rings: [box(100, 100, 260, 220)],
      kinds: ['ground', 'ground', 'ground', 'ground'],
    },
  ],
});
for (const [style] of BUILDING_STYLES)
  test('actual building pack ' + style + ' supports block, land and drawn targets', async () => {
    const raw = JSON.parse(
        gunzipSync(
          await fs.readFile(new URL('../../src/building/runtime-data/' + style + '/templates-v1.json.gz', import.meta.url)),
        ),
      ),
      pack = preparePack(raw);
    const loadPack = async () => pack;
    for (const mode of ['block', 'land', 'draw']) {
      const source = snapshot();
      if (mode === 'land')
        source.features.push({ id: 'land', role: 'land', geometry: 'polygon', rings: [box(120, 120, 210, 160)] });
      const options = { style, buildingMode: mode, ignoreLowRoads: defaultIgnoreLowRoads(style), minWidth: 8 };
      const request = {
        snapshot: source,
        revision: style + mode,
        mode: 'building',
        options,
        point: { x: 200, y: 200 },
        seed: 'fill-regression-' + style,
      };
      if (mode === 'draw') request.rings = [box(400, 100, 140, 140)];
      const result = await executeFill(request, { loadPack });
      if (style === 'japan') {
        const warm = await executeFill({ ...request, snapshot: undefined }, { loadPack });
        assert.deepEqual(warm.buildings, result.buildings, 'a cached query changed seeded generation');
        assert.deepEqual(warm.source, result.source, 'a cached query changed source templates');
      }
      assert.ok(result.buildings.length > 0);
      for (const [i, ring] of result.buildings.entries()) {
        assert.ok(area(clip.difference([polygon([ring])], [polygon(result.rings)])) < 0.02, 'footprint escaped target');
        if (!result.source[i].clearanceRelaxed)
          assert.equal(
            ringCrossesRoad(
              [ring],
              [{ points: source.features[0].rings[0], widthM: 8 + 2 * fillOptions(options).roadClearance }],
            ),
            false,
            'road edge clearance was lost',
          );
      }
      for (let i = 0; i < result.buildings.length; i++)
        for (let j = 0; j < i; j++) assert.equal(ringsOverlap(result.buildings[i], result.buildings[j]), false);
    }
  });
test('drawn and land targets exclude water and existing building clusters before matching', () => {
  const s = snapshot();
  s.features.push(
    { id: 'water', role: 'water', geometry: 'polygon', rings: [box(180, 160, 25, 30)] },
    { id: 'house', role: 'building', geometry: 'polygon', rings: [box(240, 220, 15, 15)] },
  );
  const index = parcelIndex(s, {}, 'building'),
    target = buildingTarget(index, [box(130, 130, 180, 150)]);
  assert.ok(target);
  assert.equal(contains(target.rings, { x: 190, y: 170 }), false);
  assert.equal(contains(target.rings, { x: 245, y: 225 }), false);
});

test('occupied explicit generation areas retain both wide components after removing a narrow neck', async () => {
  const ring = close([
    { x: 100, y: 100 },
    { x: 180, y: 100 },
    { x: 180, y: 138 },
    { x: 240, y: 138 },
    { x: 240, y: 100 },
    { x: 320, y: 100 },
    { x: 320, y: 180 },
    { x: 240, y: 180 },
    { x: 240, y: 142 },
    { x: 180, y: 142 },
    { x: 180, y: 180 },
    { x: 100, y: 180 },
  ]);
  const source = snapshot();
  source.features.push({ id: 'existing-house', role: 'building', geometry: 'polygon', rings: [box(200, 139, 3, 2)] });
  const index = parcelIndex(source, { minWidth: 8 }, 'building'),
    target = buildingTarget(index, [ring], null, true);
  assert.equal(target.geometry.length, 2, 'one wide part of the user-drawn area was silently discarded');
  const pack = preparePack(
      JSON.parse(
        gunzipSync(await fs.readFile(new URL('../../src/building/runtime-data/japan/templates-v1.json.gz', import.meta.url))),
      ),
    ),
    result = await executeFill(
      {
        snapshot: source,
        revision: 'two-wide-parts',
        mode: 'building',
        options: { buildingMode: 'draw', style: 'japan' },
        rings: [ring],
        point: { x: 140, y: 140 },
        seed: 'two-wide-parts',
      },
      { loadPack: async () => pack },
    );
  assert.ok(
    result.buildings.some((r) => r.every((q) => q.x < 200)),
    'left component has no buildings',
  );
  assert.ok(
    result.buildings.some((r) => r.every((q) => q.x > 220)),
    'right component has no buildings',
  );
});

test('oversized blocks preview the same small city-edge target that is actually generated', async () => {
  const source = {
      extent: { width: 2000, height: 1400 },
      features: [
        {
          id: 'street',
          role: 'road',
          geometry: 'line',
          category: 'tertiary',
          widthM: 8,
          kinds: ['ground'],
          rings: [
            [
              { x: 100, y: 600 },
              { x: 1600, y: 600 },
            ],
          ],
        },
      ],
    },
    base = {
      snapshot: source,
      revision: 'city-edge',
      mode: 'building',
      options: { buildingMode: 'block', style: 'japan' },
      point: { x: 700, y: 640 },
    },
    preview = await executeFill({ ...base, previewOnly: true });
  assert.ok(preview?.edge);
  assert.ok(preview.area < 30000, 'preview incorrectly covers the entire oversized block');
  const pack = preparePack(
    JSON.parse(
      gunzipSync(await fs.readFile(new URL('../../src/building/runtime-data/japan/templates-v1.json.gz', import.meta.url))),
    ),
  );
  const result = await executeFill(
    { ...base, targetSeed: preview.targetSeed, seed: 'edge-buildings' },
    { loadPack: async () => pack },
  );
  assert.equal(result.edge, true);
  assert.ok(result.buildings.length > 0);
  assert.deepEqual(result.rings, preview.rings);
});

test('a cleared city-edge threshold keeps a small enclosed block out of city-edge mode', async () => {
  const ring = [{ x: 100, y: 100 }, { x: 270, y: 100 }, { x: 270, y: 270 },
    { x: 100, y: 270 }, { x: 100, y: 100 }];
  const snapshot = { extent: { width: 1000, height: 900 }, features: ring.slice(1).map((q, i) => ({
    id: 'road-' + i, role: 'road', geometry: 'line', category: 'primary', widthM: 8,
    kinds: ['ground'], rings: [[ring[i], q]],
  })) };
  for (const maxBlockArea of [90000, '', null, 0]) {
    const result = await executeFill({
      snapshot, revision: 'clear-edge-threshold', mode: 'building', previewOnly: true,
      options: { buildingMode: 'block', maxBlockArea }, point: { x: 180, y: 135 },
    });
    assert.equal(result?.kind, 'block', JSON.stringify({ maxBlockArea, kind: result?.kind }));
    assert.equal(result.edge, false);
  }
});
