import fs from 'node:fs/promises';
import {webcrypto}from'node:crypto';globalThis.crypto??=webcrypto;
import {validateProject}from'../../src/editor/model/model.js';
import {fillSnapshot}from'../../src/editor/fill/snapshot.js';
import {builtUpArea}from'../../src/editor/scatter/built-up.js';
import {scatterFacilities,SCATTER_TYPES}from'../../src/editor/scatter/generator.js';
import {preparedContext}from'../../src/editor/scatter/context-geometry.js';
import {executeFill}from'../../src/editor/fill/worker.js';
const dir='.desktop-test/scatter-display-roads-2026-11-01';
const p=JSON.parse(await fs.readFile(dir+'/source.ofmp','utf8'));validateProject(p);
const snapshot=fillSnapshot(p),point={x:14500,y:10900},t=performance.now(),scope=builtUpArea(snapshot,point);
console.log('scope',Math.round(performance.now()-t),scope.area);
const records=[];
for(const category of SCATTER_TYPES){
 const start=performance.now(),existing=p.features.filter(f=>f.category===category&&f.geometry==='point').map(f=>p.nodes[f.nodes[0]]),r=scatterFacilities({snapshot,...scope,category,existing,seed:'city-audit:'+category});
 const row={category,ms:performance.now()-start,count:r.points.length,existing:existing.length,diagnostics:r.diagnostics,points:r.points};records.push(row);
 console.log(category,row.count,Math.round(row.ms));
}
await fs.writeFile(dir+'/city-scatter-audit.json',JSON.stringify({sourceFeatures:p.features.length,scope,records}));
const buses=records.find(r=>r.category==='bus_stop'),prepared=preparedContext(snapshot),byClass={};
for(const point of buses.points){const id=prepared.nearestRoad(point)?.segment.feature.category;byClass[id]=(byClass[id]||0)+1;}
console.log('bus by nearest class',byClass);
await fs.writeFile(dir+'/city-scatter-summary.json',JSON.stringify({sourceFeatures:p.features.length,byClass,records:records.map(({category,count,existing,ms})=>({category,count,existing,ms}))},null,2));
const start=performance.now(),batch=await executeFill({mode:'scatter',snapshot,revision:'audit:1',point,scatterRange:'built',scatterCategories:SCATTER_TYPES,seed:'city-all',previewOnly:false});
await fs.writeFile(dir+'/city-scatter-all.json',JSON.stringify({ms:performance.now()-start,count:batch.scatter.length,byCategory:batch.diagnostics.byCategory,coverages:batch.coverages.map(({category,parts})=>({category,parts:parts.length}))}));
console.log('all batch',batch.scatter.length,Math.round(performance.now()-start));
