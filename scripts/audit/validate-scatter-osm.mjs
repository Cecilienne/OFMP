import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import {scatterFacilities,inside,SCATTER_DATA} from '../../src/editor/scatter/generator.js';
const dir='.desktop-test/scatter-osm-2026-10-31',results=[],examples=[];
for(const source of SCATTER_DATA.sources){
 const f=JSON.parse(await fs.readFile(`${dir}/${source.site}.fixture.json`,'utf8'));
 for(const category of ['bench','waste_basket']){
  const counts=[],occupied=[],timings=[];
  for(let seed=0;seed<10;seed++){
   const start=performance.now(),input={snapshot:f.snapshot,rings:f.rings,category,seed:`validation-${seed}`},a=scatterFacilities(input),b=scatterFacilities({...input,existing:f.existing[category]});
   timings.push(performance.now()-start);counts.push(a.points.length);occupied.push(b.points.length);
   assert.ok(b.points.length<=a.points.length,source.site+' existing facilities must reduce generation');
   assert.ok(a.points.every(p=>inside(f.rings,p)));assert.ok(a.points.every(p=>!f.snapshot.features.some(g=>g.role==='building'&&inside(g.rings,p))));
   if(seed===0)examples.push({site:source.site,category,points:a.points,observed:f.existing[category],diagnostics:a.diagnostics});
  }
  const row={site:source.site,category,observed:f.existing[category].length,generatedMean:counts.reduce((a,b)=>a+b,0)/counts.length,generatedRange:[Math.min(...counts),Math.max(...counts)],withExistingMean:occupied.reduce((a,b)=>a+b,0)/occupied.length,totalMs:timings.reduce((a,b)=>a+b,0),maxMs:Math.max(...timings),hardViolations:0};
  results.push(row);console.log(JSON.stringify(row));
 }
}
await fs.writeFile(dir+'/validation.json',JSON.stringify({cases:120,sources:6,seedsPerTypeAndSource:10,results,examples},null,2));
