import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject, addFeature } from '../../src/editor/model/model.js';
import { platformRails, previewPlatformPlan, applyPlatformPlan, syncPlatforms } from '../../src/editor/model/platforms.js';
import { PLATFORM_DEFAULTS } from '../../src/editor/geometry/alignment/platform.js';
import { pathPose, measuredPath, pathHit } from '../../src/editor/geometry/alignment/turnout.js';
import { savedFixture, explicitPick, trackPoints, surfaceMetrics } from '../helpers/platform-complex.mjs';

function createDense(tolerance, mode = 'island') {
  const project = createProject();
  const ids = [0,5,10].map(y => addFeature(project, 'rail', Array.from({length:1001}, (_,x)=>({x,y}))).id);
  const rails = platformRails(project), hit = pathPose(rails[0].path,500);
  const pick = { first: rails[0], second: mode === 'island' ? rails[1] : null, hit, side: 1 };
  const plan = previewPlatformPlan(project,pick,{...PLATFORM_DEFAULTS[mode],simplifyTolerance:tolerance},null,rails);
  const feature = applyPlatformPlan(project,plan);
  return {project,ids,plan,feature};
}
test('automatic simplification reduces both the platform and the newly generated rail vertices',()=>{
  const dense=createDense(0), simplified=createDense(.2);
  assert.ok(simplified.feature.nodes.length < dense.feature.nodes.length / 2);
  for(let i=0;i<3;i++){
    const a=trackPoints(dense.project,dense.ids[i]), b=trackPoints(simplified.project,simplified.ids[i]);
    assert.ok(b.length<a.length, 'the checkbox must also reduce affected railway vertices');
    const path=measuredPath(b);
    assert.ok(Math.max(...a.map(p=>pathHit(path,p).d))<.011);
  }
});
test('a side platform simplifies its outline while leaving every railway untouched',()=>{
  const {project,ids,feature}=createDense(.2,'side');
  assert.equal(feature.nodes.length,4);
  for(const id of ids)assert.equal(project.features.find(f=>f.id===id).nodes.length,1001);
});
test('a cloned Worker preview commits the saved terminal layout and retains its rail movement after reload',()=>{
  const project=savedFixture('platform-terminal-before-create'),data=project.extensions.stationReexecution.platform;
  const rails=platformRails(project), first=rails.find(r=>r.id===data.tracks[0]);
  const interval={start:data.constraint.start*first.path.length,end:data.constraint.end*first.path.length};
  const pick=explicitPick(rails,data.tracks,(interval.start+interval.end)/2);
  const plan=previewPlatformPlan(project,pick,{...data.options,simplifyTolerance:.2},interval,rails);
  const {first:a,second:b,...placement}=plan.pick;
  // Match the actual Worker wire format, including its omission of the old
  // `changes.points` field when a local alignment is present.
  const wire=structuredClone({...plan,pick:{...placement,first:a.id,second:b.id},
    changes:plan.changes.map(({id,local,points})=>({id,local:local||{points}}))});
  wire.pick={...wire.pick,first:a,second:b};
  const feature=applyPlatformPlan(project,wire);
  assert.deepEqual(trackPoints(project,feature.id),plan.points);
  for(const change of plan.changes){
    const actual=measuredPath(trackPoints(project,change.id));
    assert.ok(Math.max(...change.points.map(p=>pathHit(actual,p).d))<.011,
      `the committed rail must follow the preview: ${change.id}`);
  }
  const metrics=surfaceMetrics(project,feature);
  assert.ok(metrics.clearance.every(side=>side.min>=data.options.clearance-.05));
  const reloaded=JSON.parse(JSON.stringify(project));
  syncPlatforms(reloaded,{settle:true});
  for(const change of plan.changes)assert.deepEqual(trackPoints(reloaded,change.id),trackPoints(project,change.id));
});
