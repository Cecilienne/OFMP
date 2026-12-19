import assert from'node:assert/strict';import{prepareSegments}from'../../src/building/src/prepared-ring.mjs';import{nativeGeometryStats}from'../../src/geometry-native/index.mjs';
if(!globalThis.gc)throw Error('Run with node --expose-gc');
let indices=[];for(let k=0;k<30;k++)indices.push(prepareSegments(Array.from({length:20000},(_,i)=>({a:{x:i,y:k},b:{x:i+.5,y:k+.5}}))));
assert.equal(nativeGeometryStats.indices,30);indices=null;
for(let i=0;i<20&&nativeGeometryStats.indices;i++){globalThis.gc();await new Promise(r=>setTimeout(r,20));}
assert.equal(nativeGeometryStats.indices,0,'Native indices must release when their JS owners are collected');console.log('Native lifetime check passed: 30 large indices allocated, 0 retained');
const {nodeWindow}=await import('../../src/editor/geometry/node-window.js');
function allocateEditorWindows(){
  const project={nodes:{}};
  for(let k=0;k<20;k++){
    const ids=Array.from({length:2000},(_,i)=>`${k}:${i}`);
    ids.forEach((id,i)=>project.nodes[id]={x:i,y:k});
    nodeWindow(project,{id:'path'+k,nodes:ids,geometry:'line'}).segments({x:100,y:0,x2:200,y2:30});
  }
}
allocateEditorWindows();assert.equal(nativeGeometryStats.indices,20);
for(let i=0;i<20&&nativeGeometryStats.indices;i++){globalThis.gc();await new Promise(r=>setTimeout(r,20));}
assert.equal(nativeGeometryStats.indices,0,'Replacing an editor project must release its native viewport indices');
console.log('Editor window lifetime check passed: 20 native indices allocated, 0 retained');
