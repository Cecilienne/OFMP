import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';globalThis.crypto??=webcrypto;
import {createPlanet} from '../../src/planet/project.js';
import {archivePlanetEdits, insertPlanetReference, planetAtlas} from '../../src/planet/atlas.js';
import {addFeature} from '../../src/editor/model/model.js';
import {HistoryCodec} from '../../src/editor/state/history-codec.js';
import * as comparison from '../../src/editor/state/project-equality.js';
import {createRequire} from 'node:module';
import {mkdtemp,mkdir} from 'node:fs/promises';
import path from 'node:path';

test('a basemap-only history capture reuses vector geometry and restores both image positions', () => {
  const project = createPlanet();
  addFeature(project, 'bus_stop', [{x: project.extent.width / 2, y: project.extent.height / 2}]);
  archivePlanetEdits(project);
  const reference = { id: 'photo', kind: 'raster', geoBounds: {west: 0, east: 1, south: 0, north: 1} };
  insertPlanetReference(project, reference);
  const codec = new HistoryCodec();
  const before = codec.capture(project);
  const geometry = codec.lastCapture.atlasCapture;
  const moved = { ...reference, geoBounds: { ...reference.geoBounds, west: 8, east: 9 } };
  insertPlanetReference(project, moved);
  const after = codec.capture(project, { planetReferenceOnly: true });
  assert.equal(codec.lastCapture.atlasCapture, geometry);
  const originalAtlas = planetAtlas(codec.restore(before));
  const movedAtlas = planetAtlas(codec.restore(after));
  assert.deepEqual(originalAtlas.references.photo, reference);
  assert.deepEqual(movedAtlas.references.photo, moved);
  assert.deepEqual(movedAtlas.features, originalAtlas.features);
  assert.deepEqual(movedAtlas.nodes, originalAtlas.nodes);
  assert.deepEqual(movedAtlas.tiles, planetAtlas(project).tiles);
});

test('planet history shares imported SVG geometry instead of copying it into every snapshot',()=>{
  const p=createPlanet(),atlas=p.extensions.planetAtlas,ids=[];
  for(let i=0;i<12000;i++){const id='svg-node-'+i;ids.push(id);atlas.nodes[id]=[i*10,i*20];atlas.nodeUse[id]=1;}
  atlas.features.svg={id:'svg',category:'svg_path',geometry:'line',nodes:ids,name:'',style:{color:'#ffffff'},extensions:{svgSource:{refId:'r',key:'path'}},geoBounds:{west:0,east:1,south:0,north:1}};
  atlas.features.point={id:'point',category:'custom_point',geometry:'point',nodes:[ids[0]],name:'点'};
  atlas.nodeUse[ids[0]]=2;
  atlas.geometryRevision=1;
  const codec=new HistoryCodec(),states=[];
  for(let i=0;i<5;i++) {p.extensions.layers={opacity:{'group:OFMP数据':i/5}};states.push(codec.capture(p));}
  const decoded=codec.restore(states.at(-1));assert.deepEqual(decoded,p);
  assert.ok(states[0].length<JSON.stringify(atlas.nodes).length/4,'main history still embeds all atlas geometry');
  const assets=codec.stats().assets;
  p.name='改名';codec.capture(p);assert.equal(codec.stats().assets,assets,'unchanged geometry must share its assets');
  codec.capture(decoded);assert.equal(codec.stats().assets,assets,'undo/redo must not create a second copy of the same SVG geometry');
  atlas.nodes[ids[0]]=[99,42];
  assert.deepEqual(codec.restore(codec.capture(p)).extensions.planetAtlas.nodes[ids[0]],[99,42],'shared ordinary geometry owns the current coordinate');
  atlas.features.svg={...atlas.features.svg,name:'改动'};atlas.geometryRevision++;
  const changed=codec.capture(p);assert.equal(codec.restore(changed).extensions.planetAtlas.features.svg.name,'改动');
  assert.equal(codec.restore(states[0]).extensions.planetAtlas.features.svg.name,'');
  const imported=new HistoryCodec();imported.import(Object.fromEntries(codec.assets));
  assert.deepEqual(imported.restore(changed),p,'lazy persisted asset import must restore nested geographic geometry');
});

test('history equality ignores record insertion order while detecting coordinate and topology changes',()=>{
  assert.equal(typeof comparison.sameProjectState,'function');
  const a={nodes:{a:[1,2],b:[3,4]},features:[{id:'x',nodes:['a','b'],missing:undefined}]},
    b={features:[{nodes:['a','b'],id:'x'}],nodes:{b:[3,4],a:[1,2]}};
  assert.equal(comparison.sameProjectState(a,b),true);
  b.nodes.a[0]++;assert.equal(comparison.sameProjectState(a,b),false);b.nodes.a[0]--;
  b.features[0].nodes.reverse();assert.equal(comparison.sameProjectState(a,b),false);
});

test('geographic history assets survive the real lazy disk history store',async()=>{
  const p=createPlanet(),a=p.extensions.planetAtlas;
  a.nodes.n=[1234,5678];a.nodeUse.n=1;
  a.features.f={id:'f',category:'svg_text',geometry:'point',nodes:['n'],name:'历史地名',extensions:{svgSource:{refId:'r',key:'text'}}};
  const codec=new HistoryCodec(),state=codec.capture(p),root=path.resolve('.desktop-test');
  await mkdir(root,{recursive:true});const directory=await mkdtemp(path.join(root,'planet-history-contract-'));
  const {createVersions}=createRequire(import.meta.url)('../../electron/versions.cjs'),versions=createVersions(directory);
  await versions.saveHistory({id:p.id,past:[],future:[],current:state,assets:Object.fromEntries(codec.assets),notes:[],lazy:true});
  await versions.flush();const saved=await versions.loadHistory(p.id,true),restored=new HistoryCodec();
  restored.import(saved.assets);
  assert.deepEqual(restored.restore(saved.current),p);
});
