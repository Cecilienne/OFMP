import fs from 'node:fs/promises';
import {clip,polygon,area} from '../../src/editor/fill/geometry.js';
import {differenceInCells} from '../../src/editor/fill/physical-rooms.js';
import {parcelIndex} from '../../src/editor/fill/parcels.js';
const snapshot=JSON.parse(await fs.readFile('.desktop-test/performance-2026-10-30/snapshot.json','utf8'));
const prepared=parcelIndex(snapshot,{excludeBuildings:true,excludeLand:false},'land',()=>{},null,{physicalOnly:true});
const canvas=[polygon([[{x:0,y:0},{x:snapshot.extent.width,y:0},{x:snapshot.extent.width,y:snapshot.extent.height},{x:0,y:snapshot.extent.height}]])];
const bounds=poly=>poly.reduce((b,r)=>r.reduce((b,[x,y])=>[Math.min(b[0],x),Math.min(b[1],y),Math.max(b[2],x),Math.max(b[3],y)],b),[Infinity,Infinity,-Infinity,-Infinity]);
function partitionDifference(canvas,masks){
 const subject=canvas.map(poly=>({poly,box:bounds(poly),holes:poly.slice(1).map(r=>({ring:r,box:bounds([r])}))}));
 const clips=masks.map(poly=>({poly,box:bounds(poly)}));
 const overlaps=(a,b)=>a[0]<=b[2]&&a[2]>=b[0]&&a[1]<=b[3]&&a[3]>=b[1];
 const box=bounds(canvas.flat());
 function visit(box,clips){
  if(clips.length>24&&Math.max(box[2]-box[0],box[3]-box[1])>128){
   const axis=box[2]-box[0]>=box[3]-box[1]?0:1,mid=Math.round((box[axis]+box[axis+2])*500)/1000;
   const a=[...box],b=[...box];a[axis+2]=mid;b[axis]=mid;
   return clip.union(visit(a,clips.filter(m=>overlaps(a,m.box))),visit(b,clips.filter(m=>overlaps(b,m.box))));
  }
  const frame=[polygon([[{x:box[0],y:box[1]},{x:box[2],y:box[1]},{x:box[2],y:box[3]},{x:box[0],y:box[3]}]])];
  const local=subject.filter(s=>overlaps(box,s.box)).map(s=>[s.poly[0],...s.holes.filter(h=>overlaps(box,h.box)).map(h=>h.ring)]);
  const slice=clip.intersection(local,frame);
  return clips.length?clip.difference(slice,clips.map(m=>m.poly)):slice;
 }
 return visit(box,clips.filter(m=>overlaps(box,m.box)));
}
const start=performance.now(),old=differenceInCells(canvas,prepared.groups),oldMs=performance.now()-start;
const nextStart=performance.now(),next=partitionDifference(canvas,prepared.groups),nextMs=performance.now()-nextStart;
console.log(JSON.stringify({masks:prepared.groups.length,oldMs,nextMs,oldArea:area(old),nextArea:area(next),difference:area(clip.xor(old,next))}));
await fs.writeFile('.desktop-test/editor-performance-style-2026-11-01/boolean-partitions.json',JSON.stringify({oldMs,nextMs,difference:area(clip.xor(old,next))}));
