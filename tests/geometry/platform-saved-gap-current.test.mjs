import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { createProject, addFeature } from '../../src/editor/model/model.js';
import { platformRails, previewPlatformPlan } from '../../src/editor/model/platforms.js';
import { measuredPath, pathHit, pathPose } from '../../src/editor/geometry/alignment/turnout.js';

test('saved latest island platform keeps both-track clearance after the movable rail is rebuilt', async () => {
  const fixture = JSON.parse(await readFile(new URL('../../test-fixtures/platform-gap-latest.json', import.meta.url)));
  const project = createProject();
  const ids = fixture.rails.map((rail) => addFeature(project, 'rail', rail.points, {
    extensions: rail.locked ? { platformLocked: true } : {},
  }).id);
  const rails = platformRails(project);
  const first = rails.find((rail) => rail.id === ids[0]);
  const second = rails.find((rail) => rail.id === ids[1]);
  const { constraint, options, side } = fixture.platform;
  const start = constraint.start * first.path.length;
  const end = constraint.end * first.path.length;
  const plan = previewPlatformPlan(project, {
    first,
    second,
    side,
    hit: pathPose(first.path, (start + end) / 2),
  }, options, { start, end }, rails);
  assert.ok(plan?.points, plan?.blocked);
  assert.equal(plan.sideFallback, undefined);
  assert.deepEqual(plan.request.tracks, ids);
  assert.ok(plan.changes.some((change) => change.id === ids[0]));

  const paths = new Map(rails.map((rail) => [rail.id, rail.path]));
  for (const change of plan.changes) paths.set(change.id, measuredPath(change.points));
  const rebuiltFirst = paths.get(ids[0]);
  const rebuiltSecond = paths.get(ids[1]);
  const distances = [];
  for (let i = 0; i < plan.points.length / 2; i++) {
    distances.push(
      pathHit(rebuiltFirst, plan.points[i]).d,
      pathHit(rebuiltSecond, plan.points.at(-1 - i)).d,
    );
  }
  assert.ok(Math.min(...distances) >= options.clearance - 1e-4,
    `minimum clearance ${Math.min(...distances)} < ${options.clearance}`);
  assert.ok(Math.min(...plan.width) >= options.minWidth - 1e-4);
  assert.ok(Math.max(...plan.width) >= options.maxWidth - 1e-4);
});
