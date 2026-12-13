import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { executeFill } from '../../src/editor/fill/worker.js';
import { contains, clip, area, polygon } from '../../src/editor/fill/geometry.js';

const saved = JSON.parse(
  await fs.readFile(new URL('../fixtures/fill/dec12-jinghua-west-road-parcel.json', import.meta.url)),
);

test('the saved residential fill removes the hairline strip outside the adjoining parking lot', async () => {
  const message = { ...saved, mode: 'land', revision: 'jinghua-west-parcel' };
  const preview = await executeFill({ ...message, previewOnly: true });
  assert.ok(preview);
  assert.ok(contains(preview.rings, saved.point));
  assert.ok(preview.area > 11200);
  for (const q of [
    { x: 10707.259, y: 15706 },
    { x: 10718.447, y: 15740 },
    { x: 10731.610, y: 15780 },
  ]) {
    assert.equal(contains(preview.rings, q), false, 'a near-zero-width strip survived at ' + JSON.stringify(q));
  }
  const parking = saved.snapshot.features.find((feature) => feature.role === 'land');
  assert.ok(area(clip.intersection([polygon(preview.rings)], [polygon(parking.rings)])) < 0.01);
  const commit = await executeFill({
    ...message,
    snapshot: undefined,
    selectionToken: preview.selectionToken,
  });
  assert.deepEqual(commit.rings, preview.rings);
});

const road = (id, widthM, coordinates) => ({
  id, role: 'road', category: 'secondary', geometry: 'line', widthM,
  rings: [coordinates.map(([x, y]) => ({ x, y }))],
  kinds: coordinates.slice(1).map(() => 'ground'),
});

for (const split of [false, true]) {
  test(`land follows the through road opposite a wider T-junction branch (split=${split})`, async () => {
    const boundary = road('boundary', 6, [[20, 100], [20, 180], [180, 180], [180, 100]]);
    const through = split
      ? [road('west', 6, [[20, 100], [100, 100]]), road('east', 6, [[100, 100], [180, 100]])]
      : [road('through', 6, [[20, 100], [100, 100], [180, 100]])];
    const branch = road('branch', 16, [[100, 40], [100, 100]]);
    const result = await executeFill({
      snapshot: { extent: { width: 200, height: 200 }, features: [boundary, ...through, branch] },
      mode: 'land', revision: 'wide-branch-' + split, point: { x: 90, y: 140 },
      options: { setback: 0, randomness: 0, simplify: 0 },
    });
    assert.ok(result);
    assert.ok(contains(result.rings, { x: 100, y: 104 }), 'the branch cap bulges through the through road');
    assert.equal(contains(result.rings, { x: 100, y: 102 }), false, 'the through road is still occupied');
  });
}
