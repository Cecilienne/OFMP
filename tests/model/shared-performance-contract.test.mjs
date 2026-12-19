import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
globalThis.crypto??=webcrypto;
import {createProject,addFeature} from '../../src/editor/model/model.js';
import {findSnap} from '../../src/editor/geometry/geometry.js';
import {edgeSnap} from '../../src/editor/geometry/edge-snap.js';
import {nodeWindow} from '../../src/editor/geometry/node-window.js';
import {FeatureSpatialIndex} from '../../src/editor/geometry/spatial-index.js';
import {layerMarkup} from '../../src/editor/ui/editor-ui.js';
import {planetParameters,projectCoordinate,planetExtent} from '../../src/planet/coordinates.js';

test('snap eligibility is evaluated per candidate feature, not again for every returned node or segment',()=>{
  const p=createProject(),f=addFeature(p,'primary',Array.from({length:1200},(_,i)=>({x:i,y:0})));
  let visits=0;
  const hit=findSnap(p,{x:600,y:1},{source:{category:'primary',level:0},tolerance:2000,filter:()=>{visits++;return true;}});
  assert.equal(hit.targetId,f.id);
  assert.ok(visits<8,'one path caused '+visits+' repeated eligibility checks');
});

test('edge snapping rejects incompatible paths before enumerating their segments',()=>{
  const p=createProject(),road=addFeature(p,'primary',[{x:0,y:0},{x:1200,y:0}]),
    rail=addFeature(p,'rail',Array.from({length:1200},(_,i)=>({x:i,y:4})));
  const window=nodeWindow(p,rail),original=window.segments.bind(window);let scans=0;
  window.segments=(box)=>{scans++;return original(box);};
  edgeSnap(p,{x:600,y:3},{category:'primary',geometry:'line',level:0,style:{widthM:4}},
    {enabled:true,tolerance:100,smart:true},'edge',1);
  assert.equal(scans,0,'incompatible railway geometry was traversed');
  assert.ok(road);
});

test('sidebar rendering normalizes settings once for all categories',()=>{
  const p=createProject();let reads=0;
  Object.defineProperty(p.extensions.display,'shortcuts',{get(){reads++;return {};},configurable:true});
  const html=layerMarkup(p,{active:'primary',hidden:new Set(),locked:new Set(),expanded:new Set(),query:'路'});
  assert.ok(html.includes('primary'));
  assert.ok(reads<8,'sidebar normalized shortcuts '+reads+' times');
});

test('projection reuses invariant planet dimensions and observes in-place parameter edits',()=>{
  const p=planetParameters({crs:'EPSG:3395'}),original=Math.log;let calls=0;
  Math.log=(value)=>{calls++;return original(value);};
  try {
    for(let i=0;i<100;i++)projectCoordinate(i,20,p);
    assert.ok(calls<=102,'constant north extent was recomputed '+calls+' times');
  } finally {Math.log=original;}
  const first=planetExtent(p);first.width=1;
  assert.notEqual(planetExtent(p).width,1,'callers still receive independent extent records');
  for(const [key,value] of [['radius',7000000],['flattening',0.1],['crs','EPSG:3857'],['editorProjection','north']]) {
    p[key]=value;
    assert.deepEqual(planetExtent(p),planetExtent({...p}),'cache ignores changed '+key);
  }
});

test('nearest node search preserves spatial traversal ties, exclusion and endpoint constraints',()=>{
  const p=createProject();
  const f=addFeature(p,'primary',Array.from({length:1200},(_,i)=>({x:i%40,y:Math.floor(i/40)})));
  addFeature(p,'primary',[{x:0,y:0},{x:39,y:29}]);
  const index=new FeatureSpatialIndex(p,p.features);
  assert.equal(typeof index.nearestNode,'function');
  for(let i=0;i<100;i++) {
    const point={x:(i*13)%41,y:(i*7)%31},exclude=i%3?null:f.nodes[i],radius=50;
    const visible=index.query(index.nodes,{x:point.x-radius,y:point.y-radius,x2:point.x+radius,y2:point.y+radius});
    let expected=null,best=radius;
    for(const item of visible) {if(item.id===exclude)continue;const d=Math.hypot(item.q.x-point.x,item.q.y-point.y);if(d<best){expected=item;best=d;}}
    const actual=index.nearestNode(point,radius,()=>true,exclude);
    assert.equal(actual?.id,expected?.id);assert.equal(actual?.f.id,expected?.f.id);
  }
  const window=nodeWindow(p,f),original=window.visible.bind(window);let visits=0;
  window.visible=(...args)=>{visits++;return original(...args);};
  findSnap(p,{x:10,y:10},{source:{category:'primary',level:0},tolerance:50});
  assert.equal(visits,0,'nearest snapping must not materialize every visible node');
});
