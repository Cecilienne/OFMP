import fs from 'node:fs';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { savedFixture, trackPoints, surfaceMetrics, explicitPick } from '../../tests/helpers/platform-complex.mjs';
import { savedEndpointEdit } from '../../tests/helpers/platform-conflict-chain.mjs';
import { commitPlatformEdit, platformHostRails, previewPlatformPlan, applyPlatformPlan } from '../../src/editor/model/platforms.js';
import { measuredPath, pathHit, pathPose } from '../../src/editor/geometry/alignment/turnout.js';

const input = process.argv[2];
const project = input ? JSON.parse(fs.readFileSync(input)) : savedFixture('platform-current-nov18-remote');
project.extensions.stationReexecution = savedFixture('platform-current-nov18-remote').extensions.stationReexecution;
const before = structuredClone(project), start = performance.now();
const creating = process.argv.includes('--create');
let feature, edit;
if (creating) {
  const saved = savedFixture('platform-current-nov18-remote');
  const data = saved.features.find(f => f.id === saved.extensions.stationReexecution.platformEdit.id).extensions.railwayPlatform;
  const rails = platformHostRails(project), first = rails.find(rail => rail.id === data.tracks[0]);
  const baseline = project.extensions.platformLayout.bases[first.id];
  const base = baseline ? measuredPath(baseline.nodes) : first.path;
  const stations = [data.constraint.start, data.constraint.end].map(fraction => pathHit(first.path, pathPose(base, fraction * base.length)).station);
  const plan = previewPlatformPlan(project, explicitPick(rails, data.tracks, (stations[0] + stations[1]) / 2),
    data.options, { start: stations[0], end: stations[1] }, rails);
  assert.ok(plan?.points && !plan.sideFallback);
  edit = { surface: plan, changes: plan.changes, plan };
} else ({ feature, edit } = savedEndpointEdit(project));
const previewMs = performance.now() - start;
assert.ok(edit?.surface);
const anchors = new Map(before.features.filter(f => f.spans?.length).map(f => [f.id,
  new Map(f.spans.flatMap(span => [span.from, span.to]).map(id => [id, before.nodes[id]])),
]));
const commit = performance.now();
if (creating) feature = applyPlatformPlan(project, edit.plan);
else assert.equal(commitPlatformEdit(project, feature, edit), true);
const commitMs = performance.now() - commit, center = measuredPath(edit.surface.center);
const changed = [], oldById = new Map(before.features.map(f => [f.id, f]));
for (const f of project.features) {
  const old = oldById.get(f.id);
  if (!old) { changed.push(f.id); continue; }
  if (JSON.stringify(f) !== JSON.stringify(old) || JSON.stringify(trackPoints(project, f.id)) !== JSON.stringify(trackPoints(before, f.id))) changed.push(f.id);
}
assert.deepEqual(changed.slice().sort(), [feature.id, ...feature.extensions.railwayPlatform.tracks].sort());
const remote = feature.extensions.railwayPlatform.tracks.map(id => {
  const path = measuredPath(trackPoints(project, id));
  const points = trackPoints(before, id).filter(q => pathHit(center, q).d > 1500);
  const error = Math.max(...points.map(q => pathHit(path, q).d));
  assert.ok(error < 1e-7);
  const oldRail = before.features.find(f => f.id === id), newRail = project.features.find(f => f.id === id);
  for (const node of oldRail.nodes.filter(node => pathHit(center, before.nodes[node]).d > 1500)) {
    assert.ok(newRail.nodes.includes(node));
    assert.deepEqual(project.nodes[node], before.nodes[node]);
  }
  return { id, points: points.length, maximumError: error };
});
for (const change of edit.changes) for (const [id, old] of anchors.get(change.id) || []) {
  const nearest = pathHit(measuredPath(change.points), old), actual = project.nodes[id];
  assert.ok(Math.hypot(nearest.x - actual.x, nearest.y - actual.y) < 1e-7);
}
const output = new URL('../../.desktop-test/platform-locality/', import.meta.url);
fs.mkdirSync(output, { recursive: true });
const ids = new Set(savedFixture('platform-current-nov18-remote').features.map(f => f.id));
for (const [name, p] of [['before', before], ['fixed', project]]) {
  const scene = { ...p, features: p.features.filter(f => ids.has(f.id) || f.id === feature.id) };
  fs.writeFileSync(new URL((creating ? 'create-' : '') + name + '.json', output), JSON.stringify(scene));
}
const metrics = { objects: project.features.length, previewMs, commitMs, changed, remote, clearance: surfaceMetrics(project, feature) };
fs.writeFileSync(new URL((creating ? 'create-' : '') + 'metrics.json', output), JSON.stringify(metrics, null, 2));
console.log(JSON.stringify(metrics, null, 2));
