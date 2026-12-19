import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {gunzipSync} from 'node:zlib';
const baseline=path.resolve('.desktop-test/split-matching-2026-10-28/baseline/src/building/src/road-structure.mjs'),{describeStreetStructure,registerStreetStructure}=await import(pathToFileURL(baseline)),p=JSON.parse(gunzipSync(await fs.readFile('src/building/runtime-data/china/templates-v1.json.gz'))),rows=[];
for(let i=0;i<48;i++){
 const raw=p.templates[(i*71)%p.templates.length].ring_dm.map(([x,y])=>({x:x/10,y:y/10})),angle=i*.137,scale=.8+(i%7)*.06,c=Math.cos(angle)*scale,s=Math.sin(angle)*scale,
  target=raw.map((q,k)=>({x:14600+q.x*c-q.y*s+(i%3===0&&k===2?1.7:0),y:9000+q.x*s+q.y*c})),a=describeStreetStructure(raw),b=describeStreetStructure(target);
 rows.push({source:raw,target,coarse:registerStreetStructure(a,b,{coarseOnly:true}),full:registerStreetStructure(a,b)});
}
await fs.writeFile('tests/fixtures/building/registration-reference.json',JSON.stringify(rows));
