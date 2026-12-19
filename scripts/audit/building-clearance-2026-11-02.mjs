import fs from 'node:fs';
import {webcrypto} from 'node:crypto';globalThis.crypto??=webcrypto;
import {fillSnapshot} from '../../src/editor/fill/snapshot.js';
import {validateProject} from '../../src/editor/model/model.js';
import {polygonCentroid,segmentsIntersect} from '../../src/building/src/geometry.mjs';
import {polygon,pointDistance} from '../../src/editor/fill/geometry.js';
import {postMatchBuildings} from '../../src/editor/fill/post-match.js';
const base='.desktop-test/bus-clearance-2026-11-02',p=validateProject(JSON.parse(fs.readFileSync(base+'/source.ofmp'))),snapshot=fillSnapshot(p,1,1);
const roads=snapshot.features.filter(f=>f.role==='road'&&['东宁北路','海三路'].includes(f.name)),crossings=[];
for(const a of roads.filter(f=>f.name==='东宁北路'))for(const b of roads.filter(f=>f.name==='海三路'))for(let i=1;i<a.rings[0].length;i++)for(let j=1;j<b.rings[0].length;j++){
  const u=a.rings[0][i-1],v=a.rings[0][i],s=b.rings[0][j-1],t=b.rings[0][j];if(!segmentsIntersect(u,v,s,t))continue;
  const dx=v.x-u.x,dy=v.y-u.y,ex=t.x-s.x,ey=t.y-s.y,k=((s.x-u.x)*ey-(s.y-u.y)*ex)/(dx*ey-dy*ex);crossings.push({x:u.x+k*dx,y:u.y+k*dy});
}
if(!crossings.length){let best=null;for(const a of roads.filter(f=>f.name==="东宁北路"))for(const b of roads.filter(f=>f.name==="海三路"))for(const u of a.rings[0])for(const v of b.rings[0]){const d=Math.hypot(u.x-v.x,u.y-v.y);if(!best||d<best.d)best={d,x:(u.x+v.x)/2,y:(u.y+v.y)/2};}if(best)crossings.push(best);}
const gap=ring=>Math.min(...roads.flatMap(road=>road.rings[0].slice(1).map((b,i)=>Math.min(...ring.map(q=>pointDistance(q,road.rings[0][i],b)))-road.widthM/2)));
const buildings=snapshot.features.filter(f=>f.role==='building').map(f=>({f,c:polygonCentroid(f.rings[0])})).filter(({c})=>crossings.some(q=>Math.hypot(q.x-c.x,q.y-c.y)<180));
const output=[];
for(const{f,c}of buildings){
  const before=gap(f.rings[0]);if(before>20)continue;
  const available=[polygon([[{x:c.x-150,y:c.y-150},{x:c.x+150,y:c.y-150},{x:c.x+150,y:c.y+150},{x:c.x-150,y:c.y+150}]])],
    obstacles=buildings.filter(b=>b.f!==f).map(b=>polygon(b.f.rings)),network=roads.map(f=>({points:f.rings[0],widthM:f.widthM,role:'road'}));
  const start=performance.now(),fixed=postMatchBuildings([f.rings[0]],available,network,obstacles,{roadClearance:2.5});
  output.push({id:f.id,centre:c,before,after:fixed.buildings[0]?gap(fixed.buildings[0]):null,adjustments:fixed.adjustments,ms:performance.now()-start,metadata:p.features.find(x=>x.id===f.id)?.extensions?.buildingGenerator});
}
fs.writeFileSync(base+'/clearance-audit.json',JSON.stringify({crossings,output},null,2));
console.log(JSON.stringify({crossings,buildings:output.map(({metadata,...r})=>({...r,relaxed:metadata?.clearanceRelaxed}))},null,2));
