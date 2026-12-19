import fs from'node:fs/promises';import assert from'node:assert/strict';
import{webcrypto}from'node:crypto';globalThis.crypto??=webcrypto;
import{fillSnapshot}from'../../src/editor/fill/snapshot.js';
import{builtUpArea}from'../../src/editor/scatter/built-up.js';
import{scatterFacilities,BUSINESS_TYPES}from'../../src/editor/scatter/generator.js';
import{targetHostKind,SHOP_OCCURRENCE_DATA as data}from'../../src/editor/scatter/host-occurrence.js';
import{preparedContext,buildingUse,inside}from'../../src/editor/scatter/context-geometry.js';
const directory='.desktop-test/editor-round-2026-10-31',project=JSON.parse(await fs.readFile(directory+'/source.ofmp','utf8')),
 snapshot=fillSnapshot(project),mask=builtUpArea(snapshot,{x:14500,y:10900}),prepared=preparedContext(snapshot),results=[];
assert.ok(mask?.parts.length);
for(const category of BUSINESS_TYPES){
 const start=performance.now(),rows=[];
 for(let seed=0;seed<8;seed++){
  const generated=scatterFacilities({snapshot,rings:mask.rings,parts:mask.parts,category,seed:'host-occurrence-audit-'+seed}),byKind={};
  for(const p of generated.diagnostics.placements){
   const h=prepared.buildings.find(h=>h.feature.id===p.host);assert.ok(h&&inside(h.feature.rings,p));assert.ok(!prepared.obstacleAt(p)&&!prepared.roadDeckAt(p));
   const kind=targetHostKind(h.feature,buildingUse(h.feature));byKind[kind]=(byKind[kind]||0)+1;
  }
  const existing=scatterFacilities({snapshot,rings:mask.rings,parts:mask.parts,category,seed:'host-occurrence-audit-'+seed,existing:generated.points});
  assert.equal(existing.points.length,0,'existing '+category);
  rows.push({seed,generated:generated.points.length,byKind});
 }
 results.push({category,ms:performance.now()-start,rows});console.log(category,JSON.stringify(rows.map(r=>r.generated)));
}
await fs.writeFile(directory+'/shop-host-city-validation.json',JSON.stringify({modelVersion:data.version,sourceHosts:data.hostCount,sources:data.sources,results},null,2)+'\n');
