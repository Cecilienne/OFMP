import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
const cases=JSON.parse(await fs.readFile('.desktop-test/fill-diversity-audit/variety-visual/cases.json')),rows=[];
const projects=new Map();
for(const entry of cases){
 const match=entry.name.match(/^(.*)-block-(\d+)$/),style=match[1],batch=Number(match[2]);
 let p=projects.get(entry.project);if(!p){p=JSON.parse(await fs.readFile(entry.project));projects.set(entry.project,p);}
 const {result}=JSON.parse(await fs.readFile(`.desktop-test/fill-diversity-audit/distinct-blocks/${style}-${batch}.json`)),features=p.features.filter(f=>f.extensions?.buildingGenerator?.sourceStyle===style&&f.extensions.buildingGenerator.seed===result.seed),
  old=features.map(f=>({template:f.extensions.buildingGenerator.sourceTemplateIndex,building:f.extensions.buildingGenerator.sourceBuildingIndex,points:f.nodes.map(id=>p.nodes[id])})),
  current=result.buildings.map((ring,i)=>({template:result.source[i].template,building:result.source[i].building,points:ring.slice(0,-1)}));
 try{assert.deepEqual(old,current);rows.push({name:entry.name,unchanged:true});}catch{rows.push({name:entry.name,unchanged:false});}
}
await fs.writeFile('.desktop-test/fill-diversity-audit/visual-provenance.json',JSON.stringify(rows,null,2));console.log(JSON.stringify(rows));
if(rows.some(r=>!r.unchanged))process.exitCode=1;
