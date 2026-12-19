import test from 'node:test';
import assert from 'node:assert/strict';
import { platformHostRails, previewPlatformPlan, applyPlatformPlan } from '../../src/editor/model/platforms.js';
import { platformPick, transverseHit } from '../../src/editor/geometry/alignment/platform.js';
import { pathHit } from '../../src/editor/geometry/alignment/turnout.js';
import { savedFixture, trackPoints, surfaceMetrics } from '../helpers/platform-complex.mjs';

test('Nov19 saved turnout host stays in the island solve and does not become a side platform', () => {
  const project = savedFixture('platform-current-nov19-turnout-island');
  const data = project.extensions.stationReexecution.island,
    rails = platformHostRails(project);
  const [first, second] = data.tracks.map((id) => rails.find((r) => r.id === id));
  const midpoint = (point) => {
    const a = pathHit(first.path, point),
      b = transverseHit(second.path, a);
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  };
  const pick = platformPick(rails, midpoint(data.center[0]), 'island');
  assert.deepEqual([pick.first.id, pick.second?.id], data.tracks);
  const stations = [data.center[0], data.center.at(-1)].map((point) => pathHit(first.path, point).station);
  const interval = { start: Math.min(...stations), end: Math.max(...stations) };
  const before = new Map(project.features.map((f) => [f.id, trackPoints(project, f.id)]));
  const plan = previewPlatformPlan(project, pick, data.options, interval, rails);
  assert.ok(plan?.points, plan?.blocked);
  assert.ok(!plan.sideFallback, 'explicitly chosen turnout host must not disappear from the solver');
  assert.deepEqual(plan.request.tracks, data.tracks);
  assert.ok(
    plan.changes.some((c) => c.id === first.id),
    'the unlocked host must provide island space',
  );
  const alignment = plan.changes.find((c) => c.id === first.id).alignment;
  const turns = [];
  for (const piece of alignment.pieces) {
    for (const curvature of [piece.k0, piece.k1]) {
      if (Math.abs(curvature) < 1e-5) continue;
      const sign = Math.sign(curvature);
      if (sign !== turns.at(-1)) turns.push(sign);
    }
  }
  // This host is straight beside the station and has one existing bend on
  // its distant approach. A single belly and its leads do not need the
  // repeated extra reverse curves produced by a stepped clearance target.
  assert.ok(turns.length <= 2, `unnecessary short reverse curves: ${turns.join(',')}`);
  const minimumRadius = 1 / Math.max(...alignment.pieces.flatMap((piece) => [Math.abs(piece.k0), Math.abs(piece.k1)]));
  assert.ok(
    minimumRadius >= data.options.radius - 0.1,
    `a feasible requested radius must be retained: ${minimumRadius}`,
  );
  assert.ok(!plan.changes.some((c) => c.id === second.id), 'the locked host must not move');
  const platform = applyPlatformPlan(project, plan);
  assert.equal(platform.extensions.railwayPlatform.mode, 'island');
  assert.deepEqual(platform.extensions.railwayPlatform.tracks, data.tracks);
  const changed = new Set(plan.changes.map((c) => c.id));
  for (const [id, points] of before)
    if (!changed.has(id)) assert.deepEqual(trackPoints(project, id), points, `unrelated ${id}`);
  const metrics = surfaceMetrics(project, platform);
  assert.ok(
    metrics.minWidth >= data.options.minWidth - 0.02 && metrics.maxWidth <= data.options.maxWidth + 0.02,
    JSON.stringify(metrics),
  );
  for (const edge of metrics.clearance) assert.ok(edge.min >= 1.65 && edge.max < 2.2, JSON.stringify(metrics));
});
