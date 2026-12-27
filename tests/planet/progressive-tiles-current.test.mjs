import test from 'node:test';
import assert from 'node:assert/strict';
import { ProgressiveVectorTiles, obsoleteTile } from '../../src/planet/progressive-tiles.js';
import { createProject,addFeature } from '../../src/editor/model/model.js';
import { createPlanet } from '../../src/planet/project.js';
import { importMap,cropMap } from '../../src/planet/transfer.js';
import { webcrypto } from 'node:crypto';
import { referencePoint } from '../../src/editor/geometry/reference-transform.js';
import { referenceRasterFrame,imageUV } from '../../src/planet/raster-geography.js';
globalThis.crypto ??= webcrypto;
const flush=()=>new Promise(resolve=>setImmediate(resolve));

test('skip obsolete decodes without retry delays or losing demand on exact tile edges', async () => {
  const pending = [];
  const tiles = new ProgressiveVectorTiles({
    load: (tile, useful) => new Promise(resolve => pending.push({tile, useful, resolve})),
    show() {}, remove() {}, concurrency: 1,
  });
  const move = x => tiles.update({sourceKey:'map', box:{x, y:0, w:512, h:256}, scale:1});
  move(0);
  await flush();
  const old = pending.shift();
  move(2048);
  assert.equal(old.useful(), false);
  old.resolve(obsoleteTile);
  await flush();
  assert.ok(!tiles.entries.has(old.tile.key));
  for (let i = 0; i < 2; i++) {
    const current = pending.shift();
    assert.ok(current.useful());
    current.resolve({});
    await flush();
  }
  assert.equal(tiles.running, 0);
  move(0);
  await flush();
  assert.equal(pending[0].tile.key, old.tile.key);
  tiles.clear();
  assert.equal(pending[0].useful(), false);
  pending[0].resolve(obsoleteTile);
});

test('a half-rendered zoom level cannot double-paint translucent land over the fallback tiles', async () => {
  const pending = [], visible = new Set();
  const tiles = new ProgressiveVectorTiles({
    load: tile => new Promise(resolve => pending.push({ tile, resolve })),
    show: tile => visible.add(tile), hide: tile => visible.delete(tile), remove: tile => visible.delete(tile),
  });
  const box = { x: 0, y: 0, w: 480, h: 480 };
  tiles.update({ sourceKey: 'map', box, scale: 1 });
  await flush();
  pending.shift().resolve({});
  await flush();
  assert.equal(visible.size, 1);
  tiles.update({ sourceKey: 'map', box, scale: 2 });
  await flush();
  pending.shift().resolve({});
  await flush();
  assert.deepEqual([...visible].map(tile => tile.scale), [1]);
  while (pending.length) {
    pending.shift().resolve({});
    await flush();
  }
  assert.ok(visible.size > 1);
  assert.ok([...visible].every(tile => tile.scale === 2));
  tiles.clear();
});

test('continuous camera demand does not starve an already rendering tile',async()=>{
  const pending=[],shown=[],coverage=[];
  const tiles=new ProgressiveVectorTiles({load:tile=>new Promise(resolve=>pending.push({tile,resolve})),show:tile=>shown.push(tile.key),remove:()=>{},onCoverage:value=>coverage.push(value)});
  for(let i=0;i<20;i++){tiles.update({sourceKey:'same map',box:{x:i*2,y:0,w:900,h:600},scale:1});await flush();}
  assert.equal(pending.length,2,'camera motion restarted the render queue');
  const first=pending[0];first.resolve({});await flush();
  assert.ok(shown.includes(first.tile.key),'a completed tile waited for mouseup');
  tiles.clear();
});
test('source replacement disposes old work and an extreme horizon has bounded complete coverage',async()=>{
  const pending=[],shown=[];
  const tiles=new ProgressiveVectorTiles({load:tile=>new Promise(resolve=>pending.push({tile,resolve})),show:tile=>shown.push(tile),remove:()=>{}});
  tiles.update({sourceKey:'old',box:{x:0,y:0,w:1000,h:1000},scale:1});await flush();
  tiles.update({sourceKey:'new',box:{x:-1e9,y:-1e9,w:2e9,h:2e9},scale:1e5});
  assert.ok(tiles.wanted.length<=36);
  assert.ok(tiles.wanted.some(t=>t.box.x<=-1e9&&t.box.x+t.box.w>-1e9));
  let closed=false;pending[0].resolve({close(){closed=true;}});await flush();
  assert.equal(closed,true);assert.equal(shown.length,0);
  tiles.clear();
});
test('an unavailable tile cannot spin in an endless immediate retry loop',async()=>{
  let calls=0;const tiles=new ProgressiveVectorTiles({load:async()=>{calls++;return null;},show:()=>{},remove:()=>{}});
  tiles.update({sourceKey:'map',box:{x:0,y:0,w:100,h:100},scale:1});await flush();await flush();
  assert.equal(calls,1);tiles.clear();
});

test('temporary tile failures retry after backoff and failed offscreen entries stay bounded',async()=>{
  let now=0,calls=0;
  const tiles=new ProgressiveVectorTiles({now:()=>now,limit:4,load:async()=>{calls++;return calls===1?null:{};},show:()=>{},remove:()=>{}});
  const demand={sourceKey:'map',box:{x:0,y:0,w:100,h:100},scale:1};
  tiles.update(demand);await flush();await flush();assert.equal(calls,1);
  tiles.update(demand);await flush();assert.equal(calls,1);
  now=1000;tiles.update(demand);await flush();await flush();assert.equal(calls,2);assert.ok([...tiles.entries.values()][0].image);
  tiles.clear();
  const failures=new ProgressiveVectorTiles({limit:4,load:async()=>null,show:()=>{},remove:()=>{}});
  for(let i=0;i<18;i++){failures.update({...demand,box:{x:1024*i,y:0,w:100,h:100}});await flush();await flush();}
  assert.ok(failures.entries.size<=4);failures.clear();
});

test('affine SVG crops retain vector decorations, canonical source keys and world alignment',()=>{
  const p=createProject();p.extent={width:1000,height:600};
  const r={id:'affine',kind:'vector',x:300,y:200,width:100,height:60,rotation:38,shearX:17,flipX:true,opacity:1,
    svgMarkup:'<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" viewBox="20 10 1000 600"><path data-ofmp-source="p0" d="M20 10h1000v600z"/></svg>',
    data:'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg"/%3E'};
  p.references=[r];const q=referencePoint(r,0,0);
  addFeature(p,'svg_text',[q],{name:'SVG',extensions:{svgSource:{refId:r.id,key:'p0'}}});
  const cropped=cropMap(p,{x:320,y:205,w:45,h:45}),ref=cropped.references[0];
  assert.equal(ref.rotation,0);assert.equal(ref.flipX,false);assert.match(ref.svgMarkup,/data-ofmp-source="p0"/);
  assert.match(ref.svgMarkup,/matrix\(/);assert.ok(ref.data.startsWith('data:image/svg+xml'));
  assert.equal(cropped.features[0].extensions.svgSource.refId,ref.id);
  assert.ok(!ref.svgMarkup.includes('image/png'),'vector crop was rasterized');
});

test('a raster just east of the date line remains visible from the neighbouring world copy',()=>{
  const p=createPlanet(),mesh=[];
  for(let y=0;y<17;y++)for(let x=0;x<17;x++)mesh.push([Math.round((-180+x*.001/16)*1e8),Math.round((30-y*.001/16)*1e8)]);
  const frame=referenceRasterFrame({geographicMesh:mesh},p.extensions.planet),
    west=imageUV(frame,-179.9995,29.9995),east=imageUV(frame,180.0005,29.9995);
  assert.ok(Math.abs(west.x-.5)<.001&&Math.abs(west.y-.5)<.001);
  assert.ok(Math.abs(east.x-west.x)<1e-7&&Math.abs(east.y-west.y)<1e-7);
});
test('SVG text boxes scale with placement and wrapped crops retain canonical source links',()=>{
  const p=createProject();p.extent={width:1000,height:600};
  p.references=[{id:'svg',kind:'vector',svgMarkup:'<svg/>',data:'data:image/svg+xml,%3Csvg/%3E',x:0,y:0,width:1000,height:600}];
  const f=addFeature(p,'svg_text',[{x:100,y:100}],{name:'SVG',extensions:{svgSource:{refId:'svg',key:'a'},svgTextBox:{x:0,y:-20,x2:80,y2:0}}});
  const crop=cropMap(p,{x:0,y:0,w:400,h:300});
  assert.ok(crop.references[0].svgMarkup);assert.equal(crop.features[0].extensions.svgSource.refId,crop.references[0].id);
  const planet=createPlanet();const imported=importMap(planet,crop,{x:10000,y:10000,w:800,h:600,scale:2});
  const placed=planet.features.find(v=>v.id===imported.featureIds.get(crop.features[0].id));
  assert.deepEqual(placed.extensions.svgTextBox,{x:0,y:-40,x2:160,y2:0});
  assert.equal(placed.extensions.svgSource.refId,planet.references[0].id);
});
