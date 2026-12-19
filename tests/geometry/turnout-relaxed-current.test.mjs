import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { measuredPath, pathHit, pathPose } from '../../src/editor/geometry/alignment/turnout.js';
import { turnoutPlan, selectedTurnoutPlan, turnoutTrims } from '../../src/editor/geometry/alignment/turnout-plan.js';
import { advance, distance, wrapAngle } from '../../src/editor/geometry/alignment/alignment.js';

const host = (id, points, order = 0) => ({
  id, order, path: measuredPath(points), feature: { id, nodes: points.map((_, i) => `${id}:${i}`) },
});
function checkConnection(value, rails, direction) {
  assert.ok(value, 'a local, tangent connection must be found');
  const first = value.pieces[0], last = value.pieces.at(-1);
  const end = advance({ x: last.x, y: last.y, angle: last.heading }, last.length, last.k0, last.k1);
  assert.ok(distance(first, value.contacts[0]) < 0.005);
  assert.ok(distance(end, value.contacts[1]) < 0.005);
  assert.ok(Math.abs(wrapAngle(first.heading - value.contacts[0].angle)) < 1e-6);
  assert.ok(Math.abs(wrapAngle(end.angle - value.contacts[1].angle)) < 1e-6);
  for (let i = 0; i < value.pieces.length - 1; i++) {
    const piece = value.pieces[i], next = value.pieces[i + 1];
    const p = advance({ x: piece.x, y: piece.y, angle: piece.heading }, piece.length, piece.k0, piece.k1);
    assert.ok(distance(p, next) < 0.005);
    assert.ok(Math.abs(wrapAngle(p.angle - next.heading)) < 1e-6);
  }
  assert.ok(value.length < distance(...value.contacts) * 1.15, 'no looping or needlessly long detours');
  for (const contact of value.contacts) {
    const rail = rails.find(r => r.id === contact.id);
    assert.ok(pathHit(rail.path, contact).d < 1e-6);
    assert.ok(Math.cos(contact.angle - pathPose(rail.path, contact.station).angle) * direction > .99,
      'solve the requested direction rather than substituting the opposite one');
  }
}

for (const direction of [-1, 1]) for (const radius of [350, 1100, 8200]) {
  test(`near-end parallel tracks keep the requested direction, r${radius}, d${direction}`, () => {
    const rails = [host('a', [{ x: 0, y: 0 }, { x: 500, y: 0 }]),
      host('b', [{ x: 0, y: 5 }, { x: 500, y: 5 }], 1)];
    const value = turnoutPlan(rails, { x: 10, y: 2.5 }, { radius, direction, snap: false, selected: ['a', 'b'] });
    checkConnection(value, rails, direction);
    const nominal = 2 * Math.sqrt(radius * 5 - 25 / 4);
    assert.ok(value.length > nominal * .8 && value.length < nominal * 1.2);
    assert.ok(value.pieces.every(p => Math.abs(Math.abs(p.k0) * radius - 1) < .25));
  });
}

const saved = JSON.parse(fs.readFileSync(new URL('../fixtures/platform-current-whole-bank.json', import.meta.url)));
const ids = ['7f931e07-1af0-4471-8eef-0c51154f0ecd', '3ac5c4a7-1eda-42de-9569-4ac71018aedf'];
for (const direction of [-1, 1]) test(`saved curved tracks admit a large-radius approximation, d${direction}`, () => {
  const rails = ids.map((id, order) => {
    const feature = saved.features.find(f => f.id === id);
    return { ...host(id, feature.nodes.map(n => saved.nodes[n]), order), feature };
  });
  const value = turnoutPlan(rails, { x: 14261.70591517547, y: 13829.431883609213 },
    { radius: 5000, direction, snap: false, selected: ids });
  checkConnection(value, rails, direction);
});

test('the saved seven-track corridor supports both directions throughout its curved bank', () => {
  const rails = saved.features.filter(f => f.category === 'rail' && f.geometry === 'line')
    .map((feature, order) => ({ ...host(feature.id, feature.nodes.map(id => saved.nodes[id]), order), feature }));
  let count = 0;
  for (let i = 0; i < rails.length; i++) for (let j = i + 1; j < rails.length; j++)
    for (const t of [.05, .2, .5, .8, .95]) {
      const at = pathPose(rails[i].path, rails[i].path.length * t), hit = pathHit(rails[j].path, at);
      if (hit.d < 2 || hit.d > 15 || Math.abs(Math.cos(at.angle - hit.angle)) < .9) continue;
      const q = { x: (at.x + hit.x) / 2, y: (at.y + hit.y) / 2 };
      for (const radius of [350, 1100, 5000]) for (const direction of [-1, 1]) {
        const value = turnoutPlan(rails, q, { radius, direction, snap: false, selected: [rails[i].id, rails[j].id] });
        assert.ok(value, JSON.stringify({ i, j, t, radius, direction }));
        assert.deepEqual(value.sources, [rails[i].id, rails[j].id]);
        count++;
      }
    }
  assert.equal(count, 396);
});

test('connected turnout rejects reverse-facing endpoint geometry instead of drawing a visible false connection', () => {
  // This is the small, reproducible form of the reported failure: the first
  // host is stored in reverse node order and a large-radius approximate
  // crossover exists only when its geometry is solved backwards. Merely
  // keeping it as a separate feature still draws the same false-looking kink.
  const rails = [
    host('a', [{ x: 173, y: 0 }, { x: 0, y: 0 }]),
    host('b', [{ x: 0, y: 16.3 }, { x: 819, y: 16.3 }], 1),
  ];
  const pointer = { x: 5.36, y: 8.15 },
    plan = selectedTurnoutPlan(
      rails,
      pointer,
      { direction: 1, radius: 2397, reach: 30, snap: false, selected: ['a', 'b'] },
      true,
    );
  assert.equal(plan, null,
    'connect mode must not preview or commit a reverse-facing endpoint route as an independent-looking path');
});
