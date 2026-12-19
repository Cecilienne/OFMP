import test from 'node:test';
import assert from 'node:assert/strict';
import { platformHostRails, previewPlatformPlan, applyPlatformPlan } from '../../src/editor/model/platforms.js';
import { pathPose } from '../../src/editor/geometry/alignment/turnout.js';
import { platformPick, transverseHit } from '../../src/editor/geometry/alignment/platform.js';
import { curvedBank, savedFixture, trackPoints, surfaceMetrics, explicitPick } from '../helpers/platform-complex.mjs';
import { planningContext } from '../../src/editor/ui/railway-platform.js';
import { removeFeature } from '../../src/editor/model/model.js';

test('a tight locked curve remains an island, including across the preview worker boundary', () => {
  const { project, ids } = curvedBank({ radius: 100, count: 2 });
  for (const rail of project.features) rail.extensions.platformLocked = true;
  project.features[1].nodes.reverse();
  const before = ids.map(id => trackPoints(project, id));
  const rails = platformHostRails(project);
  const pick = explicitPick(rails, ids, 280);
  const options = { shape: 'belly', clearance: 1.7, length: 180, minWidth: 7, maxWidth: 15, radius: 4000, rate: 1 };
  const preview = previewPlatformPlan(project, pick, options, null, rails);
  assert.ok(preview?.points);
  const context = structuredClone(planningContext(project, rails, []));
  const workerPick = explicitPick(context.rails, ids, 280);
  assert.deepEqual(previewPlatformPlan(context.project, workerPick, options, null, context.rails)?.points, preview.points);
  const feature = applyPlatformPlan(project, preview);
  assert.equal(feature.extensions.railwayPlatform.mode, 'island');
  assert.deepEqual(ids.map(id => trackPoints(project, id)), before);
  const metrics = surfaceMetrics(project, feature);
  assert.ok(metrics.minWidth > 1.5 && metrics.maxWidth < 1.7, JSON.stringify(metrics));
  for (const edge of metrics.clearance) assert.ok(edge.min >= 1.7 - 1e-6 && edge.max < 1.74, JSON.stringify(metrics));
});

test('the saved Jintong corridor generates the requested island instead of falling back to an exterior side', () => {
  const project = savedFixture('platform-current-nov18-island'), data = project.extensions.stationReexecution.island;
  const untouched = project.features.filter(f => !data.tracks.includes(f.id)).map(f => [f.id, trackPoints(project, f.id)]);
  const rails = platformHostRails(project), [first, second] = data.tracks.map(id => rails.find(r => r.id === id));
  const interval = { start: data.start * first.path.length, end: data.end * first.path.length };
  const hit = pathPose(first.path, (interval.start + interval.end) / 2);
  const other = transverseHit(second.path, hit);
  const cursorPick = platformPick(rails, { x: (hit.x + other.x) / 2, y: (hit.y + other.y) / 2 }, 'island');
  assert.deepEqual(cursorPick && [cursorPick.first.id, cursorPick.second?.id].sort(), data.tracks.slice().sort(),
    'the normal island cursor must identify the two intended hosts');
  const pick = { first, second, hit, side: Math.sign(other.lateral) };
  const plan = previewPlatformPlan(project, pick, data.options, interval, rails);
  assert.ok(plan?.points, plan?.blocked);
  assert.ok(!plan.sideFallback, 'both tracks are movable: solve their island before considering an exterior side');
  assert.deepEqual(plan.request.tracks, data.tracks);
  assert.ok(plan.changes.every(change => data.tracks.includes(change.id)), 'a new independent station must not recompute the distant rail bank');
  const platform = applyPlatformPlan(project, plan);
  for (const [id, points] of untouched) assert.deepEqual(trackPoints(project, id), points, `unrelated object ${id}`);
  assert.equal(platform.extensions.railwayPlatform.mode, 'island');
  assert.deepEqual(platform.extensions.railwayPlatform.tracks, data.tracks);
  assert.deepEqual(trackPoints(project, platform.id), plan.points);
  const metrics = surfaceMetrics(project, platform);
  assert.ok(metrics.minWidth >= 6 - 1e-5 && metrics.maxWidth <= 12 + 1e-5, JSON.stringify(metrics));
  for (const edge of metrics.clearance) assert.ok(edge.min >= 1.65 && edge.max < 2.2, JSON.stringify(metrics));
});

test('the saved Jintong corridor still creates an island with both hosts locked', () => {
  const project = savedFixture('platform-current-nov18-island');
  const data = project.extensions.stationReexecution.island;
  const before = project.features.map(({ id }) => [id, trackPoints(project, id)]);
  for (const rail of project.features.filter(f => data.tracks.includes(f.id))) rail.extensions.platformLocked = true;
  const rails = platformHostRails(project);
  const first = rails.find(r => r.id === data.tracks[0]);
  const interval = { start: data.start * first.path.length, end: data.end * first.path.length };
  const pick = explicitPick(rails, data.tracks, (interval.start + interval.end) / 2);
  const plan = previewPlatformPlan(project, pick, { ...data.options, width: 40, maxWidth: 40 }, interval, rails);
  assert.ok(plan?.points);
  const platform = applyPlatformPlan(project, plan);
  assert.equal(platform.extensions.railwayPlatform.mode, 'island');
  assert.deepEqual(platform.extensions.railwayPlatform.tracks, data.tracks);
  for (const [id, points] of before) assert.deepEqual(trackPoints(project, id), points);
  for (const edge of surfaceMetrics(project, platform).clearance) assert.ok(edge.min >= data.options.clearance - 1e-6);
});

test('the Worker context preserves existing station leads and chooses the same joint solution as the complete project', () => {
  const project = savedFixture('platform-current-whole-bank');
  const feature = project.features.find(f => f.id === 'd014eedc-237e-4974-84ed-7eed65cbd13e');
  const data = structuredClone(feature.extensions.railwayPlatform);
  removeFeature(project, feature.id);
  const rails = platformHostRails(project);
  const pick = explicitPick(rails, data.tracks, data.center[Math.floor(data.center.length / 2)]);
  const complete = previewPlatformPlan(project, pick, data.options, null, rails);
  const context = structuredClone(planningContext(project, rails, project.features.filter(f => f.extensions?.railwayPlatform)));
  const workerPick = { ...pick, first: context.rails.find(r => r.id === pick.first.id), second: context.rails.find(r => r.id === pick.second.id) };
  const worker = previewPlatformPlan(context.project, workerPick, data.options, null, context.rails);
  assert.ok(complete?.points && worker?.points);
  assert.deepEqual(worker.points, complete.points, 'Worker serialization must not change the platform solve');
  assert.deepEqual(worker.changes.map(({ id, points }) => ({ id, points })), complete.changes.map(({ id, points }) => ({ id, points })),
    'Worker serialization must not lose joint railway constraints');
});
