import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import fs from 'node:fs';
import { platformRails, previewPlatformPlan, applyPlatformPlan } from '../../src/editor/model/platforms.js';
import { platformPick } from '../../src/editor/geometry/alignment/platform.js';
import { pathHit, measuredPath } from '../../src/editor/geometry/alignment/turnout.js';
globalThis.crypto ??= webcrypto;
const fixture = JSON.parse(fs.readFileSync(new URL('../fixtures/platform-latest-reexecution.json', import.meta.url)));
const ids = {
  host: '2f70e17b-ec31-4478-8117-e14fa4c80907',
  first: 'f7c732e2-118b-41a3-82a3-971810153639',
  affected: ['2f70e17b-ec31-4478-8117-e14fa4c80907', 'fb536edb-f096-42af-a074-d7063eef4510', '93b95dad-f000-46ad-9b85-3d895f02a4ab'],
};
test('saved latest platform undo and re-execute keeps the unlocked rail local', () => {
  const project = structuredClone(fixture), rails = platformRails(project), evidence = fixture.extensions.platformReexecution;
  assert.ok(evidence.observedAfter.distance > evidence.maxReexecutedHostDistance, 'the saved post-operation state must reproduce the reported drift');
  const pick = platformPick(rails, evidence.query, 'island', 65);
  assert.deepEqual([pick.first.id, pick.second.id], [ids.first, ids.host]);
  const plan = previewPlatformPlan(project, pick, evidence.options, null, rails);
  assert.deepEqual(plan.changes.map((c) => c.id), evidence.observedAfter.affected);
  const changedHost = plan.changes.find((c) => c.id === ids.host);
  const distance = pathHit(measuredPath(changedHost.points), evidence.query).d;
  assert.ok(distance <= evidence.maxReexecutedHostDistance, `re-executed host drifted ${distance}m`);
  assert.ok(!plan.changes.some((c) => c.id === ids.first));
  applyPlatformPlan(project, plan);
  assert.ok(project.features.some((f) => f.category === 'platform_area'));
});
