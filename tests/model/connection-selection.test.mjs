import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { createProject, addFeature } from '../../src/editor/model/model.js';
import { connectionSelection, materializeConnectionSelection } from '../../src/editor/geometry/connection-selection.js';
import { joinPreview, applyJoin, connectorPreview, addConnectors } from '../../src/editor/geometry/road-connections.js';
globalThis.crypto ??= webcrypto;
test('smart source selection expands once to all actual member paths without mutation', () => {
  const p = createProject(), source = addFeature(p, 'primary', [{ x: 0, y: 0 }, { x: 500, y: 0 }]);
  const before = JSON.stringify(p), all = connectionSelection(p, [source.id]);
  assert.equal(all.features.length, 2);
  assert.ok(all.features.every(f => f.extensions.smartPart.parent === source.id));
  const duplicate = connectionSelection(p, [source.id, all.features[0].id]);
  assert.equal(duplicate.features.length, 2);
  assert.equal(JSON.stringify(p), before);
});
test('joining a smart branch joins both carriageways and leaves the centreline intact', () => {
  const p = createProject(), path = [{ x: 500, y: 100 }, { x: 500, y: 700 }],
    base = addFeature(p, 'primary', path, { extensions: { smartRoad: { enabled: false } }, properties: { oneway: 'yes' } }),
    source = addFeature(p, 'primary', [{ x: 100, y: 400 }, { x: 500, y: 400, targetPath: path }]);
  const original = source.nodes.map(id => ({ id, ...p.nodes[id] }));
  const selection = connectionSelection(p, [base.id, source.id]);
  const options = { radius: 12, precision: 2 };
  assert.equal(joinPreview(selection.scene, selection.features, null, null, options).length, 2);
  const saved = materializeConnectionSelection(p, selection);
  const result = applyJoin(p, joinPreview(p, saved, null, null, options), options);
  assert.equal(result.length, 2);
  assert.ok(result.every(f => f.extensions.smartPart.parent === source.id));
  assert.deepEqual(source.nodes.map(id => ({ id, ...p.nodes[id] })), original);
});
test('channelizing two smart sources uses all four carriageways and ordinary connection code', () => {
  const p = createProject(), a = addFeature(p, 'primary', [{ x: 0, y: 250 }, { x: 500, y: 250 }]),
    b = addFeature(p, 'primary', [{ x: 250, y: 0 }, { x: 250, y: 500 }]);
  const selection = connectionSelection(p, [a.id, b.id]);
  assert.equal(selection.features.length, 4);
  const options = { radius: 12, precision: 2, category: 'primary_link', width: 5 };
  const preview = connectorPreview(selection.scene, selection.features, null, null, options);
  assert.equal(preview.length, 4);
  const saved = materializeConnectionSelection(p, selection);
  const result = addConnectors(p, connectorPreview(p, saved, null, null, options), options);
  assert.equal(result.length, 4);
});

test('a smart target includes its parallel members without blocking the valid T join', () => {
  const p=createProject(),base=addFeature(p,'primary',[{x:500,y:100},{x:500,y:700}]);
  const target=connectionSelection(p,[base.id]),member=target.features[0],
    x=target.scene.nodes[member.nodes[0]].x;
  const branch=addFeature(p,'primary',[{x:100,y:400},{x,y:400}],{
    extensions:{smartRoad:{enabled:false}},properties:{oneway:'yes'}});
  const selected=connectionSelection(p,[base.id,branch.id]);
  assert.equal(selected.features.length,3);
  const options={radius:12,precision:2};
  assert.equal(joinPreview(selected.scene,selected.features,null,null,options).length,1);
  const saved=materializeConnectionSelection(p,selected);
  assert.equal(applyJoin(p,joinPreview(p,saved,null,null,options),options).length,1);
});

test('one join transaction can apply multiple disjoint T groups', () => {
  const p=createProject();
  const roads=[];
  for(const x of [0,500]) {
    const extra={extensions:{smartRoad:{enabled:false}},properties:{oneway:'yes'}};
    roads.push(addFeature(p,'primary',[{x:x-100,y:0},{x:x+100,y:0}],extra));
    roads.push(addFeature(p,'primary',[{x,y:-100},{x,y:0}],extra));
  }
  const preview=joinPreview(p,roads,null,null,{radius:12,precision:2});
  assert.equal(preview.length,2);
  assert.equal(new Set(preview.map(v=>v.branch.id)).size,2);
  assert.equal(applyJoin(p,preview).length,2);
});
