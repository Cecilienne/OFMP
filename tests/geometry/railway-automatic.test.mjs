import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fitRailway } from '../../src/editor/geometry/alignment/fit.js';
import { railwayCandidateQuality } from '../../src/editor/geometry/alignment/automatic.js';
import { buildAlignment, sampleAlignment, validateAlignment, distance } from '../../src/editor/geometry/alignment/alignment.js';
import { railwaySketchCases, tangentArcSketch } from '../fixtures/railway-sketches.mjs';
import { routePointErrors } from '../../src/editor/geometry/alignment/route-plan.js';

const options = { minimumRadius: 600, curvatureRate: 1 / 36000, minimumTangent: 50 };

test('one coherent circle outranks unnecessary consecutive circles with almost equal radii', () => {
  const circle = buildAlignment({ x: 0, y: 0 }, 0, [{ k: 1 / 1000, length: 1000 }], options.curvatureRate);
  const fragmented = buildAlignment({ x: 0, y: 0 }, 0, [{ k: 1 / 990, length: 500 }, { k: 1 / 1010, length: 500 }], options.curvatureRate);
  const source = sampleAlignment(circle, 0.01);
  const single = railwayCandidateQuality(source, circle, options);
  const multiple = railwayCandidateQuality(source, fragmented, options);
  assert.ok(multiple.redundant > 0);
  assert.ok(single.score < multiple.score);
});

test('a genuinely curved route outranks a simpler straight chord despite its greater model size', () => {
  const c = railwaySketchCases().find((c) => c.name === 'two grouped reverse arcs');
  const result = fitRailway(c.points, options);
  const start = c.points[0], end = c.points.at(-1);
  const chord = buildAlignment(start, Math.atan2(end.y - start.y, end.x - start.x), [{ k: 0, length: distance(start, end) }], options.curvatureRate);
  assert.equal(result.curves, 2);
  assert.ok(railwayCandidateQuality(c.points, result, options).score < railwayCandidateQuality(c.points, chord, options).score);
  assert.equal(result.selection.candidates.filter((c) => c.selected).length, 1);
});

test('sparse circle evidence at tangent boundaries is independent of the node count', () => {
  for (const count of [4, 6, 11, 23, 96, 800]) {
    const points = tangentArcSketch({ radius: 2200, angle: 1.4, before: 1800, after: 1400,
      fractions: Array.from({ length: count }, (_, i) => (i / (count - 1)) ** 1.3) });
    const result = fitRailway(points, options);
    validateAlignment(result, result.options);
    assert.equal(result.curves, 1, `${count} nodes`);
    assert.ok(Math.abs(1 / result.pieces.find((p) => p.type === 'arc').k0 - 2200) < 70);
  }
});

test('railway UI has no overview slider and discards its legacy remembered value', async () => {
  const source = await readFile(new URL('../../src/editor/ui/railway-tool.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /railwayOverview|线形概括程度|长直长弧/);
  assert.match(source, /const \{ overview, \.\.\.parameters \} = railwayOptions\(\{ \.\.\.value, overview: 0\.35 \}\)/);
});

test('obsolete overview values cannot change fitting or reject an old project', () => {
  const source = tangentArcSketch({ radius: 2200, angle: 1.2, before: 1000, after: 800 });
  const normal = fitRailway(source, options);
  for (const overview of [-50, 1.5, 150]) {
    const legacy = fitRailway(source, { ...options, overview });
    assert.deepEqual(legacy.pieces, normal.pieces);
  }
});

test('an already conforming analytical line-spiral-circle-spiral-line stays within one metre', () => {
  const design = { minimumRadius: 100, curvatureRate: 1 / 7200, minimumTangent: 20 };
  const original = buildAlignment({ x: 0, y: 0 }, 0, [
    { k: 0, length: 400 }, { k: 1 / 400, length: 500 }, { k: 0, length: 400 },
  ], design.curvatureRate);
  const source = sampleAlignment(original, 0.02);
  const result = fitRailway(source, design);
  assert.equal(result.curves, 1);
  assert.ok(Math.max(...routePointErrors(source, result.points)) < 1);
  assert.ok(Math.max(...routePointErrors(result.points, source)) < 1);
});
