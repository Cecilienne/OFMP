import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { fitRailway } from '../../src/editor/geometry/alignment/fit.js';
import { validateAlignment, distance, wrapAngle } from '../../src/editor/geometry/alignment/alignment.js';
import { railwaySketchCases } from '../fixtures/railway-sketches.mjs';
import { routePointErrors } from '../../src/editor/geometry/alignment/route-plan.js';
const fixture = JSON.parse(await fs.readFile(new URL('../fixtures/railway-metro-current.json', import.meta.url)));

for (const [index, path] of fixture.paths.entries())
  for (const minimumRadius of [300, 100])
    test(`saved metro ${index} radius ${minimumRadius} always yields a usable analytical route`, () => {
      const options = { ...fixture.options, minimumRadius },
        started = performance.now();
      const r = fitRailway(path.points, { ...options, constraints: path.constraints });
      assert.ok(performance.now() - started < 15000, 'bounded solve must not spin through whole-route retries');
      validateAlignment(r, options);
      assert.ok(r.curves >= (index === 1 ? 2 : 6), 'a city route must not fall back to one straight chord');
      for (const [name, p] of [
        ['start', path.points[0]],
        ['end', path.points.at(-1)],
      ]) {
        const contact = r.contactChanges?.find((c) => c.name === name),
          actual = name === 'start' ? r.points[0] : r.points.at(-1);
        assert.ok(distance(actual, contact || p) < 1e-3);
        if (path.constraints[name] && !r.recovery?.relaxedEndpoints?.includes(name)) {
          const heading = name === 'start' ? r.pieces[0].heading : r.endHeading;
          if (!contact) assert.ok(Math.abs(wrapAngle(heading - path.constraints[name].heading)) < 1e-4);
        }
      }
      if (minimumRadius === 100) {
        const errors = path.points
          .map((p) => {
            let nearest = Infinity;
            for (let i = 1; i < r.points.length; i++) {
              const a = r.points[i - 1],
                b = r.points[i],
                dx = b.x - a.x,
                dy = b.y - a.y,
                t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
              nearest = Math.min(nearest, Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy));
            }
            return nearest;
          })
          .sort((a, b) => a - b);
        assert.ok(errors.at(-1) < 35, `unreasonable local departure ${errors.at(-1)}`);
        assert.ok(errors[Math.floor(errors.length * 0.95)] < 15);
      }
    });

test('ordinary grouped sketches retain the primary fitting path instead of using recovery', () => {
  for (const sketch of railwaySketchCases().filter((s) => s.curves)) {
    const r = fitRailway(sketch.points, {
      minimumRadius: 600,
      curvatureRate: 1 / 36000,
      minimumTangent: 65,
      overview: 0.5,
    });
    assert.equal(r.recovery, undefined, sketch.name);
    assert.equal(r.curves, sketch.curves, sketch.name);
  }
});

test('automatic selection keeps long saved metros within a bounded departure', () => {
  for (const path of fixture.paths.filter((path) => path.points.length > 180)) {
    const fit = fitRailway(path.points, {
      ...fixture.options, minimumRadius: 100, constraints: path.constraints,
    });
    validateAlignment(fit, fit.options);
    assert.equal(fit.selection.method, 'automatic');
    assert.ok(fit.pieces.filter((piece) => piece.type === 'arc').length >= 6);
    if (fit.sourceError) assert.ok(fit.sourceError.max < 35);
  }
});

test('unattached ends prefer the sketch headings when space allows and remain soft on a tight turn', () => {
  const options = { minimumRadius: 100, curvatureRate: 1 / 7200, minimumTangent: 20, overview: 0.55 };
  const points = [[0, 0], [120, 0], [230, 40], [260, 150], [260, 260]].map(([x, y]) => ({ x, y }));
  const fit = fitRailway(points, options);
  assert.ok(Math.abs(wrapAngle(fit.pieces[0].heading)) < 0.035);
  assert.ok(Math.abs(wrapAngle(fit.endHeading - Math.PI / 2)) < 0.035);
  // Internal RMS values belong to differently sampled solver observations;
  // they are not comparable between automatic candidate strategies. Measure
  // the actual source-node departure in metres for this rough five-node bend.
  assert.ok(Math.max(...routePointErrors(points, fit.points)) < options.minimumRadius * 0.15);
  const tight = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 3, y: 2 }, { x: 0, y: 5 }];
  const relaxed = fitRailway(tight, options);
  validateAlignment(relaxed, options);
  assert.ok(distance(relaxed.points[0], tight[0]) < 1e-6);
  assert.ok(distance(relaxed.points.at(-1), tight.at(-1)) < 1e-6);
});

test('sharp, retraced and tangled valid sketches do not reject fitting', () => {
  const options = { minimumRadius: 250, curvatureRate: 1 / 20000, minimumTangent: 40, overview: 0.5 };
  const cases = [
    [
      { x: 0, y: 0 },
      { x: 5, y: 0 },
      { x: 0, y: 0 },
    ],
    [
      { x: 0, y: 0 },
      { x: 0, y: 0 },
    ],
    [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 10, y: 5 },
      { x: 110, y: 10 },
      { x: 200, y: 10 },
    ],
    Array.from({ length: 90 }, (_, i) => ({ x: i * 8 + 160 * Math.sin(i * 0.9), y: 180 * Math.cos(i * 1.3) })),
    [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 20, y: 10 },
    ],
  ];
  for (const ps of cases) {
    const r = fitRailway(ps, options);
    validateAlignment(r, options);
    assert.ok(r.points.length >= 2);
    assert.ok(r.points.every((p) => Number.isFinite(p.x + p.y)));
  }
  const ps = [
    { x: 0, y: 0 },
    { x: 100, y: 10 },
  ];
  const r = fitRailway(ps, { ...options, constraints: { start: { heading: Math.PI }, end: { heading: Math.PI } } });
  validateAlignment(r, options);
  assert.ok(r.points.length >= 2);
});
