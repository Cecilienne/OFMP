import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
globalThis.crypto ||= webcrypto;
import {createProject,addFeature,removeFeature,validateProject} from '../../src/editor/model/model.js';
import {deriveSmartProject} from '../../src/smart-roads/model/derived-project.js';
import {adminLevel,splitAdministrativeIntersections} from '../../src/editor/model/administrative-boundaries.js';
import {inspectMap} from '../../src/editor/validation/map-check.js';
import {settings} from '../../src/editor/state/settings.js';
import {mergeSmartRoadsAtNodes,connectSmartRoadCrossings} from '../../src/smart-roads/model/smart-topology.js';
import {smartMemberParts,releaseSmartRoadForDeletedMember} from '../../src/smart-roads/model/smart-member.js';
import {reflowSmartRoadMembers} from '../../src/smart-roads/model/member-reflow.js';
import {appendContinuation} from '../../src/smart-roads/model/continuation.js';
import {splitLineAt} from '../../src/editor/geometry/geometry.js';
const points=a=>a.map(([x,y])=>({x,y}));
test('城区 defaults to admin8',()=>{
 const p=createProject();assert.equal(adminLevel(addFeature(p,'label_suburb',[{x:0,y:0}])),8);
});
for(let mask=0;mask<32;mask++)test('three-source connection/edit/reconnection/continuation matrix '+mask,()=>{
 const p=createProject(),sources=[];
 for(let k=0;k<3;k++){
  let a=[[k*600,300],[k*600+300,300],[k*600+600,300]];
  if(mask&(1<<k))a.reverse();sources.push(road(p,a));
 }
 const nearest=(f,x)=>[f.nodes[0],f.nodes.at(-1)].sort((a,b)=>Math.abs(p.nodes[a].x-x)-Math.abs(p.nodes[b].x-x))[0];
 const edits=[];
 for(let k=0;k<2;k++)for(const band of ['forward','backward']){
  const a=main(p,sources[k],band),b=main(p,sources[k+1],band);
  if(a===b)continue;
  const q=p.nodes[a.nodes[1]],old={...q};q.y+=0.2;Object.assign(q,old);
  const joined=(mask&8)?mergeSmartRoadsAtNodes(p,b,a,nearest(b,(k+1)*600),nearest(a,(k+1)*600)):mergeSmartRoadsAtNodes(p,a,b,nearest(a,(k+1)*600),nearest(b,(k+1)*600));
  const id=joined.nodes.find(id=>p.nodes[id].x>k*600&&p.nodes[id].x<(k+1)*600);
  if(id){p.nodes[id].y+=25;edits.push({id,point:{...p.nodes[id]}})}
  reflowSmartRoadMembers(p,sources[k]);
 }
 let joined=sources[0];
 for(let k=1;k<3;k++) {
  const other=sources[k];
  joined=(mask&16)?mergeSmartRoadsAtNodes(p,other,joined,nearest(other,k*600),nearest(joined,k*600)):mergeSmartRoadsAtNodes(p,joined,other,nearest(joined,k*600),nearest(other,k*600));
  for(const f of p.features)for(const id of f.nodes)assert.ok(p.nodes[id],'node lost during chained merge');
 }
 for(const e of edits)assert.deepEqual(p.nodes[e.id],e.point,'manual vertex survives source reconnection');
 const end=p.nodes[joined.nodes.at(-1)],oldIds=new Map(p.features.flatMap(f=>f.nodes.map(id=>[id,{...p.nodes[id]}])));
 appendContinuation(p,joined,[end,{x:end.x+250,y:end.y+80}]);
 for(const [id,q] of oldIds)assert.deepEqual(p.nodes[id],q,'continuation cannot move any existing vertex');
 p.nodes[joined.nodes[1]].y+=10;reflowSmartRoadMembers(p,joined);
 const scene=deriveSmartProject(p);
 for(const f of scene.features)for(const id of f.nodes)assert.ok(Number.isFinite(scene.nodes[id]?.x)&&Number.isFinite(scene.nodes[id]?.y),'invalid rendered coordinate');
 for(const f of p.features)for(const part of smartMemberParts(f))assert.equal(part.parent,joined.id,'all merged memberships follow the surviving source');
});
for(const atVertex of [false,true,'original-start','legacy-open'])test('one real junction rotates a loop into one open path, vertex='+atVertex,()=>{
 const p=createProject(),f=addFeature(p,'boundary_local',points([[0,0],[100,0],[100,100],[0,100],[0,0]]),{name:'outer-loop'});
 f.nodes[f.nodes.length-1]=f.nodes[0];
 if(atVertex==='legacy-open')f.openPath=true;
 const q=atVertex==='original-start'?[0,0]:atVertex?[100,100]:[100,50];addFeature(p,'boundary_local',points([q,atVertex==='original-start'?[-50,0]:[150,q[1]]]));
 splitAdministrativeIntersections(p);
 const ring=p.features.filter(g=>g.name==='outer-loop');
 assert.equal(ring.length,1,'array start is not an extra split');
 assert.deepEqual(p.nodes[f.nodes[0]],{x:q[0],y:q[1]});
 assert.deepEqual(p.nodes[f.nodes.at(-1)],p.nodes[f.nodes[0]]);
 assert.equal(f.openPath,true,'explicit open path, even though endpoints coincide');
 assert.notEqual(f.nodes[0],f.nodes.at(-1),'open endpoints share a location, not a closed-ring identity');
 const snapshot=JSON.stringify(p.features);splitAdministrativeIntersections(p);assert.equal(JSON.stringify(p.features),snapshot);
 const last=f.nodes.at(-1),cut=f.nodes[2],tail=splitLineAt(p,f,cut);
 assert.notEqual(tail,f,'manual split treats the opened loop as an open line');assert.equal(tail.nodes.at(-1),last);
});
test('overlap with different subdivisions is info; a crossing or shared endpoint is not an overlap',()=>{
 const p=createProject();const a=addFeature(p,'street',points([[0,0],[100,0],[200,0]]));
 const b=addFeature(p,'street',points([[50,0],[150,0]]));
 addFeature(p,'street',points([[200,0],[300,0]]));addFeature(p,'street',points([[75,-100],[75,100]]));
 const issues=inspectMap(p).filter(i=>i.code==='partial-overlap');
 assert.equal(issues.length,1);assert.equal(issues[0].severity,'info');assert.deepEqual(new Set(issues[0].features),new Set([a.id,b.id]));
});
test('drawing prompt settings default on and persist independently',()=>{
 const p=createProject();assert.equal(settings(p).showContinueDrawingHint,true);assert.equal(settings(p).showAdministrativeDrawingHint,true);
 p.extensions.display={...settings(p),showContinueDrawingHint:false};assert.equal(settings(p).showContinueDrawingHint,false);assert.equal(settings(p).showAdministrativeDrawingHint,true);
});
const profile={enabled:true,mode:'undivided',version:2,forwardWidth:10,backwardWidth:10,medianWidth:4};
function road(p,a){const f=addFeature(p,'primary',points(a),{extensions:{smartRoad:structuredClone(profile)}});connectSmartRoadCrossings(p,f);return f}
const main=(p,f,band)=>p.features.find(g=>smartMemberParts(g).some(b=>b.parent===f.id&&b.band===band));
test('deleting an unmaterialized source retains the visible physical geometry',()=>{
 const p=createProject(),f=addFeature(p,'primary',points([[0,300],[300,300],[600,300]]),{extensions:{smartRoad:structuredClone(profile)}});
 const before=deriveSmartProject(p),paths=before.features.map(g=>g.nodes.map(id=>before.nodes[id]));
 releaseSmartRoadForDeletedMember(p,f);removeFeature(p,f.id);
 assert.equal(p.features.length,paths.length,'generated members need freezing before source removal');
 assert.deepEqual(p.features.map(g=>g.nodes.map(id=>p.nodes[id])),paths);
});
test('loading an orphan member releases only its dead binding and preserves its geometry',()=>{
 const p=createProject(),a=road(p,[[0,300],[300,300],[600,300]]),physical=main(p,a,'forward');
 p.features=p.features.filter(f=>f!==a);const before=JSON.stringify(physical.nodes.map(id=>[id,p.nodes[id]]));
 validateProject(p);assert.equal(smartMemberParts(physical).length,0);
 assert.equal(JSON.stringify(physical.nodes.map(id=>[id,p.nodes[id]])),before);
});
for(const reversed of [false,true])for(const edit of [false,true])for(const far of [false,true])
test(`both members join, local edit, then source join reversed=${reversed} edited=${edit} exposed=${far}`,()=>{
 const p=createProject(),a=road(p,[[0,300],[300,300],[600,300]]),b=road(p,[[600,300],[900,300],[1200,300]]);
 for(const band of ['forward','backward']){
  const left=main(p,a,band),right=main(p,b,band),q=p.nodes[left.nodes[1]],before={...q};q.y+=1;Object.assign(q,before);
  const joined=mergeSmartRoadsAtNodes(p,left,right,left.nodes.at(-1),right.nodes[0]);
  if(edit){p.nodes[joined.nodes[1]].y+=35;reflowSmartRoadMembers(p,a);}
 }
 const aa=far?a.nodes[0]:a.nodes.at(-1),bb=b.nodes[0];
 const merged=reversed?mergeSmartRoadsAtNodes(p,b,a,bb,aa):mergeSmartRoadsAtNodes(p,a,b,aa,bb);
 for(let k=0;k<3;k++)reflowSmartRoadMembers(p,merged);
 for(const f of p.features)for(const id of f.nodes)assert.ok(p.nodes[id],'dangling physical node '+id);
 const physical=p.features.filter(f=>!f.extensions?.smartRoad?.enabled);
 assert.equal(physical.length,2,'the two physical paths remain the two physical paths');
 for(const f of physical)assert.deepEqual(new Set(smartMemberParts(f).map(x=>x.parent)),new Set([merged.id]));
 const before=new Map(physical.map(f=>[f.id,JSON.stringify(f.nodes.map(id=>[id,p.nodes[id]]))]));
 releaseSmartRoadForDeletedMember(p,merged);removeFeature(p,merged.id);
 assert.ok(p.features.length>=2,'freeze any still-generated connecting interval too');
 for(const [id,path] of before)assert.equal(JSON.stringify(p.features.find(f=>f.id===id).nodes.map(id=>[id,p.nodes[id]])),path);
 assert.ok(p.features.every(f=>smartMemberParts(f).length===0),'source deletion releases all its bindings');
});
test('partial building outlines shared by two building footprints are accepted', () => {
  const p = createProject();
  addFeature(p, 'building', [{x:0,y:0},{x:30,y:0},{x:30,y:20},{x:0,y:20}]);
  addFeature(p, 'house', [{x:10,y:0},{x:20,y:0},{x:20,y:-15},{x:10,y:-15}]);
  assert.equal(inspectMap(p).filter((issue) => issue.code === 'partial-overlap').length, 0);
});
