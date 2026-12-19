import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { webcrypto } from 'node:crypto';
import { platformRails, previewPlatformPlan, applyPlatformPlan } from '../../src/editor/model/platforms.js';
import { platformPick } from '../../src/editor/geometry/alignment/platform.js';
import { measuredPath, pathHit, pathPose } from '../../src/editor/geometry/alignment/turnout.js';

globalThis.crypto ??= webcrypto;

const fixture = JSON.parse(fs.readFileSync(new URL('../fixtures/platform-current-railbank.json', import.meta.url)));
const lockedId = 'ac04b7de-2751-41e2-948b-ae69abf05ad0';
const movingId = '64b095ea-e404-485a-b29a-7d6b146709b7';

test('replaying the latest rail-bank platform operation chooses the local fallback', () => {
  const project = structuredClone(fixture);
  const rails = platformRails(project);
  const primary = rails.find((rail) => rail.id === lockedId);
  const pick = platformPick(rails, pathPose(primary.path, 580), 'island', 65);
  assert.deepEqual([pick.first.id, pick.second.id], [movingId, lockedId]);
  const options = {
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
  assert.ok(plan?.points?.length >= 4, plan?.blocked || 'the saved operation should produce a preview');
  const change = plan.changes.find((entry) => entry.id === movingId);
  assert.ok(change);
  assert.ok(change.local.to - change.local.from < 1000,
    `fallback must remain local to the station, got ${change.local.to - change.local.from}m`);

  applyPlatformPlan(project, plan);
  const platform = project.features.at(-1);
  const data = platform.extensions.railwayPlatform;
  const distances = data.center.flatMap((point) => data.tracks.map((id) => {
    const rail = project.features.find((feature) => feature.id === id);
    return pathHit(measuredPath(rail.nodes.map((node) => project.nodes[node])), point).d;
  }));
  assert.ok(Math.max(...distances) < 20,
    `the generated platform must stay beside its tracks, got ${Math.max(...distances)}m`);
});
