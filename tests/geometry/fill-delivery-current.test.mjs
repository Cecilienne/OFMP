import test from 'node:test';
import assert from 'node:assert/strict';
import { executeFill } from '../../src/editor/fill/worker.js';
import { postMatchBuildings } from '../../src/editor/fill/post-match.js';
import { placementIdentity, generationIdentity } from '../../src/editor/fill/generation-identity.js';
import { polygon, area } from '../../src/editor/fill/geometry.js';
import { partitionAtCuts } from '../../src/editor/fill/clearance-boundaries.js';
const box = (x, y, w, h) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
  { x, y },
];
test('a section which does not partition the free room cannot leave a dangling slit', () => {
  const shape = [polygon([box(0, 0, 100, 100), box(40, 40, 20, 20)])],
    result = partitionAtCuts(shape, [{ a: { x: 0, y: 50 }, b: { x: 40, y: 50 }, width: 40 }]);
  assert.equal(result.cuts.length, 0);
  assert.deepEqual(result.geometry, shape);
  const split = partitionAtCuts(shape, [
    { a: { x: 0, y: 50 }, b: { x: 40, y: 50 }, width: 40 },
    { a: { x: 60, y: 50 }, b: { x: 100, y: 50 }, width: 40 },
  ]);
  assert.equal(split.cuts.length, 2);
  assert.equal(split.geometry.length, 2);
});
test('an exact small normal shift is attempted before relaxing a road margin', () => {
  const road = {
      points: [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
      ],
      role: 'road',
      widthM: 8,
    },
    source = box(20, 4.7, 20, 10),
    target = [polygon([box(0, 4, 100, 11.8)])];
  const result = postMatchBuildings([source], target, [road], [], {
    roadClearance: 1,
  });
  assert.equal(result.buildings.length, 1);
  assert.ok(!result.adjustments.some((a) => a.relaxedRoadClearance));
  assert.ok(Math.min(...result.buildings[0].map((p) => p.y)) >= 5);
  assert.ok(
    Math.abs(area([polygon([source])]) - area([polygon([result.buildings[0]])])) < 0.01,
    'a translation fit was needlessly shrunk',
  );
});
test('one fixed set of cuts and templates has the same identity despite different affine poses', () => {
  const part = { templateIndex: 4, targetRing: box(0, 0, 40, 50) },
    placed = { index: 4, angle: 0, scale: 1 };
  assert.equal(
    placementIdentity(placed),
    placementIdentity({
      ...placed,
      angle: 1,
      scale: 0.9,
      translation: { x: 5, y: 8 },
    }),
  );
  assert.equal(
    placementIdentity({ compositeParts: [part] }),
    placementIdentity({
      compositeParts: [{ ...part, targetRing: part.targetRing.slice().reverse() }],
    }),
  );
  assert.notEqual(
    placementIdentity({ compositeParts: [part] }),
    placementIdentity({
      compositeParts: [{ ...part, targetRing: box(0, 0, 41, 50) }],
    }),
  );
});
test('rotation can satisfy a narrow frontage without shrinking or relaxing the building', () => {
  const angle = (20 * Math.PI) / 180,
    c = { x: 40, y: 10 },
    raw = box(30, 6, 20, 8),
    source = raw.map((p) => ({
      x: c.x + (p.x - c.x) * Math.cos(angle) - (p.y - c.y) * Math.sin(angle),
      y: c.y + (p.x - c.x) * Math.sin(angle) + (p.y - c.y) * Math.cos(angle),
    }));
  const result = postMatchBuildings(
    [source],
    [polygon([box(0, 4, 100, 13)])],
    [
      {
        role: 'road',
        widthM: 8,
        points: [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
        ],
      },
    ],
    [],
    { roadClearance: 2 },
  );
  assert.equal(result.buildings.length, 1);
  assert.ok(!result.adjustments.some((a) => a.relaxedRoadClearance));
  assert.ok(
    result.adjustments.some((a) => Math.abs(a.angle) > 0 && a.factor === 1),
    'a viable rigid rotation was skipped in favour of shrinking',
  );
  assert.ok(result.buildings[0].every((p) => p.y >= 6 - 1e-4 && p.y <= 17 + 1e-4));
});
test('repeated single-building rerolls choose new template building identities, not merely new poses', async () => {
  const pack = {
    version: 1,
    unitsPerMeter: 10,
    styleFamily: 'japan',
    templates: Array.from({ length: 24 }, (_, i) => ({
      ring_dm: box(0, 0, 80, 80).map((p) => [p.x * 10, p.y * 10]),
      buildings: [
        {
          tags: { building: 'house' },
          ring_dm: box(20, 20, 8 + i * 0.3, 10 + i * 0.1).map((p) => [p.x * 10, p.y * 10]),
        },
      ],
    })),
  };
  const history = [],
    sourceHistory = [];
  for (let i = 0; i < 12; i++) {
    const result = await executeFill(
      {
        ...(i === 0 ? { snapshot: { extent: { width: 400, height: 400 }, features: [] } } : {}),
        revision: 'reroll-delivery',
        mode: 'building',
        point: { x: 200, y: 200 },
        options: { buildingMode: 'single', style: 'japan' },
        seed: 'reroll-' + i,
        avoidGenerationKeys: history,
      },
      { loadPack: async () => pack },
    );
    assert.ok(result.buildings.length);
    assert.ok(!history.includes(result.generationKey), 'reroll reused a source building');
    assert.equal(result.generationKey, generationIdentity(result, 'single'));
    history.push(result.generationKey);
    sourceHistory.push(result.source[0]);
  }
  assert.equal(new Set(history).size, 12);
});
