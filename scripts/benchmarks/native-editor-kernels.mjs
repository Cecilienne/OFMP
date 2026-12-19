import fs from 'node:fs';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { simplifyChain } from '../../src/editor/geometry/simplify-kernel.js';
import { nodeWindow } from '../../src/editor/geometry/node-window.js';
import { setNativeGeometryEnabled, nativeGeometryStats } from '../../src/geometry-native/index.mjs';
const p=JSON.parse(fs.readFileSync(process.argv[2]||'.desktop-test/scatter-display-roads-2026-11-01/source.ofmp','utf8'));
const chains=p.features.filter(f=>f.nodes.length>=128),paths=p.features.filter(f=>f.nodes.length>=256);
const results=[];
for(const native of [false,true,false,true]){
  setNativeGeometryEnabled(native);let start=performance.now();
  const simplified=chains.map(f=>simplifyChain(p,f.nodes,.5));const simplifyMs=performance.now()-start;
  start=performance.now();
  const indices=paths.map(f=>nodeWindow(p,f));
  const boxes=paths.map(f=>{const q=p.nodes[f.nodes[Math.floor(f.nodes.length/2)]];return{x:q.x-100,y:q.y-100,x2:q.x+100,y2:q.y+100};});
  const first=indices.map((index,i)=>index.segments(boxes[i]).map(e=>e.index+':'+e.ring));
  const buildMs=performance.now()-start;start=performance.now();
  let hits=0;for(let j=0;j<30;j++)for(let i=0;i<indices.length;i++)hits+=indices[i].segments(boxes[i]).length;
  const queryMs=performance.now()-start;
  if(results.length){assert.deepEqual(simplified,results[0].simplified);assert.deepEqual(first,results[0].first);}
  const r={native,simplifyMs,buildMs,queryMs,hits,chains:chains.length,paths:paths.length,simplified,first};results.push(r);
  console.log(JSON.stringify({...r,simplified:undefined,first:undefined}));
}
console.log(JSON.stringify({stats:nativeGeometryStats}));
