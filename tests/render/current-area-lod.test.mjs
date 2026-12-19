import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
globalThis.crypto ??= webcrypto;
import {createProject,addFeature} from "../../src/editor/model/model.js";
import {drawing} from "../../src/editor/render/render.js";
import {waterSurfaceLayout,containsWaterSurface,oceanSurface} from "../../src/editor/geometry/water-surfaces.js";
import {pointInPolygon} from "../../src/editor/geometry/line-math.js";
import {booleanPreview,applyAreaResult} from "../../src/editor/geometry/area-operations.js";
import {connectPaths} from "../../src/editor/geometry/connect-paths.js";
import {setWholeStructure} from "../../src/editor/geometry/structures.js";
import {openPolygon} from "../../src/editor/geometry/object-edit.js";
const pts=(pairs)=>pairs.map(([x,y])=>({x,y}));
function project(){const p=createProject();p.extensions.display={...p.extensions.display,lodEnabled:false};return p;}
for(const zoom of [10,12,14,16]) test(`open face has closed fill at z${zoom}, editing gap remains`,()=>{
  const p=project(), f=addFeature(p,'water',pts([[0,0],[200,0],[200,20],[0,20]]));f.openPath=true;
  const layout=waterSurfaceLayout(p);
  assert.equal(containsWaterSurface(layout,f,{x:100,y:10}),true);
  assert.match(drawing(p,{scale:2**zoom/156543.033928,labels:false}),new RegExp(`data-id="${f.id}"[^>]*d="[^"]*Z"[^>]*fill="#`));
  assert.equal(f.openPath,true);
});
for(const coincident of [false,true]) test(`joining an open face closes it, coincident=${coincident}`,()=>{
  const p=project(), f=addFeature(p,'water',pts([[0,0],[100,0],[100,100],[0,100]]));
  f.openPath=true;
  if(coincident){p.nodes.end={...p.nodes[f.nodes[0]]};f.nodes.push('end');}
  const before=f.nodes.length;
  connectPaths(p,f,f,f.nodes[0],f.nodes.at(-1));
  assert.equal(f.openPath,false);
  assert.equal(f.nodes.length,before-Number(coincident));
  assert.notEqual(f.nodes[0],f.nodes.at(-1),'area closure is implicit, never a duplicate node');
});
test('closing a disconnected polygon clears its editing gaps',()=>{
  const p=project(),f=addFeature(p,'water',pts([[0,0],[100,0],[100,100],[0,100]]));
  openPolygon(p,f,f.nodes[1]);
  connectPaths(p,f,f,f.nodes[0],f.nodes.at(-1));
  assert.equal(f.openPath,false);assert.deepEqual(f.extensions.boundaryGaps,[]);
  assert.equal(f.nodes.length,4);
});
test('open face boolean result is a normal closed area',()=>{
  const p=project(),a=addFeature(p,'water',pts([[0,0],[100,0],[100,100],[0,100]])),b=addFeature(p,'water',pts([[50,0],[150,0],[150,100],[50,100]]));
  a.openPath=true;a.extensions.boundaryGaps=[[a.nodes[0],a.nodes.at(-1)]];
  const result=booleanPreview(p,[a.id,b.id],'union');
  const [out]=applyAreaResult(p,[a.id,b.id],result);
  assert.notEqual(out.openPath,true);assert.equal(out.extensions?.boundaryGaps?.length||0,0);
});
test('land over the background ocean keeps its nested lake visible', () => {
  const p = project();
  addFeature(p, 'island', pts([[100,100],[400,100],[400,400],[100,400]]));
  const lake = addFeature(p, 'water', pts([[180,180],[250,180],[250,250],[180,250]]));
  const layout = waterSurfaceLayout(p), insideLake = {x:200,y:200};
  assert.ok(containsWaterSurface(layout, lake, insideLake));
  assert.ok(!oceanSurface(p, layout).some(rings => pointInPolygon(insideLake, rings[0]) &&
    !rings.slice(1).some(ring => pointInPolygon(insideLake, ring))));
});
for(const zoom of [10,12,14,16]) test(`physical planes survive detail LOD at z${zoom}`,()=>{
  const p=project();
  for(const structure of ['bridge','ground','tunnel']){
    const f=addFeature(p,'primary',pts([[0,0],[1000,0]]),{extensions:{smartRoad:{enabled:false}}});
    setWholeStructure(f,structure);
  }
  const svg=drawing(p,{scale:2**zoom/156543.033928,labels:false});
  const bands=[...svg.matchAll(/data-structure-layer="([^"]+)"/g)].map(m=>m[1]);
  assert.deepEqual(bands,['tunnel','ground','bridge']);
});
