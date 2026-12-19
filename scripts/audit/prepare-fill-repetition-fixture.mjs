import fs from 'node:fs/promises';
import {fillSnapshot} from '../../src/editor/fill/snapshot.js';
const p=JSON.parse(await fs.readFile('.desktop-test/fill-diversity-audit/cleared-generated.ofmp')),
 snapshot=fillSnapshot(p),used=new Set();
for(let i=0;i<9;i++){const r=JSON.parse(await fs.readFile('.desktop-test/fill-diversity-audit/variety/japan-'+i+'.json'));for(const s of r.result.source)used.add(s.template);}
const point={x:14190,y:10460},pad=700;
snapshot.features=snapshot.features.filter(f=>f.rings.flat().some(q=>Math.abs(q.x-point.x)<pad&&Math.abs(q.y-point.y)<pad));
await fs.writeFile('tests/fixtures/fill/repeated-source-block.json',JSON.stringify({snapshot,point,usedTemplateIndexes:[...used]},null,2));
