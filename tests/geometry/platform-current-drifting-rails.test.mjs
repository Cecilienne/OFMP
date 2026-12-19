import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { webcrypto } from 'node:crypto';
import { platformRails, previewPlatformPlan, applyPlatformPlan } from '../../src/editor/model/platforms.js';
import { platformPick, PLATFORM_DEFAULTS } from '../../src/editor/geometry/alignment/platform.js';
import { measuredPath, pathHit, pathPose } from '../../src/editor/geometry/alignment/turnout.js';

globalThis.crypto ??= webcrypto;

const fixture = JSON.parse(fs.readFileSync(new URL('../fixtures/platform-current-drifting-rails.json', import.meta.url)));
const lockedId = 'ac04b7de-2751-41e2-948b-ae69abf05ad0';
const movingId = '64b095ea-e404-485a-b29a-7d6b146709b7';

test('replaying the saved platform operation keeps the unlocked rail near the platform', () => {
  const project = structuredClone(fixture);
  const rails = platformRails(project);
  const primary = rails.find((rail) => rail.id === lockedId);
  const pick = platformPick(rails, pathPose(primary.path, 580), 'island', 65);
  assert.deepEqual([pick.first.id, pick.second.id], [movingId, lockedId]);

  const beforeLocked = project.features.find((feature) => feature.id === lockedId).nodes
    .map((id) => ({ ...project.nodes[id] }));
  const beforeMoving = new Map(project.features.find((feature) => feature.id === movingId).nodes
    .map((id) => [id, { ...project.nodes[id] }]));
  const options = {
    ...PLATFORM_DEFAULTS.island,
    length: 156.7532847746229,
    clearance: 1.7,
    width: 10,
    minWidth: 6,
    maxWidth: 12,
    bodyLength: 194.30618931627166,
    bodyShift: -21.61772847856173,
    shape: 'belly',
    radius: 1100,
    rate: 100,
    simplifyTolerance: 0.2,
    profileGap: 5,
  };
  const plan = previewPlatformPlan(project, pick, options, null, rails);
  assert.ok(plan?.points?.length >= 4, plan?.blocked || 'the saved platform operation should produce a preview');
  const change = plan.changes.find((entry) => entry.id === movingId);
  assert.ok(change, 'the unlocked rail should be the only rail changed by this operation');
  assert.ok(change.local.to - change.local.from < 1000,
    `the re-executed rail change must stay local, got ${change.local.to - change.local.from}m`);
  assert.ok(!plan.changes.some((entry) => entry.id === lockedId));

  applyPlatformPlan(project, plan);
  const platform = project.features.find((feature) => feature.category === 'platform_area');
  assert.ok(platform);
  const data = platform.extensions.railwayPlatform;
  const currentRails = new Map(project.features
    .filter((feature) => feature.id === lockedId || feature.id === movingId)
    .map((feature) => [feature.id, measuredPath(feature.nodes.map((id) => project.nodes[id]))]));
  const distances = data.center.flatMap((point) => [...currentRails.values()].map((path) => pathHit(path, point).d));
  assert.ok(Math.max(...distances) < 20, `platform center drifted from its rails: ${Math.max(...distances)}m`);

  const lockedAfter = project.features.find((feature) => feature.id === lockedId).nodes
    .map((id) => project.nodes[id]);
  assert.deepEqual(lockedAfter, beforeLocked, 'the locked rail must remain unchanged');
  const movingAfter = project.features.find((feature) => feature.id === movingId).nodes;
  const retainedMoves = movingAfter
    .filter((id) => beforeMoving.has(id))
    .map((id) => Math.hypot(project.nodes[id].x - beforeMoving.get(id).x, project.nodes[id].y - beforeMoving.get(id).y));
  assert.ok(Math.max(...retainedMoves) < 20, 'the unlocked rail should move only by the station clearance adjustment');
});
