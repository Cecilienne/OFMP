import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { platformHostRails, previewPlatformPlan, applyPlatformPlan, platformDragGuide, platformEdit, commitPlatformEdit, syncPlatforms } from '../../src/editor/model/platforms.js';
import { validateProject } from '../../src/editor/model/model.js';
import { pathPose } from '../../src/editor/geometry/alignment/turnout.js';
import { transverseHit } from '../../src/editor/geometry/alignment/platform.js';
import { savedFixture, surfaceMetrics, trackPoints } from '../helpers/platform-complex.mjs';

for (const shift of [0, -3, -1, 1, 3, 10]) test(`latest saved island and endpoint shift ${shift}m fit both railway faces without rebuilding distant stations`, () => {
  const project=savedFixture('platform-current-nov19-floating-island'),data=project.extensions.stationReexecution.floatingIsland;
  const rails=platformHostRails(project),[first,second]=data.tracks.map(id=>rails.find(r=>r.id===id));
  const interval={start:data.start*first.path.length,end:data.end*first.path.length+shift};
  const hit=pathPose(first.path,(interval.start+interval.end)/2),cross=transverseHit(second.path,hit);
  const pick={first,second,side:Math.sign(cross.lateral),hit};
  const before=new Map(project.features.map(f=>[f.id,trackPoints(project,f.id)]));
  const plan=previewPlatformPlan(project,pick,data.options,interval,rails);
  assert.ok(plan?.points,plan?.blocked);
  assert.equal(plan.prepared?.independent,true,'locked shared tracks and unbound inherited lead samples must not trigger a full station-network solve');
  assert.deepEqual(plan.changes.map(c=>c.id).sort(),[
    'd67e9843-2f05-49d8-9203-d90e20da982d',
    '916c7e03-dfe1-4627-b6b4-77b5cf5d514d',
    'f5d126fb-08d6-46d2-b581-5ff1acfd188a',
  ].sort(),'only the three adjacent movable tracks participate');
  assert.ok(!plan.sideFallback,'the requested island is feasible with one movable host');
  assert.ok(plan.clearanceExcess<=.2,`the rails must fit the platform, excess clearance=${plan.clearanceExcess}`);
  const platform=applyPlatformPlan(project,plan),metrics=surfaceMetrics(project,platform);
  assert.equal(platform.extensions.railwayPlatform.mode,'island');
  for(const edge of metrics.clearance) assert.ok(edge.min>=1.65&&edge.max<=1.95,JSON.stringify(metrics));
  assert.ok(metrics.minWidth>=data.options.minWidth-.02&&metrics.maxWidth<=data.options.maxWidth+.02,JSON.stringify(metrics));
  assert.deepEqual(trackPoints(project,first.id),before.get(first.id),'locked host geometry');
  const changed=new Set(plan.changes.map(c=>c.id));
  for(const f of project.features.filter(f=>before.has(f.id)&&!changed.has(f.id))) assert.deepEqual(trackPoints(project,f.id),before.get(f.id),`unaffected object ${f.id}`);
});

test('dragging the new saved island stays local, commits its preview and survives reload', () => {
  const project = savedFixture('platform-current-nov19-floating-island');
  const data = project.extensions.stationReexecution.floatingIsland;
  let rails = platformHostRails(project);
  const [first, second] = data.tracks.map(id => rails.find(r => r.id === id));
  const interval = { start: data.start * first.path.length, end: data.end * first.path.length };
  const pick = { first, second, side: data.side, hit: pathPose(first.path, (interval.start + interval.end) / 2) };
  const feature = applyPlatformPlan(project, previewPlatformPlan(project, pick, data.options, interval, rails));
  const unrelated = new Map(project.features.filter(f => ![feature.id,
    'd67e9843-2f05-49d8-9203-d90e20da982d', '916c7e03-dfe1-4627-b6b4-77b5cf5d514d',
    'f5d126fb-08d6-46d2-b581-5ff1acfd188a'].includes(f.id)).map(f => [f.id, trackPoints(project, f.id)]));
  for (const shift of [1, 3, -3, 10, -10]) {
    rails = platformHostRails(project);
    const guide = platformDragGuide(project, feature, rails), q = feature.extensions.railwayPlatform.center.at(-1);
    const edit = platformEdit(project, feature, {
      kind: 'end', index: 1, q, guide, originStation: guide(q).baseStation - shift,
    }, rails);
    assert.ok(edit?.surface);
    assert.equal(edit.prepared?.independent, true);
    assert.ok(edit.surface.clearanceExcess <= .2);
    assert.equal(commitPlatformEdit(project, feature, edit), true);
    assert.deepEqual(trackPoints(project, feature.id), edit.surface.points, 'committed platform equals its preview');
    const metrics = surfaceMetrics(project, feature);
    assert.ok(metrics.clearance.every(edge => edge.min >= 1.65 && edge.max <= 1.95), JSON.stringify(metrics));
    for (const [id, points] of unrelated) assert.deepEqual(trackPoints(project, id), points, `unrelated object ${id}`);
  }
  const loaded = validateProject(structuredClone(project));
  syncPlatforms(loaded, { settle: true });
  for (const f of project.features) assert.deepEqual(trackPoints(loaded, f.id), trackPoints(project, f.id), `reload geometry ${f.id}`);
});

test('editing the actually saved faulty island ignores polluted affected lists and stays local', () => {
  const project = savedFixture('platform-current-nov19-floating-island');
  const delta = JSON.parse(fs.readFileSync(new URL('../fixtures/platform-current-nov19-floating-island-generated.json', import.meta.url)));
  const updates = new Map(delta.features.map(feature => [feature.id, feature]));
  project.features = project.features.map(feature => updates.get(feature.id) || feature);
  for (const feature of delta.features) if (!project.features.some(old => old.id === feature.id)) project.features.push(feature);
  Object.assign(project.nodes, delta.nodes);
  project.extensions.platformLayout = delta.platformLayout;
  const feature = project.features.find(feature => feature.id === '16e0ab3e-b0e1-4215-af8b-7a7f66d5658c');
  assert.ok(surfaceMetrics(project, feature).clearance.some(edge => edge.max > 7), 'fixture is the real detached result, not a newly generated good station');
  const changed = new Set([feature.id, 'd67e9843-2f05-49d8-9203-d90e20da982d',
    '916c7e03-dfe1-4627-b6b4-77b5cf5d514d', 'f5d126fb-08d6-46d2-b581-5ff1acfd188a']);
  const unrelated = new Map(project.features.filter(feature => !changed.has(feature.id)).map(feature => [feature.id, trackPoints(project, feature.id)]));
  for (const shift of [1, 3, 10]) {
    const rails = platformHostRails(project), guide = platformDragGuide(project, feature, rails);
    const q = feature.extensions.railwayPlatform.center.at(-1);
    const edit = platformEdit(project, feature, { kind: 'end', index: 1, q, guide,
      originStation: guide(q).baseStation - shift }, rails);
    assert.ok(edit?.surface);
    assert.equal(edit.prepared?.independent, true, 'affected entries are not ownership of a movable host');
    assert.ok(edit.changes.every(change => changed.has(change.id)), 'no distant station is rebuilt');
    assert.equal(commitPlatformEdit(project, feature, edit), true);
    assert.deepEqual(trackPoints(project, feature.id), edit.surface.points);
    const metrics = surfaceMetrics(project, feature);
    assert.ok(metrics.clearance.every(edge => edge.min >= 1.65 && edge.max <= 1.95), JSON.stringify(metrics));
    for (const [id, points] of unrelated) assert.deepEqual(trackPoints(project, id), points, `unrelated object ${id}`);
  }
  const loaded = validateProject(structuredClone(project));
  syncPlatforms(loaded, { settle: true });
  for (const feature of project.features) assert.deepEqual(trackPoints(loaded, feature.id), trackPoints(project, feature.id));
});
