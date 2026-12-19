import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto??=webcrypto;
import { createProject, addFeature } from "../../src/editor/model/model.js";
import { prepareAffineSelection, applyAffineSelection, rebaseAffineSelection } from "../../src/editor/geometry/affine-selection.js";
import { referenceLocal, referencePoint } from "../../src/editor/geometry/reference-transform.js";
import { nativeEditorStats, setNativeGeometryEnabled } from '../../src/geometry-native/index.mjs';
test('free transform shares image affine geometry; unselected shared nodes are isolated',()=>{
  const p=createProject();const a=addFeature(p,'primary',[{x:0,y:0},{x:100,y:0}]);
  const b=addFeature(p,'rail',[{x:100,y:100},{x:100,y:0}]);b.nodes[1]=a.nodes[1];
  const old=structuredClone(p.nodes[b.nodes[1]]),before={x:0,y:0,width:100,height:100};
  const after={x:20,y:30,width:200,height:50,rotation:25,shearX:12,shearY:8};
  const prepared=prepareAffineSelection(p,[a.id]);
  assert.notEqual(a.nodes[1],b.nodes[1]);
  applyAffineSelection(prepared,before,after);
  assert.deepEqual(p.nodes[b.nodes[1]],old);
  const local=referenceLocal(before,old),expected=referencePoint(after,local.x*2,local.y*.5);
  assert.ok(Math.hypot(p.nodes[a.nodes[1]].x-expected.x,p.nodes[a.nodes[1]].y-expected.y)<1e-8);
  applyAffineSelection(prepared,before,before);
  assert.equal(p.nodes[a.nodes[1]].x,100);assert.equal(p.nodes[a.nodes[1]].y,0);
});

test('native large-selection transforms match repeated JS transforms and rebase', () => {
  const project = createProject();
  const rail = addFeature(project, 'rail', Array.from({ length: 2700 }, (_, i) => ({ x: i, y: Math.cos(i / 11) * 14 })));
  const native = structuredClone(project);
  const a = prepareAffineSelection(project, [rail.id]);
  const b = prepareAffineSelection(native, [rail.id]);
  const before = { x: -5, y: -15, width: 2710, height: 30 };
  const start = nativeEditorStats.affine;
  for (const frame of [before, { ...before, width: 2100, height: 42, rotation: 18, shearX: 12 },
    { ...before, x: 37, y: 118, width: 1750, height: 60, rotation: -27, flipX: true }]) {
    setNativeGeometryEnabled(false);
    applyAffineSelection(a, before, frame);
    setNativeGeometryEnabled(true);
    applyAffineSelection(b, before, frame);
    assert.deepEqual(native.nodes, project.nodes);
  }
  rebaseAffineSelection(a);
  rebaseAffineSelection(b);
  setNativeGeometryEnabled(false);
  applyAffineSelection(a, before, { ...before, rotation: 34 });
  setNativeGeometryEnabled(true);
  applyAffineSelection(b, before, { ...before, rotation: 34 });
  assert.deepEqual(native.nodes, project.nodes);
  assert.equal(nativeEditorStats.affine, start + 4);
});
