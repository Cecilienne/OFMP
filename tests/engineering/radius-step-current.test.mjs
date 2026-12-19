import test from 'node:test';
import assert from 'node:assert/strict';
import { quickSegment, quickSnap } from '../../src/editor/geometry/engineering-quick.js';
import { buildAlignment, sampleAlignment, validateAlignment, distance, wrapAngle, alignmentStates } from '../../src/editor/geometry/alignment/alignment.js';
import { fitRailway } from '../../src/editor/geometry/alignment/fit.js';
import { engineeringConstraints, setEngineeringConstraints } from '../../src/editor/model/engineering-constraints.js';
import { RAILWAY_PRESETS } from '../../src/editor/geometry/alignment/presets.js';

test('every railway profile includes a usable radius increment', () => {
  assert.equal(RAILWAY_PRESETS.length, 14);
  for (const preset of RAILWAY_PRESETS) {
    assert.ok(Number.isFinite(preset.radiusStep) && preset.radiusStep > 0, preset.id);
    assert.ok(preset.radiusStep <= preset.minimumRadius / 5, preset.id);
  }
});

test('cleared increment survives serialization and constraint normalization', () => {
  let p = { extensions: {} };
  setEngineeringConstraints(p, 'rail', { quick: { preset: 'mainline', radiusStep: 50 } });
  setEngineeringConstraints(p, 'rail', { quick: { preset: 'custom', radiusStep: null } });
  p = JSON.parse(JSON.stringify(p));
  setEngineeringConstraints(p, 'rail', { minimumRadius: 350 });
  assert.equal(engineeringConstraints(p, 'rail').quick.radiusStep, null);
  assert.equal(engineeringConstraints(p, 'rail').quick.preset, 'custom');
});

const quantized = (pieces, step) => {
  const arcs = pieces.filter(piece => piece.type === 'arc');
  assert.ok(arcs.length);
  for (const arc of arcs) assert.ok(Math.abs(1 / Math.abs(arc.k0) / step - Math.round(1 / Math.abs(arc.k0) / step)) < 1e-8);
};
test('quick radius increment rebuilds transitions, keeps prior radius and allows manual override', () => {
  const start = { x: 0, y: 0, angle: 0, curvature: 0 }, options = { radius: 300, rate: 1 / 36000, tangent: 20, radiusStep: 10 };
  for (const y of [20, 45, 80, -80]) {
    const route = quickSegment(start, [start], { x: 230, y }, [], options);
    quantized(route.pieces.map(piece => ({ type: piece.start.curvature === piece.end.curvature && piece.start.curvature ? 'arc' : 'spiral', k0: piece.start.curvature })), 10);
    const copy = structuredClone(route);
    const next = quickSegment(route.end, [route.end], { x: route.end.x + 180, y: route.end.y + 60 }, [], options);
    assert.ok(next); assert.deepEqual(route, copy);
  }
  const locked = quickSegment(start, [start], { x: 240, y: 55 }, [], options, 317);
  assert.ok(locked.pieces.some(piece => Math.abs(Math.abs(piece.end.curvature) - 1 / 317) < 1e-12));
});

test('quick drawing permits smaller stepped radii and snaps exactly to an off-step design radius', () => {
  const start = { x: 0, y: 0, angle: 0, curvature: 0 };
  const options = { radius: 303, rate: 1 / 3600, tangent: 20, radiusStep: 10 };
  const target = { x: 100, y: 50 };
  assert.equal(quickSnap([start], target, options, .1), null);
  const free = quickSegment(start, [start], target, [], options);
  assert.ok(Math.abs(1 / Math.abs(free.end.curvature) - 90) < 1e-8);
  assert.ok(distance(free.end, target) < 2);
  const snap = quickSnap([start], { x: 180, y: 55 }, options, 10);
  assert.equal(snap?.kind, 'quick-radius');
  const snapped = quickSegment(start, [start], snap, [], options);
  assert.ok(Math.abs(1 / Math.abs(snapped.end.curvature) - 303) < 1e-8);
  assert.ok(distance(snapped.end, snap) < 1e-6);
});

test('real railway refits discrete radii with exact endpoints and smooth transitions', () => {
  const options = { minimumRadius: 200, curvatureRate: 1 / 36000, minimumTangent: 20, radiusStep: 10 };
  const source = buildAlignment({ x: 30, y: 70 }, .2, [{ k: 0, length: 300 }, { k: 1 / 317, length: 220 }, { k: 0, length: 250 }], options);
  const raw = sampleAlignment(source, .05);
  const fitted = fitRailway(raw, options);
  quantized(fitted.pieces, 10); validateAlignment(fitted, fitted.options);
  assert.ok(distance(fitted.pieces[0], raw[0]) < 1e-6);
  assert.ok(distance(fitted.end, raw.at(-1)) < 1e-4);
  assert.ok(fitted.rms < 1, `refit error ${fitted.rms}`);
});

test('empty radius increment preserves the existing solver result', () => {
  const raw = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 200, y: 0 }];
  assert.deepEqual(fitRailway(raw, { radiusStep: '' }), fitRailway(raw));
});

test('quick radius increment persists independently for road and rail and can be cleared', () => {
  const p = { extensions: {} };
  setEngineeringConstraints(p, 'rail', { quick: { radiusStep: 10 } });
  setEngineeringConstraints(p, 'road', { quick: { radiusStep: 5 } });
  assert.equal(engineeringConstraints(p, 'rail').quick.radiusStep, 10);
  assert.equal(engineeringConstraints(p, 'road').quick.radiusStep, 5);
  setEngineeringConstraints(p, 'rail', { quick: { radiusStep: null } });
  assert.equal(engineeringConstraints(p, 'rail').quick.radiusStep, null);
});

test('closed circles and two opposing bends use only allowed radii', () => {
  const options = { minimumRadius: 80, curvatureRate: 1 / 36000, minimumTangent: 10, radiusStep: 10 };
  const circle = Array.from({ length: 81 }, (_, i) => ({ x: 317 * Math.cos(i * Math.PI / 40), y: 317 * Math.sin(i * Math.PI / 40) }));
  const loop = fitRailway(circle, options); quantized(loop.pieces, 10); validateAlignment(loop, loop.options);
  assert.ok(distance(loop.end, loop.pieces[0]) < 1e-4);
  const base = buildAlignment({ x: 0, y: 0 }, 0, [{ k: 0, length: 220 }, { k: 1 / 317, length: 220 },
    { k: 0, length: 160 }, { k: -1 / 443, length: 260 }, { k: 0, length: 200 }], options);
  const fitted = fitRailway(sampleAlignment(base, .08), options);
  quantized(fitted.pieces, 10); validateAlignment(fitted, fitted.options);
  assert.ok(distance(fitted.end, base.end) < 1e-4);
  assert.ok(fitted.rms < 2);
});

test('discrete railway radii preserve attached tangents and zero endpoint curvature', () => {
  const options = { minimumRadius: 200, curvatureRate: 1 / 36000, minimumTangent: 20, radiusStep: 10 };
  const source = buildAlignment({ x: 0, y: 0 }, .2, [{ k: 0, length: 300 }, { k: 1 / 317, length: 220 }, { k: 0, length: 250 }], options);
  const fitted = fitRailway(sampleAlignment(source, .05), { ...options, constraints: {
    start: { heading: .2, endpointCurvature: 0 }, end: { heading: source.endHeading, endpointCurvature: 0 },
  } });
  quantized(fitted.pieces, 10);
  assert.ok(Math.abs(wrapAngle(fitted.pieces[0].heading - .2)) < 1e-5);
  assert.ok(Math.abs(wrapAngle(fitted.endHeading - source.endHeading)) < 1e-5);
  assert.equal(fitted.pieces[0].k0, 0); assert.equal(fitted.pieces.at(-1).k1, 0);
  assert.ok(fitted.rms < 1);
});

test('real railway fitting applies the minimum radius and increment to transition-only curvature peaks', () => {
  const options = { minimumRadius: 303, curvatureRate: 1 / 36000, minimumTangent: 0, radiusStep: 10 };
  const source = buildAlignment({ x: 0, y: 0 }, .1, [{k:0,length:100},{k:1/317,length:0},{k:0,length:150}], options);
  const fitted = fitRailway(sampleAlignment(source,.03),options);
  for (const state of alignmentStates([fitted]).filter(s=>s.k)) {
    const r=1/Math.abs(state.k); assert.ok(r>=303); assert.ok(Math.abs(r/10-Math.round(r/10))<1e-8);
  }
});
