import assert from 'node:assert/strict';
import test from 'node:test';
import { quickArcContinuations, quickContinuationPreviews, quickGuide, quickRayEnd, quickSegment, quickSnap, quickStraightContinuation } from '../../src/editor/geometry/engineering-quick.js';
import { DEFAULT_SETTINGS } from '../../src/editor/state/settings.js';
import { arcSweep } from '../../src/editor/geometry/engineering-alignment.js';
import { quickDraftGuides } from '../../src/editor/geometry/engineering-quick-guides.js';
import { assembleEngineeringRoute } from '../../src/editor/geometry/engineering-route.js';
import { eulerEnd, guideParameter, guidePose } from '../../src/editor/geometry/engineering-connector.js';

const point = (x, y) => ({ x, y });
const pose = (p, angle, curvature = 0) => ({ ...p, angle, curvature });
const both = (p, angle) => [pose(p, angle), pose(p, angle + Math.PI)];
const options = { radius: 90, rate: 1 / 3600, tangent: 20 };
const near = (a, b, tolerance = 1e-4) => assert.ok(Math.abs(a - b) < tolerance, `${a} ≠ ${b}`);
const touches = (a, b) => { near(a.x, b.x); near(a.y, b.y); };

test('exit guides use the same spiral and tangent as the next straight', () => {
  const start = point(0, 0), target = point(155, 50);
  const segment = quickSegment(start, [pose(start, 0)], target, [], options);
  const before = structuredClone(segment);
  const exit = quickStraightContinuation(segment, options, 2);
  assert.equal(exit.transitions.length, 1);
  const spiral = exit.transitions[0];
  touches(spiral.points[0], segment.end);
  near(spiral.pieces[0].length, Math.abs(segment.end.curvature) / options.rate);
  near(exit.end.angle, segment.end.angle + segment.end.curvature * spiral.pieces[0].length / 2);
  const ray = quickRayEnd(exit.end, { x: -10, y: -10, w: 300, h: 240 }, 8);
  assert.ok(ray.x > 290 || ray.y > 230 || ray.x < -10 || ray.y < -10);
  const next = quickSegment(segment.end, [segment.end], ray, [], options);
  assert.equal(next.pieces.at(-1).end.curvature, 0);
  touches(next.pieces.at(-1).start, exit.end);
  assert.deepEqual(segment, before);
});

test('both arc previews have the requested radius and sweep, with a tangent at the reverse curvature', () => {
  const start = point(0, 0), radius = 110;
  for (const k of [0, 1 / 170, -1 / 170]) {
    const end = pose(point(150, 0), 0.27, k);
    const segment = { end, pieces: [{ start: pose(start, 0.27, k), end, length: 150 }] };
    const branches = quickArcContinuations(segment, options, radius, 2);
    assert.deepEqual(branches.map(({direction}) => direction), [-1, 1]);
    for (const { direction, guides } of branches) {
      const arc = guides.at(-1);
      near(arc.radius, radius);
      near(arcSweep(arc), 3 * Math.PI / 4);
      assert.equal(arc.clockwise, direction > 0);
      touches(guides[0].points[0], end);
      const line = guides.find(item => item.type === 'line');
      if (k * direction < 0) {
        assert.deepEqual(guides.map(item=>item.type), ['spiral','line','spiral','arc']);
        near(Math.hypot(line.b.x-line.a.x, line.b.y-line.a.y), options.tangent);
      } else assert.equal(line, undefined);
    }
    const locked = quickSegment(end, [end], point(283, 110), [], options, 'straight');
    assert.equal(locked.pieces.at(-1).start.curvature, 0);
    assert.equal(locked.pieces.at(-1).end.curvature, 0);
  }
});

test('normal continuation switches distinguish arc directions and queued radii always preview', () => {
  const start = point(0, 0), end = point(150, 50);
  for (const k of [0, 1 / 170, -1 / 170]) {
    const segment = { end: pose(end, .27, k), pieces: [{ start: pose(start, 0, k), end: pose(end, .27, k), length: 150 }] };
    const previews = (overrides, radius) => quickContinuationPreviews(segment, options, 2,
      { ...DEFAULT_SETTINGS, ...overrides }, radius);
    const defaults = previews({});
    assert.equal(Boolean(defaults.continuation), k !== 0);
    assert.deepEqual(defaults.arcs.map(a => a.direction), k ? [-Math.sign(k)] : [-1, 1]);
    const onlySame = previews({ quickPreviewSameArc: true, quickPreviewReverseArc: false,
      quickPreviewArcToLine: false, quickPreviewLineToArc: false });
    assert.equal(onlySame.continuation, null);
    assert.deepEqual(onlySame.arcs.map(a => a.direction), k ? [Math.sign(k)] : []);
    const disabled = { quickPreviewContinuations: false, quickPreviewSameArc: false, quickPreviewReverseArc: false,
      quickPreviewArcToLine: false, quickPreviewLineToArc: false };
    assert.deepEqual(previews(disabled), { continuation: null, arcs: [] });
    const requested = previews(disabled, 500);
    assert.equal(requested.continuation, null);
    assert.deepEqual(requested.arcs.map(a => a.guides.at(-1).radius), [500, 500]);
  }
});

test('quick drawing stores real endpoint supports and linked spiral contacts', () => {
  const horizontal = { id: 'path:a:0', invisible: true, type: 'line', a: point(0, 0), b: point(400, 0) };
  const vertical = { id: 'path:b:0', invisible: true, type: 'line', a: point(400, 0), b: point(400, 550) };
  const existing = { id: 'matching', type: 'line', a: point(400, 0), b: point(-50, 0) };
  const a = point(150, 0), b = point(400, 250);
  const contacts = [horizontal, vertical].map(guide => ({ guide, direction: 1 }));
  const segment = quickSegment(a, [{ ...pose(a, 0), contact: contacts[0] }], b,
    [{ ...pose(b, Math.PI / 2), contact: contacts[1] }], options);
  let next = 0;
  const { created, route } = quickDraftGuides(segment.pieces, ...contacts, [existing], 2, () => String(++next));
  assert.equal(created.filter(guide => guide.type === 'line').length, 1);
  const supports = new Map([existing, ...created].map(guide => [guide.id, guide]));
  const spirals = created.filter(guide => guide.type === 'spiral');
  assert.equal(spirals.length, 2);
  assert.equal(spirals[0].from, existing.id);
  assert.equal(supports.get(spirals.at(-1).to).sourcePath, vertical.id);
  for (const spiral of spirals) {
    for (const [i, id] of [spiral.from, spiral.to].entries()) {
      const contact = spiral.contacts[i];
      const supportPose = guidePose(supports.get(id), contact.parameter, spiral.directions[i]);
      touches(contact.point, supportPose);
      assert.equal(spiral.controls[i].guideId, id);
      const spiralPose = guidePose(spiral, i ? spiral.pieces[0].length : 0);
      touches(supportPose, spiralPose);
      near(Math.sin(supportPose.angle - spiralPose.angle), 0);
    }
  }
  const generated = assembleEngineeringRoute([existing, ...created], route);
  assert.equal(generated.issues.length, 0);
  touches(generated.points[0], a);
  touches(generated.points.at(-1), b);
});

test('quick drawing obeys the length control independent of the remembered rate', () => {
  const a = point(150, 400), b = point(400, 650);
  const start = both(a, 0), end = both(b, Math.PI / 2);
  const config = { ...options, transitionControl: 'length', maximumTransitionLength: 15 };
  const solve = values => quickSegment(a, start, b, end, values);
  const limited = solve(config), longer = solve({ ...config, maximumTransitionLength: 45 });
  const spirals = route => route.pieces.filter(piece => piece.start.curvature !== piece.end.curvature);
  assert.equal(spirals(limited).length, 2);
  touches(limited.end, b);
  assert.ok(spirals(limited).every(piece => piece.length <= 15));
  assert.ok(Math.max(...spirals(longer).map(piece => piece.length)) > Math.max(...spirals(limited).map(piece => piece.length)));
  assert.deepEqual(limited, solve({ ...config, rate: .05 }));
});

for (const [name, a, b, angleA, angleB, outer] of [
  ['short', point(150, 400), point(400, 650), 0, Math.PI / 2, false],
  ['outer', point(400, 350), point(485, 400), Math.PI / 2, 0, true],
]) test(`quick drawing joins perpendicular supports with two points (${name})`, () => {
  const route = quickSegment(a, both(a, angleA), b, both(b, angleB),
    { ...options, branch: outer ? 'large' : 'small' });
  near(route.sweep, (outer ? 3 : 1) * Math.PI / 2);
  touches(route.pieces[0].start, a);
  touches(route.end, b);
  near(Math.sin(route.pieces[0].start.angle - angleA), 0);
  near(Math.sin(route.end.angle - angleB), 0);
  near(route.end.curvature, 0);
  for (const { start, end, length } of route.pieces) {
    assert.ok(Math.abs(end.curvature) <= 1 / options.radius + 1e-9);
    if (start.curvature !== end.curvature)
      near(Math.abs(end.curvature - start.curvature) / length, options.rate, 1e-10);
  }
  const guides = route.pieces.map((piece, id) => ({ ...quickGuide(piece, 3), id: String(id), quick: true }));
  assert.ok(guides.some((guide) => guide.type === 'arc'));
  assert.equal(guides.filter((guide) => guide.type === 'spiral').length, 2);
  const result = assembleEngineeringRoute(guides, guides.map(({ id }) => id));
  assert.ok(result.points.length > 20);
  touches(result.points[0], a);
  touches(result.points.at(-1), b);
});

test('parallel offset uses exactly the fixed tangent between opposing curves', () => {
  const a = point(100, 100), b = point(450, 160);
  const route = quickSegment(a, both(a, 0), b, both(b, 0), options);
  const fixed = route.pieces.find(({ start, end, length }) =>
    !start.curvature && !end.curvature && Math.abs(length - options.tangent) < 1e-9);
  assert.ok(fixed);
  near(route.end.curvature, 0);
  near(Math.sin(route.end.angle), 0);
  touches(route.end, b);
});

test('automatic branch follows one-way traffic and respects the global driving side', () => {
  const a = point(-250, 0), b = point(0, 250);
  const starts = both(a, 0).map((p, i) => ({ ...p, road: true, flow: i ? 1 : -1 }));
  const ends = both(b, Math.PI / 2).map((p) => ({ ...p, road: true }));
  const solve = (source, branch, drivingSide) =>
    quickSegment(a, source, b, ends, { ...options, branch, drivingSide });
  const automatic = solve(starts, 'auto', 'right');
  const manual = solve(starts, 'small', 'right');
  assert.ok(Math.cos(automatic.pieces[0].start.angle) < 0);
  assert.ok(Math.cos(manual.pieces[0].start.angle) > 0);
  const undirected = starts.map((p) => ({ ...p, flow: 0 }));
  assert.ok(solve(undirected, 'auto', 'right').sweep < Math.PI);
  assert.ok(solve(undirected, 'auto', 'left').sweep > Math.PI);
});

test('free drawing snaps to the outgoing tangent and the selected radius', () => {
  const start = pose(point(0, 0), 0, 1 / 120);
  const tangent = eulerEnd(start, start.curvature / options.rate, start.curvature, 0);
  const target = { x: tangent.x + 75 * Math.cos(tangent.angle),
    y: tangent.y + 75 * Math.sin(tangent.angle) };
  const straight = quickSnap([start], { ...target, y: target.y + .1 }, options, .2);
  assert.equal(straight.kind, 'quick-line');
  const route = quickSegment(start, [start], straight, [], options);
  near(route.end.curvature, 0);
  near(route.end.angle, tangent.angle);
  const locked = quickSnap([start], point(100, 40), options, Infinity, 150);
  const curved = quickSegment(start, [start], locked, [], options, 150);
  near(Math.abs(curved.end.curvature), 1 / 150, 1e-8);
  assert.equal(quickSnap([start], point(100, 40), options, .001), null);
});

test('free drawing solves the exact curvature boundary and the zero-length arc without enforcing the warning threshold', () => {
  const a = pose(point(0, 0), 0, 1 / 120);
  const flat = eulerEnd(a, a.curvature / options.rate, a.curvature, 0);
  const tangent = { ...flat, x: flat.x + 20 * Math.cos(flat.angle),
    y: flat.y + 20 * Math.sin(flat.angle) };
  const k = -Math.sqrt(Math.PI * options.rate);
  const spiral = eulerEnd(tangent, Math.abs(k) / options.rate, 0, k);
  for (const sweep of [0, 1e-6, .35, Math.PI]) {
    const b = sweep ? eulerEnd(spiral, sweep / Math.abs(k), k, k) : spiral;
    const route = quickSegment(a, [a], b, [], { ...options, radius: 500 });
    assert.ok(route?.pieces.length, String(sweep));
    touches(route.end, b);
    checkTransitions(route);
    if (sweep > 0) near(Math.abs(route.end.curvature), Math.abs(k), 1e-8);
  }
});

const checkTransitions = (route, rate = options.rate) => {
  for (const { start, end, length } of route.pieces)
    if (Math.abs(start.curvature - end.curvature) > 1e-10)
      near(Math.abs(end.curvature - start.curvature) / length, rate, 1e-10);
};

test('the screen geometry yields a short arc and an unreachable backward click follows the incoming tangent', () => {
  const start = pose(point(410, 255), Math.atan2(-82, 300));
  const b = point(698, 353);
  const route = quickSegment(start, [start], b, [], options);
  assert.ok(route.sweep < Math.PI / 2);
  touches(route.end, b);
  checkTransitions(route);
  const fallback = quickSegment(start, [start], point(400, 242), [],
    { radius: 10000, rate: 1e-9, tangent: 100 });
  assert.equal(fallback.fallback, 'projected');
  touches(fallback.pieces[0].start, start);
  near(fallback.pieces[0].start.angle, start.angle);
  assert.ok(fallback.pieces.reduce((sum, piece) => sum + piece.length, 0) < 1);
});

test('a free first point creates a straight even when its second point snaps to a curved support', () => {
  const a = point(20, 30), b = pose(point(100, 65), -.8, 1 / 75);
  const route = quickSegment(a, [], b, [b], options);
  assert.equal(route.pieces.length, 1);
  touches(route.pieces[0].start, a);
  touches(route.end, b);
  assert.equal(route.end.curvature, 0);
});

test('sweeping across the reachable boundary keeps a nearby Euler transition with a nearby rate', () => {
  const a = pose(point(0, 0), 0), k = Math.sqrt(Math.PI * options.rate);
  const spiral = eulerEnd(a, k / options.rate, 0, k);
  const edge = eulerEnd(spiral, .45 / k, k, k);
  let prior;
  for (let offset = -1; offset <= 1; offset += .05) {
    const b = point(edge.x - offset * Math.sin(edge.angle), edge.y + offset * Math.cos(edge.angle));
    const route = quickSegment(a, [a], b, [], options, null, null,
      { route: prior, movement: .05, tolerance: 1 });
    assert.ok(route.pieces.length);
    touches(route.end, b);
    if (offset > .05) {
      assert.equal(route.fallback, 'rate');
      assert.ok(Math.abs(route.rate / options.rate - 1) < .07);
    }
    if (prior) assert.ok(Math.abs(route.pieces[0].length - prior.pieces[0].length) < 2);
    prior = route;
  }
});

test('nearby endpoint movement retains an analytic preview when an attachment would make it jump', () => {
  const a = pose(point(0, 0), 0);
  const guide = { id: 'terminal', type: 'line', a: point(60, 0), b: point(60, 40) };
  const b = { ...pose(point(60, 20), Math.PI / 2), contact: { guide, parameter: 20, direction: 1 } };
  const prior = quickSegment(a, [a], point(59.9, 20), [], options);
  const jump = quickSegment(a, [a], b, [b], options);
  assert.ok(jump.pieces.length);
  assert.ok(Math.abs(jump.end.angle - prior.end.angle) > .3 ||
    Math.hypot(jump.end.x - prior.end.x, jump.end.y - prior.end.y) > 4);
  const tracked = quickSegment(a, [a], b, [b], options, null, null,
    { route: prior, movement: .1, tolerance: 2 });
  assert.ok(tracked.pieces.length);
  assert.ok(Math.hypot(tracked.end.x - prior.end.x, tracked.end.y - prior.end.y) < 2.1);
  assert.ok(Math.abs(tracked.end.angle - prior.end.angle) < .05);
});

test('the close, backward highway contact can use a smaller radius with the original transition rate', () => {
  const a = pose(point(335, 205), Math.atan2(90, 94));
  const guide = { type: 'line', a: point(390, 380), b: point(550, -45) };
  const parameter = guideParameter(guide, point(437, 248));
  const ends = [1, -1].map((direction) => ({
    ...guidePose(guide, parameter, direction), road: true, contact: { guide, parameter, direction },
  }));
  const route = quickSegment(a, [a], ends[0], ends, { ...options, branch: 'auto' });
  assert.ok(route && route.sweep < Math.PI);
  const curve = route.pieces.find(({ start, end }) =>
    start.curvature && start.curvature === end.curvature);
  assert.ok(1 / Math.abs(curve.start.curvature) < options.radius);
  near(route.end.curvature, 0);
  near(guideParameter(guide, route.end), route.target.contact.parameter);
  checkTransitions(route);
});

test('approach and departure of a curved guide preserve signed endpoint curvature and transition rate', () => {
  const a = pose(point(200, 250), .2, .0025);
  const k = .006, endK = .0032;
  const euler = (start, length, k0, k1) => ({
    ...eulerEnd(start, length, k0, k1), curvature: k1,
  });
  const first = euler(a, (k - a.curvature) / options.rate, a.curvature, k);
  const arc = euler(first, 150, k, k);
  const b = euler(arc, (k - endK) / options.rate, k, endK);
  const route = quickSegment(a, [a], b, [b], options);
  assert.ok(route?.pieces.length >= 3);
  touches(route.end, b);
  near(route.pieces[0].start.curvature, a.curvature);
  near(route.end.curvature, endK);
  near(Math.sin(route.end.angle - b.angle), 0);
  checkTransitions(route);
});

test('terminal fallback slides the end on the curved support with the start and curvature rate fixed', () => {
  const a = pose(point(200, 250), .2, .0025), k = .006, endK = .0032;
  const first = eulerEnd(a, (k - a.curvature) / options.rate, a.curvature, k);
  const arc = eulerEnd(first, 150, k, k);
  const b = eulerEnd(arc, (k - endK) / options.rate, k, endK);
  const radius = 1 / endK;
  const guide = { type: 'circle', radius,
    center: point(b.x - Math.sin(b.angle) * radius, b.y + Math.cos(b.angle) * radius) };
  const parameter = (b.angle - Math.PI / 2) * radius + 35;
  const target = { ...guidePose(guide, parameter), contact: { guide, parameter, direction: 1 } };
  const route = quickSegment(a, [a], target, [target], options);
  assert.equal(route.fallback, 'other');
  assert.ok(route?.contactShift > 1);
  touches(route.pieces[0].start, a);
  near(Math.hypot(route.end.x - guide.center.x, route.end.y - guide.center.y), radius);
  near(route.end.curvature, endK);
  checkTransitions(route);
});

test('terminal fallbacks keep their order and only resize the previous analytic piece when needed', () => {
  const a = pose(point(0, 0), 0);
  const previous = { start: pose(point(-160, 0), 0), end: a, length: 160 };
  for (const [x, y, angle, curvature, expected] of [
    [40, 100, 2.1, 0, 'rate'],
    [40, 70, 1.3, .004, 'length'],
    [40, 25, .6, 0, 'both'],
  ]) {
    const b = pose(point(x, y), angle, curvature);
    const route = quickSegment(a, [a], b, [b], { ...options, branch: 'small' }, null, previous);
    assert.equal(route.fallback, expected);
    touches(route.end, b);
    near(route.end.curvature, b.curvature);
    assert.equal(previous.length, 160);
    if (expected === 'rate') {
      assert.equal(route.previous, undefined);
      touches(route.pieces[0].start, a);
    } else {
      assert.ok(route.previous.length < previous.length);
      touches(route.previous.start, previous.start);
      touches(route.previous.end, route.pieces[0].start);
      near(route.previous.end.y, 0);
    }
    if (expected === 'length') assert.equal(route.rate, undefined);
    else assert.ok(route.rate > options.rate && route.rate < 2 * options.rate);
    checkTransitions(route, route.rate);
  }
});

test('600 valid fixed contacts are recovered without moving either contact', () => {
  const step = (start, k, length) => ({
    ...eulerEnd(start, length, start.curvature, k), curvature: k,
  });
  const change = (start, k) => {
    if (start.curvature * k < 0) start = step(change(start, 0), 0, options.tangent);
    return step(start, k, Math.abs(start.curvature - k) / options.rate);
  };
  for (const entry of [-.009, -.004, 0, .004, .009])
    for (const exit of [-.009, -.004, 0, .004, .009])
      for (const peak of [-.010, -.005, -.002, .002, .005, .010])
        for (const length of [10, 30, 80, 140]) {
          const a = pose(point(430, 300), .35, entry);
          const b = change(step(change(a, peak), peak, length), exit);
          const route = quickSegment(a, [a], b, [b], { ...options, branch: 'small' });
          assert.ok(route?.pieces.length, JSON.stringify({ entry, exit, peak, length }));
          touches(route.pieces[0].start, a);
          touches(route.end, b);
          near(route.end.curvature, exit);
          checkTransitions(route);
        }
});
