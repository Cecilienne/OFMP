import fs from'node:fs/promises';import assert from'node:assert/strict';
import{scatterFacilities}from'../../src/editor/scatter/generator.js';
import{FRONTAGE_DATA}from'../../src/editor/scatter/frontage-model.js';
const box=(x,y,w,h)=>[{x,y},{x:x+w,y},{x:x+w,y:y+h},{x,y:y+h},{x,y}],results=[];
for(const buildingType of ['building_retail','building','apartments'])for(const streetType of ['pedestrian','primary','secondary','tertiary','street','service','trunk','motorway'])for(const category of ['restaurant','cafe','clothes','convenience']){
 const snapshot={features:[{id:'host',role:'building',geometry:'polygon',category:buildingType,rings:[box(100,100,60,30)]},{id:'street',role:streetType==='pedestrian'?'path':'road',geometry:'line',category:streetType,widthM:10,kinds:['ground'],rings:[[{x:0,y:80},{x:400,y:80}]]}]},depths=[];let count=0,occupied=0;
 for(let seed=0;seed<100;seed++){const a=scatterFacilities({snapshot,rings:[box(0,0,500,500)],category,seed:'street-study-'+seed});count+=a.points.length;occupied+=a.points.length>0;for(const p of a.diagnostics.placements){assert.ok(!['trunk','motorway'].includes(p.frontage));if(p.depthFraction>=0)depths.push(p.depthFraction);}}
 depths.sort((a,b)=>a-b);results.push({buildingType,streetType,category,mean:count/100,occupancy:occupied/100,medianDepth:depths[Math.floor(depths.length/2)]??null});
}
const observed=Object.fromEntries(Object.entries(FRONTAGE_DATA.models).map(([c,m])=>[c,{depthQuantiles:m.depthQuantiles,streets:Object.fromEntries(Object.entries(m.groups['*'].classes).map(([k,v])=>{const count=v.counts.reduce((a,b)=>a+b,0),length=v.lengths.reduce((a,b)=>a+b,0);return[k,{count,length,per100m:count/length*100}];}))}]));
await fs.writeFile('.desktop-test/scatter-frontages-2026-10-31/validation.json',JSON.stringify({cases:9600,seeds:100,results,observed},null,2));
console.log(JSON.stringify(results.filter(r=>r.buildingType==='building'&&['pedestrian','primary','street','service'].includes(r.streetType)),null,2));
