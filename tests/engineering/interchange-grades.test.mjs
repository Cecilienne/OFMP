import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { createProject, addFeature, validateProject, connectRoads } from '../../src/editor/model/model.js';
import { planInterchangeGrades, applyInterchangeGrades } from '../../src/editor/geometry/interchange-grades.js';
import { gradeAt, gradeLookup } from '../../src/editor/geometry/structure-grade.js';
import { setStructureSpan } from '../../src/editor/geometry/bridges.js';
import { settings } from '../../src/editor/state/settings.js';
import { matchesKey } from '../../src/editor/input/bindings.js';
import { deriveSmartProject } from '../../src/smart-roads/model/derived-project.js';
import { reflowSmartRoadMembers } from '../../src/smart-roads/model/member-reflow.js';
globalThis.crypto ??= webcrypto;

function fixture() {
  const p = createProject();
  const line = (type, ...points) =>
    addFeature(
      p,
      type,
      points.map(([x, y]) => ({ x, y })),
      { extensions: {} },
    );
  const at = (f, x, y = 0) => gradeAt(p, f, { x, y });
  const vertical = (x, type = 'primary') => line(type, [x, -300], [x, 300]);
  function assign(features, options = {}, editable) {
    const ids = features.map((f) => f.id);
    const before = JSON.stringify(p);
    const result = planInterchangeGrades(p, ids, options, editable);
    assert.equal(JSON.stringify(p), before, 'planning mutated the map');
    applyInterchangeGrades(p, result);
    validateProject(JSON.parse(JSON.stringify(p)));
    return result;
  }
  return { p, line, vertical, at, assign };
}
const bridge = (level) => ({ structure: 'bridge', level });
const ground = (level) => ({ structure: 'ground', level });

test('crossings with inserted nodes form a single bridge, endpoints stay connected; no drift on reapply', () => {
  const { p, line, vertical, at, assign } = fixture();
  const roads = [0, 250, 310, 440, 800].map((x) => vertical(x));
  const f = line('motorway_link', [0, 0], [800, 0]);
  connectRoads(p, f);
  const before = structuredClone({ roads, nodes: p.nodes });
  const result = assign([f]);
  assert.equal(result.shortfall, 0);
  assert.deepEqual(roads, before.roads);
  for (const [id, q] of Object.entries(before.nodes)) assert.deepEqual(p.nodes[id], q);
  assert.deepEqual(at(f, 0), ground(0));
  assert.deepEqual(at(f, 800), ground(0));
  for (const x of [250, 310, 440]) assert.deepEqual(at(f, x), bridge(1));
  assert.equal(f.spans.length, 1);
  assert.deepEqual([p.nodes[f.spans[0].from].x, p.nodes[f.spans[0].to].x], [150, 540]);
  assert.equal(assign([f]).plans.length, 0);
  assert.ok(matchesKey({ key: '/', code: 'Slash' }, settings(p).shortcuts.engineeringGrades));
});

test('grade presets actually change approaches; infeasible short runs keep their crossings', () => {
  const { p, line, vertical, at, assign } = fixture();
  const f = line('trunk_link', [0, 0], [1000, 0]);
  for (const x of [0, 500, 1000]) vertical(x);
  assign([f], { slope: 4, clearance: 6 });
  assert.equal(p.nodes[f.spans[0].from].x, 350);
  assert.equal(
    assign([f], { slope: 6, clearance: 4.5 }).plans.length,
    0,
    'a new preset must not move an existing bridge',
  );
  f.spans = [];
  assign([f], { slope: 6, clearance: 4.5 });
  assert.equal(p.nodes[f.spans[0].from].x, 425);
  f.spans = [];
  vertical(3);
  assert.ok(assign([f]).shortfall > 0.9);
  assert.deepEqual(at(f, 0), ground(0));
  assert.deepEqual(at(f, 3), bridge(1));
  assert.equal(p.nodes[f.spans[0].from].x, 1.5);
});

test('pin to a reversed local tunnel and bridge, cross existing decks without altering them', () => {
  const { p, line, vertical, at, assign } = fixture();
  const f = line('secondary_link', [0, 0], [900, 0]);
  const left = vertical(0),
    right = vertical(900),
    under = vertical(300),
    above = vertical(600);
  setStructureSpan(p, left, { x: 0, y: -30 }, { x: 0, y: 90 }, 'tunnel');
  left.spans[0].level = -2;
  [left.spans[0].from, left.spans[0].to] = [left.spans[0].to, left.spans[0].from];
  Object.assign(right, bridge(3));
  Object.assign(above, bridge(1));
  const fixed = structuredClone([left, right, under, above]);
  assign([f]);
  assert.deepEqual([left, right, under, above], fixed);
  assert.deepEqual(at(f, 0), { structure: 'tunnel', level: -2 });
  assert.deepEqual(at(f, 900), bridge(3));
  assert.equal(at(f, 300).structure, 'bridge');
  assert.notDeepEqual(at(f, 600), bridge(1));
  assert.equal(f.spans.filter((s) => s.kind === 'tunnel').length, 1);
});

test('two crossing mains, ramp joining one of them, unrelated selection and locked roads', () => {
  const { p, line, vertical, at, assign } = fixture();
  const a = line('motorway', [-500, 0], [500, 0]),
    b = vertical(0, 'trunk');
  const f = line('motorway_link', [-100, 0], [-10, 100], [0, 160]);
  const other = line('street', [800, 0], [1000, 0]);
  const area = line('park', [10, 10], [10, 50], [90, 40]);
  const point = line('traffic_signals', [10, 10]);
  const fixed = structuredClone([other, area, point]);
  const result = assign([a, b, f, other, area, point]);
  assert.equal(result.targets, 3);
  assert.deepEqual([other, area, point], fixed);
  assert.notEqual(at(a, 0).structure, at(b, 0).structure);
  assert.deepEqual(at(f, -100), at(a, -100));
  assert.deepEqual(at(f, 0, 160), at(b, 0, 160));
  assert.ok(p.features.every((road) => road.structure !== 'tunnel'));
  const frozen = structuredClone([a, b]);
  assign([a, b, f], {}, (road) => road !== b);
  assert.deepEqual([a, b], frozen);
});

test('rise too short on one branch: put the other ramp on the upper deck', () => {
  const { line, vertical, at, assign } = fixture();
  const short = line('motorway_link', [0, 0], [40, 0]),
    long = vertical(20, 'trunk_link');
  vertical(0);
  vertical(40);
  for (const y of [-300, 300]) line('primary', [-30, y], [80, y]);
  assert.equal(assign([short, long]).shortfall, 0);
  assert.deepEqual(at(short, 20), ground(0));
  assert.deepEqual(at(long, 20), bridge(1));
});

test('many crossings on the same two paths and a self crossing use separate stations', () => {
  const { line, at, assign } = fixture();
  const f = line('primary_link', [0, 0], [1000, 0]);
  const other = line('street', [150, -40], [250, 40], [350, -40], [450, 40], [550, -40]);
  const loop = line('trunk_link', [0, 400], [400, 800], [400, 400], [0, 800]);
  const fixed = structuredClone(other);
  assign([f, loop]);
  assert.deepEqual(other, fixed);
  for (const x of [200, 300, 400, 500]) assert.deepEqual(at(f, x), bridge(1));
  assert.equal(f.spans.length, 1);
  const grade = gradeLookup(loop);
  assert.notEqual(grade(1).structure, grade(loop.nodes.length - 2).structure);
});

test('three ramps at the same point use exactly three decks without a tunnel', () => {
  const { line, vertical, at, assign } = fixture();
  const ramps = [
    line('primary_link', [-450, 0], [450, 0]),
    vertical(0, 'trunk_link'),
    line('motorway_link', [-450, -450], [450, 450]),
  ];
  assign(ramps);
  assert.deepEqual(ramps.map((f) => at(f, 0).level).sort(), [0, 1, 2]);
  assert.ok(ramps.every((f) => at(f, 0).structure !== 'tunnel'));
});

test('collinear continuation and a transverse bridge at the same endpoint are distinct', () => {
  const { line, vertical, at, assign } = fixture();
  const ramp = line('primary_link', [0, 0], [400, 0]);
  Object.assign(vertical(400), bridge(1));
  line('street', [400, 0], [740, 0]);
  assign([ramp]);
  assert.deepEqual(at(ramp, 400), ground(0));
});

test('dense grid: all selected ramps cross hidden and unrelated roads; no extra deck needed', () => {
  const { p, line, vertical, at, assign } = fixture();
  const horizontal = Array.from({ length: 12 }, (_, i) => line('motorway_link', [-700, i * 20], [700, i * 20]));
  const others = Array.from({ length: 20 }, (_, i) => vertical(i * 10 - 100, i % 2 ? 'trunk_link' : 'service'));
  const selected = [...horizontal, ...others.filter((_, i) => i % 2)];
  const untouched = structuredClone(others.filter((_, i) => !(i % 2)));
  const result = assign(selected);
  assert.equal(result.shortfall, 0);
  assert.deepEqual(
    others.filter((_, i) => !(i % 2)),
    untouched,
  );
  for (const [i, f] of horizontal.entries())
    for (const [j, g] of others.entries()) {
      const x = j * 10 - 100,
        y = i * 20;
      assert.notEqual(at(f, x, y).structure, at(g, x, y).structure);
      assert.deepEqual([at(f, x, y).level, at(g, x, y).level].sort(), [0, 1]);
    }
  assert.ok(p.features.every((f) => (f.spans?.length || 0) <= 1));
});

test('smart roads: index transient physical paths, only persist selected members and keep their bindings', () => {
  const { p, line, vertical, at, assign } = fixture();
  const parent = line('motorway_link', [0, 0], [600, 0]);
  parent.extensions.smartRoad = {
    enabled: true,
    version: 2,
    mode: 'divided',
    forwardWidth: 8,
    backwardWidth: 8,
    medianWidth: 3,
  };
  const other = vertical(300);
  const fixed = structuredClone(other);
  assign([parent]);
  assert.deepEqual(other, fixed);
  const members = p.features.filter((f) => f.extensions.smartPart?.parent === parent.id);
  assert.equal(members.length, 2);
  assert.equal(parent.spans?.length || 0, 0);
  assert.equal(assign([parent]).plans.length, 0);
  p.nodes[parent.nodes[1]].y += 15;
  reflowSmartRoadMembers(p, parent);
  for (const member of members) {
    assert.equal(member.extensions.smartPart.inherits.structure, false);
    assert.equal(member.spans.length, 1);
    assert.ok(member.nodes.includes(member.spans[0].from) && member.nodes.includes(member.spans[0].to));
    assert.equal(at(member, 300).structure, 'bridge');
  }
  assert.equal(
    deriveSmartProject(p).features.filter((f) => f.extensions.smartPart?.parent === parent.id).length,
    2,
  );
});

test('single main selected with ramps remains an immutable obstacle, including local level changes', () => {
  const { p, line, vertical, assign, at } = fixture();
  const single = vertical(250, 'motorway');
  const ramp = line('motorway_link', [0, 0], [500, 0]);
  const a = vertical(0, 'motorway'),
    b = vertical(500, 'motorway');
  const previous = structuredClone([single, a, b]);
  assign([single, ramp]);
  assert.deepEqual([single, a, b], previous);
  assert.deepEqual(at(ramp, 0), ground(1));
  assert.deepEqual(at(ramp, 500), ground(1));
  assert.deepEqual(at(ramp, 250), bridge(2));
  assert.equal(p.features.length, 4);
});
test('virtual carriageways of an unselected smart road both remain obstacles, without materialization', () => {
  const { p, line, vertical, assign, at } = fixture();
  const road = vertical(300);
  road.extensions.smartRoad = {
    enabled: true,
    version: 2,
    mode: 'divided',
    forwardWidth: 8,
    backwardWidth: 8,
    medianWidth: 3,
  };
  const original = structuredClone(road);
  const ramp = line('primary_link', [0, 0], [600, 0]);
  assign([ramp]);
  assert.equal(p.features.length, 2);
  assert.deepEqual(road, original);
  assert.deepEqual(at(ramp, 294.5), bridge(1));
  assert.deepEqual(at(ramp, 305.5), bridge(1));
  assert.equal(ramp.spans.length, 1);
});
test('a reprojected endpoint less than a millimetre past a road is a join, not a tiny overpass', () => {
  const { line, vertical, assign, at } = fixture();
  const ramp = line('motorway_link', [0, 0], [400, 0], [400.0002, 0]);
  const host = vertical(400);
  Object.assign(host, bridge(2));
  vertical(220);
  assign([ramp]);
  assert.deepEqual(at(ramp, 400), bridge(2));
  assert.deepEqual(at(ramp, 400.0002), bridge(2));
});
test('an end shared by overlapping through roads uses the aligned deck and flags the ambiguity', () => {
  const { line, vertical, assign, at } = fixture();
  const ramp = line('trunk_link', [0, 0], [200, 0]);
  const straight = line('primary', [200, 0], [500, 0]);
  Object.assign(straight, bridge(1));
  const across = vertical(200);
  const result = assign([ramp]);
  assert.ok(result.ambiguous);
  assert.deepEqual(at(ramp, 200), at(straight, 200));
  assert.notDeepEqual(at(ramp, 200), at(across, 200));
});
test('free endpoints permit a whole bridge, and reapplying after save/reopen is a no-op', () => {
  const { p, line, vertical, assign } = fixture();
  const ramp = line('trunk_link', [0, 0], [80, 0]);
  vertical(40);
  assign([ramp]);
  assert.equal(ramp.structure, 'bridge');
  assert.equal(ramp.nodes.length, 2);
  assert.equal(ramp.spans.length, 1);
  const saved = JSON.parse(JSON.stringify(p));
  validateProject(saved);
  assert.equal(planInterchangeGrades(saved, [ramp.id]).plans.length, 0);
});

test('skewed interchange: individually check merge grades and every crossing against the saved spans', () => {
  for (const angle of [0.31, 0.89, 1.48, 2.21]) {
    const { p, line, at, assign } = fixture();
    const transform = (x, y) => [
      1700000 + x * Math.cos(angle) - y * Math.sin(angle),
      3300000 + x * Math.sin(angle) + y * Math.cos(angle),
    ];
    const ramps = [];
    for (let i = 0; i < 5; i++) {
      const y = i * 17;
      ramps.push(line('trunk_link', transform(0, y), transform(400, y + 60), transform(900, y + 30)));
    }
    const left = line('motorway', transform(0, -90), transform(0, 280));
    const right = line('primary', transform(900, -90), transform(900, 280));
    const streets = [];
    for (let i = 0; i < 18; i++) {
      const x = 145 + i * 30;
      streets.push(line('service', transform(x - 25, -100), transform(x + 75, 300)));
    }
    const before = structuredClone([left, right, ...streets]);
    assign([...ramps, left]);
    for (const [i, f] of ramps.entries()) {
      assert.deepEqual(at(f, ...transform(0, i * 17)), ground(1));
      assert.deepEqual(at(f, ...transform(900, i * 17 + 30)), ground(0));
      for (let j = 0; j < streets.length; j++) {
        // Access roads have x = 145 + 30j + y/4. Intersect with each
        // straight leg independently of the planner's spatial index.
        const k = 145 + j * 30;
        const slope = k + (i * 17 + 60) / 4 < 400 ? 0.15 : -0.06;
        const y = (i * 17 + 60 + slope * (k - 400)) / (1 - slope / 4);
        const q = transform(k + y / 4, y);
        assert.equal(at(f, ...q).structure, 'bridge');
        assert.notEqual(at(f, ...q).level, at(streets[j], ...q).level);
      }
      assert.equal(f.spans.filter((s) => s.kind === 'bridge').length, 1);
    }
    assert.deepEqual([left, right, ...streets], before);
    assert.equal(assign(ramps).plans.length, 0);
    assert.equal(p.features.length, 25);
  }
});

test('reuse a boundary within the same sub-millimetre precision as contact detection', () => {
  const { p, line, vertical, assign } = fixture();
  const f = line('trunk_link', [0, 0], [500, 0]);
  vertical(0);
  vertical(250);
  vertical(500);
  assign([f]);
  const id = f.spans[0].from;
  p.nodes[id].x += 0.00004;
  assert.equal(assign([f]).plans.length, 0);
});
test('a cluster of obstacles on three different decks must not cause short jumps between crossings', () => {
  const { line, vertical, assign, at } = fixture();
  const ramp = line('motorway_link', [0, 0], [180, 0]);
  for (let x = 0; x <= 180; x += 10) {
    const road = vertical(x);
    if (x === 0 || x === 180) Object.assign(road, bridge(3));
    else if (x % 30) Object.assign(road, bridge((x % 30) / 10));
  }
  const result = assign([ramp]);
  assert.equal(result.shortfall, 0);
  for (let x = 0; x <= 180; x += 10) assert.deepEqual(at(ramp, x), bridge(3));
  assert.equal(assign([ramp]).plans.length, 0);
});

test('a painted split can cross its own guide before the pavements separate; an independent recross must pass over it', () => {
  for (const reversed of [false, true]) {
    const { line, assign, at } = fixture();
    const host = line('trunk', [-100, 0], [400, 0]);
    Object.assign(host, ground(0));
    host.style.widthM = 10;
    const path = [
      [0, 0],
      [10, 0.6],
      [24, -0.6],
      [60, -3],
      [100, -18],
      [220, -70],
      [300, 70],
    ];
    const f = line('trunk_link', ...(reversed ? path.reverse() : path));
    f.style.widthM = 6;
    const fixed = structuredClone(host);
    assign([f]);
    assert.deepEqual(at(f, 17), ground(0));
    assert.deepEqual(at(f, 60, -3), ground(0));
    assert.deepEqual(at(f, 260), bridge(1));
    assert.deepEqual(host, fixed);
    assert.equal(assign([f]).plans.length, 0);
  }
});
test('two flyovers passing through a stack use independent continuous decks, not short surface gaps', () => {
  const { line, vertical, assign, at } = fixture();
  const a = line('motorway_link', [-120, 0], [120, 0]);
  const b = line('trunk_link', [-120, -60], [120, 60]);
  for (const x of [-43, -29, -15, 15, 29, 43]) {
    const fixed = vertical(x);
    if (Math.abs(x) === 29) Object.assign(fixed, bridge(1));
    if (Math.abs(x) === 15) Object.assign(fixed, bridge(2));
  }
  const r = assign([a, b]);
  assert.equal(r.shortfall, 0);
  for (const f of [a, b]) {
    assert.equal(f.structure, 'bridge');
    assert.equal(f.spans.length, 1);
  }
  assert.deepEqual([at(a, 0).level, at(b, 0).level].sort(), [3, 4]);
});
test('a bridge at level zero can be overflown by the first positive deck on a continuous ring', () => {
  const { line, vertical, assign, at } = fixture();
  const ring = line('trunk_link', [-55, -40], [55, -40], [55, 40], [-55, 40], [-55, -40]);
  for (const [x, level] of [
    [-30, 2],
    [0, 0],
    [30, 2],
  ])
    Object.assign(vertical(x), bridge(level));
  vertical(10);
  assign([ring]);
  assert.deepEqual(at(ring, 0, 40), bridge(1));
  assert.equal(ring.spans.length, 1);
});

test('selected bridges and tunnels are fixed constraints, including reversed spans and inherited levels', () => {
  const { p, line, vertical, assign, at } = fixture();
  const a = line('trunk_link', [0, 0], [950, 0]);
  const b = vertical(190, 'trunk_link'),
    c = vertical(780, 'trunk_link');
  a.level = 4;
  setStructureSpan(p, a, { x: 110, y: 0 }, { x: 270, y: 0 }, 'bridge');
  setStructureSpan(p, a, { x: 710, y: 0 }, { x: 860, y: 0 }, 'tunnel');
  delete a.spans[0].level;
  a.spans[1].level = -3;
  [a.spans[0].to, a.spans[0].from] = [a.spans[0].from, a.spans[0].to];
  const saved = structuredClone(a.spans);
  const whole = Object.assign(vertical(500, 'primary_link'), bridge(2));
  const whole2 = Object.assign(vertical(610, 'trunk_link'), { structure: 'tunnel', level: -2 });
  const fixed = structuredClone([whole, whole2]);
  vertical(390);
  const roads = [a, b, c, whole, whole2];
  assign(roads);
  assert.deepEqual([whole, whole2], fixed);
  assert.deepEqual(
    a.spans.filter((s) => saved.some((old) => old.id === s.id)),
    saved,
  );
  assert.deepEqual(at(a, 190), bridge(4));
  assert.deepEqual(at(a, 780), { structure: 'tunnel', level: -3 });
  assert.equal(at(a, 390).structure, 'bridge');
  assert.notDeepEqual(at(a, 190), at(b, 190));
  assert.notDeepEqual(at(a, 500), at(whole, 500));
  assert.equal(assign(roads).plans.length, 0);
});
test('an existing raised road can have an editable ground gap without losing either fixed flank', () => {
  const { p, line, vertical, assign, at } = fixture();
  const a = Object.assign(line('motorway_link', [0, 0], [900, 0]), bridge(3));
  setStructureSpan(p, a, { x: 200, y: 0 }, { x: 700, y: 0 }, 'ground');
  const fixed = structuredClone(a.spans.filter((s) => s.kind === 'bridge'));
  vertical(450);
  assign([a]);
  assert.deepEqual(at(a, 10), bridge(3));
  assert.deepEqual(at(a, 890), bridge(3));
  assert.equal(at(a, 450).structure, 'bridge');
  for (const s of fixed)
    assert.deepEqual(
      a.spans.find((t) => t.id === s.id),
      s,
    );
  assert.equal(assign([a]).plans.length, 0);
});

test('two slip lanes weaving over one collector share its pavement, independent parallel streets do not', () => {
  const { line, at, assign } = fixture();
  const host = line('primary', [-50, 0], [250, 0]);
  host.style.widthM = 12;
  const a = line('primary_link', [0, 0], [70, 7], [160, 55]);
  const b = line('primary_link', [100, 0], [30, 7], [-60, 55]);
  a.style.widthM = b.style.widthM = 6;
  const other = line('secondary', [-40, 0], [50, 15], [200, 45]);
  const saved = structuredClone([host, other]);
  assign([a, b]);
  assert.deepEqual(at(a, 50, 5), ground(0));
  assert.deepEqual(at(b, 50, 5), ground(0));
  assert.deepEqual([host, other], saved);
  assert.equal(at(a, 136, 42).structure, 'bridge');
});

test('a short transverse road in the actual merge mouth is connected, a second road after separation is crossed', () => {
  const { line, at, assign, vertical } = fixture();
  const host = line('primary', [0, 0], [260, 0]);
  const arm = line('trunk_link', [10, 0], [60, 3], [100, 12], [270, 40]);
  host.style.widthM = 8;
  arm.style.widthM = 6;
  line('street', [40, 0], [40, 45]);
  vertical(200);
  assign([arm]);
  assert.deepEqual(at(arm, 40, 1.8), ground(0));
  assert.equal(at(arm, 200, 28.47).structure, 'bridge');
});

test('immutable crossings of already raised roads stay unchanged even when their original levels conflict', () => {
  const { line, vertical, assign } = fixture();
  const a = Object.assign(line('motorway_link', [0, 0], [200, 0]), bridge(2));
  const b = Object.assign(vertical(50, 'trunk_link'), bridge(2));
  const saved = structuredClone([a, b]);
  const result = assign([a, b]);
  assert.deepEqual([a, b], saved);
  assert.equal(result.plans.length, 0);
  assert.equal(result.fixedConflict, true);
});

test('only an explicit signal at coincident surface junction nodes keeps the urban turn at grade', () => {
  for (const [cat, offset, expected] of [
    ['secondary_link', 0, 'ground'],
    ['secondary_link', 1, 'bridge'],
    ['motorway_link', 0, 'bridge'],
  ]) {
    const { line, vertical, assign, at } = fixture();
    const lane = line(cat, [-35, 0], [0, 0], [45, 0]);
    const street = line('primary', [0, -90], [0, 0], [0, 90]);
    vertical(-35);
    vertical(45);
    const signal = line('traffic_signals', [offset, 0]);
    const original = structuredClone([street, signal]);
    assign([lane, signal]);
    assert.equal(at(lane, 0).structure, expected);
    assert.deepEqual([street, signal], original);
  }
});
