import fs from'node:fs/promises';import path from'node:path';import assert from'node:assert/strict';import{pathToFileURL}from'node:url';import{gunzipSync}from'node:zlib';import{webcrypto}from'node:crypto';globalThis.crypto??=webcrypto;
import{VectorTileCache}from'../../src/editor/render/tiles.js';
import{drawing}from'../../src/editor/render/render.js';
import{fillSnapshot}from'../../src/editor/fill/snapshot.js';
import{parcelIndex}from'../../src/editor/fill/parcels.js';
import{preparePack,rankTemplates}from'../../src/building/src/ofmp-generator.mjs';
const dir='.desktop-test/editor-round-2026-10-31',read=f=>fs.readFile(f,'utf8');
async function comparisonModule(sourceFile,source,name){
 const origin=pathToFileURL(path.resolve(sourceFile));
 source=source.replace(/(from\s*|import\s*\()(['"])(\.[^'"]+)\2/g,(_,before,q,target)=>before+q+new URL(target,origin).href+q);
 const file=path.resolve(dir,name+'.mjs');await fs.writeFile(file,source);return import(pathToFileURL(file));
}
const tileText=await read('src/editor/render/tiles.js'),oldTileText=tileText
 .replace('return withStyleResolutionCache(()=>this.sourceViewPrepared(p,revision,scale,viewport,visible,labelDraft));','return this.sourceViewPrepared(p,revision,scale,viewport,visible,labelDraft);')
 .replace('return withStyleResolutionCache(()=>this.layoutPrepared(p,revision,scale,visible,labelViewport,includeLabels));','return this.layoutPrepared(p,revision,scale,visible,labelViewport,includeLabels);');
assert.notEqual(oldTileText,tileText);
const oldTiles=await comparisonModule('src/editor/render/tiles.js',oldTileText,'baseline-tiles');
const oldParcels=await comparisonModule('src/editor/fill/parcels.js',await read(dir+'/before/src/editor/fill/parcels.js'),'baseline-parcels');
const oldTemplates=await comparisonModule('src/building/src/ofmp-generator.mjs',(await read('src/building/src/ofmp-generator.mjs')).replace('context.possible ??= candidateStatsForPack(pack)','candidateStatsForPack(pack)').replace('let cachedEntry=context.coarseEntries.get(candidate.index);','let cachedEntry=null;'),'baseline-ranking');
const sync=JSON.parse(await read(dir+'/facility-catalog-sync.json')),project=JSON.parse(await read(sync.backup)),results=[];
const measured=(fn)=>{const start=performance.now(),value=fn();return{ms:performance.now()-start,value};};
for(const zoom of [12,14,16]){
 const scale=2**zoom/156543.033928,viewport={x:13500,y:8800,w:3500,h:3500},rows=[];
 for(let round=0;round<4;round++) {
  const a=new oldTiles.VectorTileCache(),b=new VectorTileCache(),pairs=round%2?[[b,'current'],[a,'baseline']]:[[a,'baseline'],[b,'current']],times={};
  for(const [engine,name]of pairs){engine.sourceView(project,1,scale,viewport);const r=measured(()=>{let last;for(let i=0;i<8;i++)last=engine.sourceView(project,1,scale*2**(i/100),viewport);return last.project.features.map(f=>f.id)});times[name]=r.ms;times[name+'Ids']=r.value;}
  assert.deepEqual(times.currentIds,times.baselineIds);rows.push({baseline:times.baseline,current:times.current,features:times.currentIds.length});
  if(round===3){const options={scale,layoutScale:scale,viewport,labels:false,references:false};assert.equal(drawing(project,{...options,cache:a}),drawing(project,{...options,cache:b}));}
 }
 results.push({name:'low-zoom-source-filter-z'+zoom,rows});console.log('FILTER',zoom,JSON.stringify(rows));
}
const snapshot=fillSnapshot(project),boxSnapshot={...snapshot,features:snapshot.features.filter(f=>f.rings[0].some(q=>q.x>14000&&q.x<15500&&q.y>9500&&q.y<11000))};
const a=oldParcels.parcelIndex(boxSnapshot,{ignoreLowRoads:false},'building',()=>{},new Map()),b=parcelIndex(boxSnapshot,{ignoreLowRoads:false},'building',()=>{},new Map());assert.deepEqual(a.faces,b.faces);
const topology=[];
for(const [name,build]of [['baseline',oldParcels.parcelIndex],['current',parcelIndex]]){const cache=new Map();build(boxSnapshot,{},'building',()=>{},cache);const r=measured(()=>{for(let i=0;i<3;i++)build(boxSnapshot,{},'building',()=>{},cache);});topology.push({name,ms:r.ms});}
results.push({name:'same-road-topology-3-queries',rows:topology});console.log('TOPOLOGY',JSON.stringify(topology));
for(const style of ['china','global-commercial']){
 const pack=JSON.parse(gunzipSync(await fs.readFile('src/building/runtime-data/'+style+'/templates-v1.json.gz'))),source=pack.templates[Math.floor(pack.templates.length/2)],ring=source.ring_dm.map(([x,y])=>({x:x/10,y:y/10}));
 preparePack(pack);oldTemplates.preparePack(pack);
 const runs=[];
 for(const [name,rank]of [['baseline',oldTemplates.rankTemplates],['current',rankTemplates]]){
  rank(pack,ring);const excluded=[],signatures=[];const r=measured(()=>{for(let i=0;i<12;i++){const rows=rank(pack,ring,{excludeTemplateIndexes:excluded});assert.ok(rows.length>0);signatures.push(rows.map(r=>[r.index,r.score]));excluded.push(rows[0].index);}});runs.push({name,ms:r.ms,signatures});
 }
 assert.deepEqual(runs[0].signatures,runs[1].signatures);results.push({name:'repeated-template-ranking-'+style,templates:pack.templates.length,rows:runs.map(({signatures,...r})=>r)});
}
await fs.writeFile(dir+'/performance.json',JSON.stringify({features:project.features.length,nodes:Object.keys(project.nodes).length,scope:'Paired calculation timings; source filtering IDs, rendered SVG, topology faces and ranked candidate scores must remain equal.',results},null,2));
console.log(JSON.stringify(results,null,2));
