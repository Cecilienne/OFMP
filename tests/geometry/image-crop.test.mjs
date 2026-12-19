import test from 'node:test';
import assert from 'node:assert/strict';
import { applyReferenceCrop, cropFrame, dragCrop } from "../../src/editor/geometry/image-crop.js";
import { referencePoint } from "../../src/editor/geometry/reference-transform.js";

const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);
test('crop preserves image placement under rotation, shear and reflection; repeated crops compose',()=>{
  const r={x:10,y:20,width:200,height:100,rotation:31,shearX:12,shearY:-8,flipX:true};
  const old=structuredClone(r), box={left:.2,top:.1,right:.8,bottom:.9};
  const point=referencePoint(old,-100+200*.2,-50+100*.1);
  applyReferenceCrop(r,box);
  const corner=referencePoint(r,-r.width/2,-r.height/2);
  near(point.x,corner.x);near(point.y,corner.y);
  assert.deepEqual(r.crop,{x:.2,y:.1,w:.6000000000000001,h:.8});
  applyReferenceCrop(r,{left:0,top:.5,right:1,bottom:1});
  near(r.crop.y,.5);near(r.crop.h,.4);near(r.width,120);near(r.height,40);
});
test('crop drag clamps edges, supports moving frame, and cannot invert',()=>{
  const ref={x:0,y:0,width:200,height:100};
  const b={left:.2,top:.2,right:.8,bottom:.8};
  const q=dragCrop(ref,b,'w',{x:40,y:50},{x:500,y:50});
  assert.ok(q.left<q.right);assert.ok(q.left>=0);
  const moved=dragCrop(ref,b,'move',{x:100,y:50},{x:1000,y:-500});
  near(moved.right,1);near(moved.top,0);near(moved.right-moved.left,.6);
  near(cropFrame(ref,b).width,120);
});
