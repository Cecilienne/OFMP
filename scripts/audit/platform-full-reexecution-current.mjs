import fs from 'node:fs';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { commitPlatformEdit } from '../../src/editor/model/platforms.js';
import { savedEndpointEdit } from '../../tests/helpers/platform-conflict-chain.mjs';
import { savedFixture, trackPoints, surfaceMetrics } from '../../tests/helpers/platform-complex.mjs';

const input = process.argv[2];
if (!input) throw Error('Pass the decoded project immediately before the reported endpoint edit');
const project = JSON.parse(fs.readFileSync(input)), before = structuredClone(project);
project.extensions.stationReexecution = savedFixture('platform-current-nov18-conflict').extensions.stationReexecution;
const start = performance.now(), { feature, edit } = savedEndpointEdit(project), previewMs = performance.now() - start;
assert.ok(edit?.surface);
const commitStart = performance.now();
assert.equal(commitPlatformEdit(project, feature, edit), true);
const commitMs = performance.now() - commitStart;
const changed = [];
for (const f of project.features) {
  const old = before.features.find(o => o.id === f.id);
  assert.ok(old);
  if (JSON.stringify(f) !== JSON.stringify(old) || JSON.stringify(trackPoints(project, f.id)) !== JSON.stringify(trackPoints(before, f.id))) changed.push(f.id);
}
assert.deepEqual(changed.sort(), ['7d5a4fe7-e3d2-494f-8f91-ca33b84c2cf2', 'aab96702-37f9-4230-8c59-8306582e6ee0'].sort(), 'only the edited platform and its conflicting host may change');
assert.deepEqual(trackPoints(project, feature.id), edit.surface.points);
const result = { objects: project.features.length, previewMs, commitMs, changed, clearance: surfaceMetrics(project, feature) };
fs.writeFileSync(new URL('../../.desktop-test/platform-conflict-chain/full-metrics.json', import.meta.url), JSON.stringify(result, null, 2));
fs.writeFileSync(input.replace(/\.json$/, '-fixed-copy.json'), JSON.stringify(project));
console.log(JSON.stringify(result, null, 2));
