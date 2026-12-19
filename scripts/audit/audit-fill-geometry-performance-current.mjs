import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {webcrypto} from 'node:crypto';
import {clip,polygon,points,area,contains,simpleGeometry} from '../../src/editor/fill/geometry.js';
import {differenceInCells} from '../../src/editor/fill/physical-rooms.js';
import {simplifyLandRings} from '../../src/editor/fill/land-simplification.js';
import {repairLandContacts} from '../../src/editor/fill/land-normalization.js';
import {createSeededRandom} from '../../src/building/src/ofmp-generator.mjs';
globalThis.crypto??=webcrypto;
const output=path.resolve('.desktop-test/editor-performance-style-2026-11-01'),random=createSeededRandom('independent-grid-audit');
const rectangle=(x,y,w,h)=>[[[x,y],[x+w,y],[x+w,y+h],[x,y+h],[x,y]]];
const rows=[];
for(let i=0;i<24;i++){
  const canvas=[rectangle(-1024.125,2048.625,3000,1800),rectangle(2300,2200,200,300)],
    masks=Array.from({length:60},()=>rectangle(-1100+random()*3900,2000+random()*2000,10+random()*220,10+random()*180)),
    expected=clip.difference(canvas,masks),actual=differenceInCells(canvas,masks,256);
  rows.push({kind:'batch',i,canvas,masks,expected,actual,delta:area(clip.xor(expected,actual))});
}
const beforeFile=path.join(output,'land-frontages-before.mjs'),
  before=await import(pathToFileURL(beforeFile));
for(const name of ['courtyard-land-outline','reported-green-infill','reported-green-frontages']){
  const fixture=JSON.parse(await fs.readFile('tests/fixtures/fill/'+name+'.json','utf8')),
    available=fixture.available||fixture.geometry,
    rings=fixture.rings||points(available).find(r=>contains(r,fixture.context.point));
  for(const fit of [0,.5,1]){
    const context={...fixture.context,buildingFit:fit},old=before.simplifyLandRings(rings,fixture.tolerance||.7,available,context),
      actual=simplifyLandRings(rings,fixture.tolerance||.7,available,context);
    const final=repairLandContacts(simpleGeometry(clip.intersection(simpleGeometry([polygon(actual)]),available)));
    rows.push({kind:'outline',name,fit,available,expected:[polygon(old)],actual:[polygon(actual)],final,delta:area(clip.xor([polygon(old)],[polygon(actual)]))});
  }
}
await fs.writeFile(path.join(output,'independent-geometries.json'),JSON.stringify(rows));
console.log(JSON.stringify(rows.map(({kind,i,name,fit,delta})=>({kind,i,name,fit,delta}))));
if(rows.some(row=>row.delta>.01))process.exitCode=1;
