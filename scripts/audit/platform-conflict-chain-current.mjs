import fs from 'node:fs';
import { performance } from 'node:perf_hooks';
import { commitPlatformEdit } from '../../src/editor/model/platforms.js';
import { measuredPath, pathHit } from '../../src/editor/geometry/alignment/turnout.js';
import { nativeStationStats } from '../../src/geometry-native/index.mjs';
import { savedFixture, trackPoints, surfaceMetrics } from '../../tests/helpers/platform-complex.mjs';
import { savedEndpointEdit } from '../../tests/helpers/platform-conflict-chain.mjs';

const output=new URL('../../.desktop-test/platform-conflict-chain/',import.meta.url);
fs.mkdirSync(output,{recursive:true});
const rows=[];
for(let repeat=0;repeat<8;repeat++){
  const project=savedFixture('platform-current-nov18-conflict'),before=structuredClone(project),calls=nativeStationStats.fits;
  let start=performance.now();const {feature,edit}=savedEndpointEdit(project),previewMs=performance.now()-start;
  start=performance.now();const committed=commitPlatformEdit(project,feature,edit),commitMs=performance.now()-start;
  rows.push({repeat,previewMs,commitMs,committed,nativeFits:nativeStationStats.fits-calls,
    clearance:surfaceMetrics(project,feature),movement:project.features.filter(f=>f.category==='rail').map(f=>{
      const path=measuredPath(trackPoints(before,f.id));
      return{id:f.id,maximum:Math.max(...trackPoints(project,f.id).map(q=>pathHit(path,q).d)),nodes:f.nodes.length};
    })});
  if(repeat===7){
    fs.writeFileSync(new URL('after.json',output),JSON.stringify(project));
    fs.writeFileSync(new URL('preview.json',output),JSON.stringify({surface:edit.surface,changes:edit.changes.map(({id,points})=>({id,points}))}));
  }
}
fs.writeFileSync(new URL('metrics.json',output),JSON.stringify(rows,null,2));
const median=key=>rows.slice(1).map(r=>r[key]).sort((a,b)=>a-b)[3];
console.log(JSON.stringify({previewMedianMs:median('previewMs'),previewMaximumMs:Math.max(...rows.slice(1).map(r=>r.previewMs)),commitMedianMs:median('commitMs'),last:rows.at(-1)},null,2));
