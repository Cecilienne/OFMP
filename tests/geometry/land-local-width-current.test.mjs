import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ||= webcrypto;
import { createProject, addFeature } from '../../src/editor/model/model.js';
import { fillSnapshot } from '../../src/editor/fill/snapshot.js';
import { executeFill } from '../../src/editor/fill/worker.js';
import { contains, polygon, area, clip } from '../../src/editor/fill/geometry.js';
const box = (x, y, w, h) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
  { x, y },
];
const defaults = {
  ignoreLowRoads: false,
  excludeBuildings: true,
  excludeLand: true,
  buildingClearance: 0,
  buildingGap: 0,
  setback: 0,
  randomness: 0,
  minWidth: 8,
};
async function fill(p, point, options = {}) {
  return executeFill({
    snapshot: fillSnapshot(p),
    revision: crypto.randomUUID(),
    mode: 'land',
    point,
    options: { ...defaults, ...options },
    previewOnly: true,
  });
}
function road(p, points, width = 0.5) {
  return addFeature(p, 'tertiary', points, { style: { widthM: width }, extensions: { smartRoad: { enabled: false } } });
}
for (const excludeBuildings of [false, true])
  test(
    'empty-land narrow neck cuts locally, independent of a remote building; excludeBuildings=' + excludeBuildings,
    async () => {
      const p = createProject();
      p.extent = { width: 400, height: 200 };
      road(p, [
        { x: 10, y: 10 },
        { x: 130, y: 10 },
        { x: 130, y: 75 },
        { x: 230, y: 75 },
        { x: 230, y: 10 },
        { x: 390, y: 10 },
        { x: 390, y: 190 },
        { x: 230, y: 190 },
        { x: 230, y: 81 },
        { x: 130, y: 81 },
        { x: 130, y: 190 },
        { x: 10, y: 190 },
        { x: 10, y: 10 },
      ]);
      const before = await fill(p, { x: 60, y: 100 }, { excludeBuildings });
      assert.ok(before);
      assert.ok(!contains(before.rings, { x: 300, y: 100 }), 'empty geometry kept a 6m connector');
      addFeature(p, 'building', box(310, 30, 20, 20).slice(0, -1));
      const after = await fill(p, { x: 60, y: 100 }, { excludeBuildings });
      assert.ok(after);
      assert.ok(!contains(after.rings, { x: 300, y: 100 }));
      const roi = [polygon([box(100, 50, 170, 60)])];
      const difference = clip.xor(
        clip.intersection([polygon(before.rings)], roi),
        clip.intersection([polygon(after.rings)], roi),
      );
      assert.ok(area(difference) < 0.02, 'remote geometry changed the neck decision');
    },
  );
test('wide connections stay intact with the same road and remote-building combinations', async () => {
  const p = createProject();
  p.extent = { width: 400, height: 200 };
  road(p, [
    { x: 10, y: 10 },
    { x: 130, y: 10 },
    { x: 130, y: 70 },
    { x: 230, y: 70 },
    { x: 230, y: 10 },
    { x: 390, y: 10 },
    { x: 390, y: 190 },
    { x: 230, y: 190 },
    { x: 230, y: 100 },
    { x: 130, y: 100 },
    { x: 130, y: 190 },
    { x: 10, y: 190 },
    { x: 10, y: 10 },
  ]);
  for (const extra of [false, true]) {
    if (extra) addFeature(p, 'building', box(310, 30, 20, 20).slice(0, -1));
    const r = await fill(p, { x: 60, y: 100 });
    assert.ok(contains(r.rings, { x: 300, y: 100 }));
  }
});
for (const excludeBuildings of [false, true])
  test('an isolated road branch retains its occupied surface; excludeBuildings=' + excludeBuildings, async () => {
    const p = createProject();
    p.extent = { width: 400, height: 300 };
    road(p, box(10, 10, 380, 280), 10);
    road(
      p,
      [
        { x: 10, y: 150 },
        { x: 240, y: 150 },
      ],
      10,
    );
    const r = await fill(p, { x: 100, y: 220 }, { excludeBuildings });
    assert.ok(r);
    assert.equal(contains(r.rings, { x: 150, y: 150 }), false);
    assert.equal(contains(r.rings, { x: 241, y: 150 }), false);
    assert.ok(contains(r.rings, { x: 150, y: 130 }));
    assert.ok(contains(r.rings, { x: 150, y: 170 }));
    const onRoad = await fill(p, { x: 150, y: 150 }, { excludeBuildings });
    assert.equal(onRoad, null);
  });
test('both through and terminal portions of one saved road remain occupied', async () => {
  const p = createProject();
  p.extent = { width: 400, height: 300 };
  road(p, box(10, 10, 380, 280), 10);
  road(
    p,
    [
      { x: 200, y: 10 },
      { x: 200, y: 290 },
    ],
    10,
  );
  road(
    p,
    [
      { x: 10, y: 150 },
      { x: 200, y: 150 },
      { x: 270, y: 150 },
    ],
    10,
  );
  const r = await fill(p, { x: 250, y: 210 });
  assert.ok(r);
  assert.equal(contains(r.rings, { x: 240, y: 150 }), false);
  assert.ok(
    !contains(r.rings, { x: 100, y: 150 }),
    'through carriageway was misclassified by a feature-wide dead-end flag',
  );
});
test('existing land and a road cannot leave a narrow attached strip, including with no buildings', async () => {
  const p = createProject();
  p.extent = { width: 120, height: 200 };
  road(p, box(0, 0, 120, 200), 1);
  addFeature(p, 'park', box(5, 100, 115, 100).slice(0, -1));
  const r = await fill(p, { x: 60, y: 50 });
  assert.ok(r);
  assert.ok(!contains(r.rings, { x: 2, y: 160 }));
  const fromStrip = await fill(p, { x: 2, y: 160 });
  assert.ok(fromStrip);
  assert.ok(!contains(fromStrip.rings, { x: 2, y: 160 }));
  assert.ok(contains(fromStrip.rings, { x: 60, y: 50 }));
});
test('a narrow strip between existing land and a building is removed without swallowing the broad free area', async () => {
  const p = createProject();
  p.extent = { width: 220, height: 220 };
  road(p, box(0, 0, 220, 220), 1);
  addFeature(p, 'park', box(20, 60, 60, 100).slice(0, -1));
  addFeature(p, 'building', box(84, 60, 60, 100).slice(0, -1));
  const r = await fill(p, { x: 170, y: 110 });
  assert.ok(r);
  assert.ok(contains(r.rings, { x: 170, y: 110 }));
  assert.ok(area(clip.intersection([polygon(r.rings)], [polygon([box(80.1, 70, 3.8, 80)])])) < 0.03);
});

for (const ignoreLowRoads of [false, true])
  test(
    'coastal real geometry removes both building-side wings with simple contours; ignoreLowRoads=' + ignoreLowRoads,
    async () => {
      const snapshot = JSON.parse(
        await (
          await import('node:fs/promises')
        ).readFile(new URL('../fixtures/fill/coastal-local-width.json', import.meta.url), 'utf8'),
      );
      const result = await executeFill({
        snapshot,
        revision: 'coastal-' + ignoreLowRoads,
        mode: 'land',
        point: { x: 14670, y: 11640 },
        options: { ignoreLowRoads },
        previewOnly: true,
      });
      assert.ok(result && contains(result.rings, { x: 14670, y: 11640 }));
      assert.ok(result.rings[0].length <= 24);
      assert.equal(result.rings.length, 1);
      assert.ok(!contains(result.rings, { x: 14645, y: 11603 }));
      assert.ok(!contains(result.rings, { x: 14688, y: 11627 }));
      for (const feature of snapshot.features.filter((f) => f.role === 'building'))
        assert.ok(area(clip.intersection([polygon(result.rings)], [polygon(feature.rings)])) < 0.01);
      for (const ring of result.rings)
        assert.equal(
          new Set(ring.slice(0, -1).map((p) => p.x + ':' + p.y)).size,
          ring.length - 1,
          'self-touching vertex in emitted land contour',
        );
    },
  );
