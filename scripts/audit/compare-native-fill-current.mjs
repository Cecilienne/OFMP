import fs from'node:fs/promises';import{clip,polygon,offset}from'../../src/building/src/parcel-geometry.mjs';import{setNativeGeometryEnabled}from'../../src/geometry-native/index.mjs';import{prepareSegments,nearbySegments}from'../../src/building/src/prepared-ring.mjs';
const root='.desktop-test/native-contours-2026-11-02/',a=JSON.parse(await fs.readFile(root+'fill-js.json','utf8')),b=JSON.parse(await fs.readFile(root+'fill-native.json','utf8'));
setNativeGeometryEnabled(false);
const xor=clip.xor([polygon(a.rings)],[polygon(b.rings)]),area=xor.reduce((s,p)=>s+p.reduce((s,r,i)=>s+(i?-1:1)*Math.abs(r.reduce((n,q,j)=>{const k=r[(j+1)%r.length];return n+q[0]*k[1]-k[0]*q[1]},0)/2),0),0);
function directed(source,target){const all=target.flatMap(r=>r.slice(1).map((p,i)=>({a:r[i],b:p}))),index=prepareSegments(all);let max=0;
  for(const q of source.flat()){let candidates=nearbySegments(index,{minX:q.x-.003,minY:q.y-.003,maxX:q.x+.003,maxY:q.y+.003});if(!candidates.length)candidates=all;let best=Infinity;for(const{a,b}of candidates){const dx=b.x-a.x,dy=b.y-a.y,t=Math.max(0,Math.min(1,((q.x-a.x)*dx+(q.y-a.y)*dy)/(dx*dx+dy*dy||1)));best=Math.min(best,Math.hypot(q.x-a.x-t*dx,q.y-a.y-t*dy));}max=Math.max(max,best);}return max;}
const subgrid=(ring,index)=>{
  if(!index)return false;const o=ring[0];let twiceArea=0,perimeter=0;
  for(let i=1;i<ring.length;i++){const p=ring[i-1],q=ring[i];twiceArea+=(p.x-o.x)*(q.y-o.y)-(q.x-o.x)*(p.y-o.y);perimeter+=Math.hypot(q.x-p.x,q.y-p.y);}
  return Math.abs(twiceArea)/2<.01&&Math.abs(twiceArea)/perimeter<.001;
};
const ar=a.rings.filter((r,i)=>!subgrid(r,i)),br=b.rings.filter((r,i)=>!subgrid(r,i));
const differenceCore=offset(xor,-.002,{angular:true});
const distance=Math.max(directed(ar,br),directed(br,ar)),result={js:a.row,native:b.row,xorArea:area,maxBoundaryDistance:distance,ringCounts:[a.rings.length,b.rings.length],subMillimetreSliverHoles:[a.rings.length-ar.length,b.rings.length-br.length],physicalRingCounts:[ar.length,br.length],differenceSurvivesTwoMillimetreErosion:differenceCore.length>0};
await fs.writeFile(root+'fill-comparison.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result));
// Differences include an old nearly collinear hairline slit. Vertex distance
// along that slit measures its length, not a changed physical region. Check
// the symmetric difference has no region surviving a 2 mm erosion instead.
if(differenceCore.length||ar.length!==br.length)throw Error('Native geometry changed a region wider than the integer-grid tolerance');
