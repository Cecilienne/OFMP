import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { referenceAxes, referencePoint, referenceLocal, referenceMatrix, referenceTransform,
  referenceCorners, referenceHandles, referenceHandleHit, dragReference, REFERENCE_HANDLES } from "../../src/editor/geometry/reference-transform.js";
import { referenceMarkup } from "../../src/editor/render/reference.js";
import { HistoryCodec } from "../../src/editor/state/history-codec.js";
import { fitCanvasToContent } from "../../src/editor/ui/project-settings.js";
globalThis.crypto ??= webcrypto;
const close = (a,b) => assert.ok(Math.abs(a-b) < 1e-7, `${a} ≠ ${b}`);
const pointClose = (a,b) => { close(a.x,b.x); close(a.y,b.y); };
const base = { x:70,y:90,width:140,height:100,rotation:37,shearX:25,shearY:19 };

test('painting and inverse picking agree for rotation, two shears and both flips', () => {
  for (const flipX of [false,true]) for (const flipY of [false,true]) {
    const ref = {...base,flipX,flipY}, m = referenceAxes(ref);
    close(Math.abs(m.a*m.d-m.b*m.c),1);
    for (const point of [{x:0,y:0},{x:-50,y:30},{x:70,y:-50}])
      pointClose(referenceLocal(ref,referencePoint(ref,point.x,point.y)),point);
    const inside = referencePoint(ref,0,0), outside = referencePoint(ref,100,70);
    assert.equal(referenceHandleHit(ref,inside,2,false),'move');
    assert.equal(referenceHandleHit(ref,outside,2,false),null);
    assert.ok(referenceMarkup({...ref,opacity:1},'data:image/png;base64,AA==').includes(referenceMatrix(ref)));
  }
});

test('all eight screen-sized arrow handles and rotation handle can be picked after affine changes', () => {
  for (const scale of [.1,1,8]) {
    const ref = {...base,width:1400,height:1000,flipX:true};
    const handles = referenceHandles(ref,scale);
    assert.equal(handles.length,9);
    for (const handle of handles) assert.equal(referenceHandleHit(ref,handle,scale),handle.name);
    const top = referencePoint(ref,0,-ref.height/2);
    close(Math.hypot(top.x-handles.at(-1).x,top.y-handles.at(-1).y)*scale,32);
  }
});

test('resizing every edge/corner preserves its opposite anchor including flips and shears', () => {
  for (const flipX of [false,true]) for (const [name,hx,hy] of REFERENCE_HANDLES) {
    const initial = {...base,flipX}, after={...initial};
    const down = referencePoint(initial,hx*initial.width/2,hy*initial.height/2);
    const up = referencePoint(initial,hx*(initial.width/2+40),hy*(initial.height/2+20));
    const anchor = referencePoint(initial,-hx*initial.width/2,-hy*initial.height/2);
    dragReference(after,referenceTransform(initial),name,down,up);
    pointClose(referencePoint(after,-hx*after.width/2,-hy*after.height/2),anchor);
    close(after.width,initial.width+(hx?40:0)); close(after.height,initial.height+(hy?20:0));
  }
});

test('corner aspect lock and rotation preserve center/anchor; the angle does not jump at ±180°', () => {
  const after={...base}, initial=referenceTransform(base);
  const down=referencePoint(base,70,50), up=referencePoint(base,110,55);
  dragReference(after,initial,'se',down,up,{keepAspect:true});
  close(after.width/after.height,base.width/base.height);
  pointClose(referencePoint(after,-after.width/2,-after.height/2),referencePoint(base,-70,-50));
  const center=referencePoint(base,0,0);
  const anglePoint=angle=>({x:center.x+100*Math.cos(angle*Math.PI/180),y:center.y+100*Math.sin(angle*Math.PI/180)});
  dragReference(after,initial,'rotate',anglePoint(179),anglePoint(-179));
  close(after.rotation,39);
});

test('horizontal/vertical flip twice restores the exact transformed corners', () => {
  const ref={...base}, original=referenceCorners(ref);
  ref.flipX=true;
  pointClose(referencePoint(ref,70,50),referencePoint(base,-70,50));
  ref.flipX=false; ref.flipY=true;
  pointClose(referencePoint(ref,70,50),referencePoint(base,70,-50));
  ref.flipY=false;
  referenceCorners(ref).forEach((point,i)=>pointClose(point,original[i]));
});

test('compact SVG undo snapshots retain geometry when only shear/flip changes', () => {
  const ref = {...base,id:'image'}, feature = {id:'source',nodes:['a','b'],extensions:{svgSource:{refId:'image'}}};
  const p = {references:[ref],features:[feature],nodes:{a:{x:70,y:90},b:{x:100,y:120}},relations:[]};
  const codec = new HistoryCodec(), original = codec.capture(p);
  ref.shearX=40; p.nodes.a={x:40,y:90}; p.nodes.b={x:130,y:120};
  const sheared=codec.capture(p);
  ref.flipX=true; p.nodes.a={x:170,y:90}; p.nodes.b={x:80,y:120};
  const flipped=codec.capture(p);
  assert.notDeepEqual(codec.restore(original).nodes,codec.restore(sheared).nodes);
  assert.notDeepEqual(codec.restore(sheared).nodes,codec.restore(flipped).nodes);
  assert.deepEqual(codec.restore(sheared).nodes,{a:{x:40,y:90},b:{x:130,y:120}});
});

test('fit canvas includes the actual sheared/reflected corners', () => {
  const p={features:[],nodes:{},relations:[],references:[{...base,flipX:true}],extent:{width:100,height:100}};
  fitCanvasToContent(p,20);
  for (const q of referenceCorners(p.references[0])) {
    assert.ok(q.x >= 20-1e-7 && q.y >= 20-1e-7);
    assert.ok(q.x <= p.extent.width-20+1e-7 && q.y <= p.extent.height-20+1e-7);
  }
});
