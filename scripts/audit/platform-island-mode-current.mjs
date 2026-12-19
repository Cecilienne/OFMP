import fs from 'node:fs';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { platformHostRails, previewPlatformPlan, applyPlatformPlan } from '../../src/editor/model/platforms.js';
import { pathPose } from '../../src/editor/geometry/alignment/turnout.js';
import { transverseHit } from '../../src/editor/geometry/alignment/platform.js';
import { savedFixture, trackPoints, surfaceMetrics } from '../../tests/helpers/platform-complex.mjs';

const fixture = savedFixture('platform-current-nov18-island');
const data = fixture.extensions.stationReexecution.island;
const project = process.argv[2] ? JSON.parse(fs.readFileSync(process.argv[2])) : fixture;
const before = structuredClone(project), rails = platformHostRails(project);
const [first, second] = data.tracks.map(id => rails.find(r => r.id === id));
const interval = { start: data.start * first.path.length, end: data.end * first.path.length };
const hit = pathPose(first.path, (interval.start + interval.end) / 2);
const pick = { first, second, hit, side: Math.sign(transverseHit(second.path, hit).lateral) };
let start = performance.now();
const plan = previewPlatformPlan(project, pick, data.options, interval, rails), previewMs = performance.now() - start;
assert.ok(plan?.points && !plan.sideFallback);
assert.deepEqual(plan.request.tracks, data.tracks);
start = performance.now(); const feature = applyPlatformPlan(project, plan), commitMs = performance.now() - start;
const oldById = new Map(before.features.map(f => [f.id, f]));
const changed = project.features.filter(f => {
  const old = oldById.get(f.id);
  return old && (JSON.stringify(f) !== JSON.stringify(old) || JSON.stringify(trackPoints(project, f.id)) !== JSON.stringify(trackPoints(before, f.id)));
}).map(f => f.id);
assert.deepEqual(changed.sort(), data.tracks.slice().sort(), 'only the two new hosts may change');
const output = new URL('../../.desktop-test/platform-conflict-chain/', import.meta.url);
const metrics = { objects: project.features.length, previewMs, commitMs, changed, mode: feature.extensions.railwayPlatform.mode, ...surfaceMetrics(project, feature) };
fs.writeFileSync(new URL('island-metrics.json', output), JSON.stringify(metrics, null, 2));
// Keep the scene small even when the audit operates on the full project.
const relevant = new Set(fixture.features.map(f => f.id)); relevant.add(feature.id);
for (const [name, p] of [['island-before', before], ['island-fixed', project]]) {
  p.features = p.features.filter(f => relevant.has(f.id));
  const used = new Set(p.features.flatMap(f => f.nodes));
  p.nodes = Object.fromEntries([...used].map(id => [id, p.nodes[id]]));
  fs.writeFileSync(new URL(name + '.json', output), JSON.stringify({ project: p, focus: plan.points }));
}
console.log(JSON.stringify(metrics, null, 2));
