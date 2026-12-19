import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { webcrypto } from 'node:crypto';
import { movePlatformEnd } from '../../src/editor/model/platforms.js';
import { measuredPath, pathHit } from '../../src/editor/geometry/alignment/turnout.js';

globalThis.crypto ??= webcrypto;
const fixture = JSON.parse(fs.readFileSync(new URL('../fixtures/platform-current-endpoint-reexecute.json', import.meta.url)));
const lockedId = 'ac04b7de-2751-41e2-948b-ae69abf05ad0';
const movingId = '64b095ea-e404-485a-b29a-7d6b146709b7';
const platformId = 'bb23e549-4a2d-4b11-ae0b-ec9313133bf2';

function railDistances(project, platform) {
  const data = platform.extensions.railwayPlatform;
  return data.center.flatMap((point) => data.tracks.map((id) => {
    const rail = project.features.find((feature) => feature.id === id);
    return pathHit(measuredPath(rail.nodes.map((node) => project.nodes[node])), point).d;
  }));
}

test('undoing and re-executing the saved endpoint edit repairs the floating platform locally', () => {
  const project = structuredClone(fixture);
  const platform = project.features.find((feature) => feature.id === platformId);
  assert.ok(Math.min(...railDistances(project, platform)) > 30, 'the saved state must reproduce the floating platform');
  const lockedRail = project.features.find((feature) => feature.id === lockedId);
  const lockedBefore = lockedRail.nodes.map((id) => ({ ...project.nodes[id] }));
  const movingBeforeCount = project.features.find((feature) => feature.id === movingId).nodes.length;

  const query = { ...platform.extensions.railwayPlatform.center[0], x: platform.extensions.railwayPlatform.center[0].x + 1 };
  assert.equal(movePlatformEnd(project, platform, 0, query), true);

  const distances = railDistances(project, platform);
  assert.ok(Math.max(...distances) < 20, `re-executed endpoint edit still leaves a floating platform: ${Math.max(...distances)}m`);
  assert.deepEqual(lockedRail.nodes.map((id) => project.nodes[id]), lockedBefore, 'the locked rail must not move');
  assert.equal(platform.extensions.platformLocked, true, 'the platform lock must survive the re-execution');
  const movingRail = project.features.find((feature) => feature.id === movingId);
  assert.ok(movingRail.nodes.length <= movingBeforeCount + 10, 'endpoint re-execution must not add a whole-line fit');
});
