import test from 'node:test';
import assert from 'node:assert/strict';
import { commitPlatformEdit } from '../../src/editor/model/platforms.js';
import { measuredPath, pathHit } from '../../src/editor/geometry/alignment/turnout.js';
import { savedFixture, trackPoints, surfaceMetrics } from '../helpers/platform-complex.mjs';
import { savedEndpointEdit } from '../helpers/platform-conflict-chain.mjs';

test('the latest saved endpoint drag leaves the two nonconflicting right-hand rails exactly unchanged',()=>{
  const project=savedFixture('platform-current-nov18-conflict');
  const ids=['a4187ff9-b7f2-4059-a40d-7191f0f4126e','919fecc1-83b8-4e84-be31-3d0dd30418de'];
  const before=ids.map(id=>trackPoints(project,id));
  const {feature,edit}=savedEndpointEdit(project);
  assert.ok(edit?.surface,'the same endpoint edit must remain feasible');
  assert.ok(ids.every(id=>!edit.changes.some(c=>c.id===id)),'nearness and old affected lists must not make a nonconflicting rail movable');
  assert.equal(commitPlatformEdit(project,feature,edit),true);
  ids.forEach((id,i)=>assert.deepEqual(trackPoints(project,id),before[i]));
});

test('the latest saved endpoint drag keeps its host nearby and attached instead of moving it 77m away',()=>{
  const project=savedFixture('platform-current-nov18-conflict');
  const id='aab96702-37f9-4230-8c59-8306582e6ee0',source=measuredPath(trackPoints(project,id));
  const {feature,edit}=savedEndpointEdit(project);
  assert.ok(edit?.surface);
  const moved=edit.changes.find(c=>c.id===id);
  assert.ok(moved,'the extended platform must still move the conflicting host');
  const displacement=Math.max(...moved.points.map(p=>pathHit(source,p).d));
  assert.ok(displacement<16,`local endpoint extension must not replace the existing bend with a distant alignment: ${displacement}m`);
  assert.equal(commitPlatformEdit(project,feature,edit),true);
  const metrics=surfaceMetrics(project,feature);
  assert.ok(metrics.minWidth>=6-1e-5&&metrics.maxWidth<=12+1e-5,JSON.stringify(metrics));
  for(const side of metrics.clearance)assert.ok(side.min>=1.65&&side.max<=2.7,JSON.stringify(metrics));
  assert.deepEqual(trackPoints(project,feature.id),edit.surface.points,'commit must use the very same preview');
});
