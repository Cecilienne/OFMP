import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
globalThis.crypto ||= webcrypto;
import {createProject,addFeature,validateProject} from '../../src/editor/model/model.js';
import {connectSmartRoadCrossings,mergeSmartRoadsAtNodes} from '../../src/smart-roads/model/smart-topology.js';
import {smartMemberParts,smartMemberViews} from '../../src/smart-roads/model/smart-member.js';
import {deriveSmartProject} from '../../src/smart-roads/model/derived-project.js';
import {reflowSmartRoadMembers} from '../../src/smart-roads/model/member-reflow.js';
import {splitLineAt} from '../../src/editor/geometry/geometry.js';
import {appendContinuation} from '../../src/smart-roads/model/continuation.js';
import {applyRoadProfile} from '../../src/smart-roads/model/profile.js';
import {normalizeSmartMemberGaps} from '../../src/smart-roads/model/member-join.js';
import {nearestOnPoints} from '../../src/editor/geometry/line-math.js';
import {crossSection} from '../../src/smart-roads/geometry/cross-section.js';

const profile={enabled:true,mode:'undivided',version:2,forwardWidth:10,backwardWidth:10,medianWidth:4};
function road(p,points,reverse){
 const f=addFeature(p,'primary',(reverse?[...points].reverse():points).map(([x,y])=>({x,y})),{extensions:{smartRoad:structuredClone(profile)}});
 connectSmartRoadCrossings(p,f);
 const child=p.features.find(g=>smartMemberParts(g).some(part=>part.parent===f.id&&part.role==='main'));
 const q=p.nodes[child.nodes[1]],saved={...q};q.x+=2;q.y+=3;Object.assign(q,saved);
 return f;
}
const at=(p,f,x)=>[f.nodes[0],f.nodes.at(-1)].sort((a,b)=>Math.abs(p.nodes[a].x-x)-Math.abs(p.nodes[b].x-x))[0];
const main=(p,f,offset)=>p.features.find(g=>smartMemberParts(g).some(b=>b.parent===f.id&&b.role==='main'&&Math.abs(b.offset-offset)<1e-6));
function assertUntouchedOffsets(p,source,allBands=false){
 const scene=deriveSmartProject(p),bands=crossSection(p,source,source.style.widthM).filter(b=>b.role==='main'||(allBands&&['side','path'].includes(b.role)));
 for(const band of bands){
  const paths=scene.features.filter(f=>f.geometry==='line'&&smartMemberParts(f).some(part=>part.parent===source.id&&part.band===band.id)).map(f=>f.nodes.map(id=>scene.nodes[id]));
  for(let i=1;i<source.nodes.length;i++){
   const a=p.nodes[source.nodes[i-1]],b=p.nodes[source.nodes[i]],dx=b.x-a.x,dy=b.y-a.y,length=Math.hypot(dx,dy);
   if(length<4*Math.abs(band.offset))continue;
   for(const t of [.25,.5,.75]){
    // Independent straight-segment normal, not the offset-path generator.
    const q={x:a.x+dx*t-dy/length*band.offset,y:a.y+dy*t+dx/length*band.offset};
    const distance=Math.min(...paths.map(path=>nearestOnPoints(path,q)?.d??Infinity));
    assert.ok(distance<1e-5,`${band.id} is not equidistant from source segment ${i}: ${distance}m`);
   }
  }
 }
}
const binding=(parent,from,to,ids,reversed=false)=>({runtime:3,materialized:true,parent,role:'main',band:'forward',sourceFrom:from,sourceTo:to,sourceReversed:reversed,baseline:ids.map((nodeId,i)=>({nodeId,fraction:i/(ids.length-1)}))});
test('coverage repair cannot connect physically separate paths across a deliberately missing section',()=>{
 const p={features:[{id:'left',geometry:'line',nodes:['a','b'],extensions:{smartPart:binding('S',0,.3,['a','b'])}},{id:'right',geometry:'line',nodes:['c','d'],extensions:{smartPart:binding('S',.7,1,['c','d'])}}]};
 const before=JSON.stringify(p);assert.deepEqual(normalizeSmartMemberGaps(p),[]);assert.equal(JSON.stringify(p),before);
});
test('coverage repair cannot claim another smart source interval inside the same physical path',()=>{
 const p={features:[{id:'joined',geometry:'line',nodes:['a','b','c','d','e','f'],extensions:{smartPart:binding('S',0,.3,['a','b']),additionalSmartParts:[binding('T',0,1,['c','d']),binding('S',.7,1,['e','f'])]}}]};
 const before=JSON.stringify(p);assert.deepEqual(normalizeSmartMemberGaps(p),[]);assert.equal(JSON.stringify(p),before);
});
test('coverage repair keeps intervals with opposing physical directions independent',()=>{
 const p={features:[{id:'joined',geometry:'line',nodes:['a','b','c','d'],extensions:{smartPart:binding('S',0,.3,['a','b']),additionalSmartParts:[binding('S',.7,1,['c','d'],true)]}}]};
 const before=JSON.stringify(p);assert.deepEqual(normalizeSmartMemberGaps(p),[]);assert.equal(JSON.stringify(p),before);
});
for(const versionA of [1,2])for(const versionB of [1,2])for(const materialized of [false,true])
test(`runtime-only and saved members share merge ownership A=v${versionA} B=v${versionB} saved=${materialized}`,()=>{
 const p=createProject(),make=(offset,version)=>addFeature(p,'primary',[[100+offset,400],[250+offset,400],[400+offset,400]].map(([x,y])=>({x,y})),{extensions:{smartRoad:{...profile,version,mode:version===1?'divided':'undivided'}}});
 const a=make(0,versionA),b=make(500,versionB);
 if(materialized)for(const f of [a,b]){
  connectSmartRoadCrossings(p,f);const child=main(p,f,7),q=p.nodes[child.nodes[1]],old={...q};q.y+=4;Object.assign(q,old);
 }
 else {const q=p.nodes[a.nodes[1]],old={...q};q.y+=4;Object.assign(q,old)}
 const source=mergeSmartRoadsAtNodes(p,a,b,a.nodes.at(-1),b.nodes[0]);assertRenderedMainCoverage(p,source);assertUntouchedOffsets(p,source);
});
test('a member following a closed member owns the joining occurrence, not the start of the closed member',()=>{
 const part=(parent,ids)=>({runtime:3,materialized:true,parent,role:'main',band:'forward',baseline:ids.map((nodeId,i)=>({nodeId,fraction:i/(ids.length-1)}))});
 const f={nodes:['q','a1','a2','q','b1','b2'],extensions:{smartPart:part('A',['q','a1','a2','q']),additionalSmartParts:[part('B',['q','b1','b2'])]}};
 const views=smartMemberViews(f);
 assert.deepEqual([...views[0].nodes],['q','a1','a2','q']);assert.deepEqual([...views[1].nodes],['q','b1','b2']);
});
test('old saved joined paths recover connector coverage without changing a single physical vertex',()=>{
 const p=createProject(),a=road(p,[[100,400],[250,400],[400,400]],false),b=road(p,[[480,400],[780,400],[1080,400]],false);
 const source=mergeSmartRoadsAtNodes(p,a,b,a.nodes.at(-1),b.nodes[0]);
 for(const f of p.features.filter(f=>smartMemberParts(f).length)){
  const part=structuredClone(smartMemberParts(f)[0]),left=structuredClone(part),right=structuredClone(part);
  left.sourceFrom=0;left.sourceTo=300/980;left.baseline=part.baseline.filter(e=>e.x<=400).map(e=>({...e,fraction:(e.x-100)/300}));
  right.sourceFrom=380/980;right.sourceTo=1;right.baseline=part.baseline.filter(e=>e.x>=480).map(e=>({...e,fraction:(e.x-480)/600}));
  f.extensions.smartPart=left;f.extensions.additionalSmartParts=[right];
 }
 const geometry=JSON.stringify({nodes:p.nodes,features:p.features.map(f=>[f.id,f.nodes,f.spans])});
 validateProject(p);assertRenderedMainCoverage(p,source);
 assert.equal(JSON.stringify({nodes:p.nodes,features:p.features.map(f=>[f.id,f.nodes,f.spans])}),geometry);
});
for(const reverse of [false,true])test('different inherited cross-sections use the adopted profile and still render two paths, reverse='+reverse,()=>{
 const p=createProject(),a=road(p,[[100,400],[250,400],[400,400]],reverse),b=road(p,[[600,500],[800,500],[1100,500]],false);
 applyRoadProfile(p,a,{...a.extensions.smartRoad,forwardWidth:15,backwardWidth:15,medianWidth:8});
 const source=mergeSmartRoadsAtNodes(p,a,b,at(p,a,400),at(p,b,600));assertRenderedMainCoverage(p,source);assertUntouchedOffsets(p,source);
});
test('a deliberately split physical member stays split without generating another connector',()=>{
 const p=createProject(),a=road(p,[[100,400],[250,400],[400,400]],false),b=road(p,[[600,500],[800,500],[1100,500]],false);
 const f=main(p,a,7);splitLineAt(p,f,f.nodes[1]);
 const source=mergeSmartRoadsAtNodes(p,a,b,a.nodes.at(-1),b.nodes[0]);assertRenderedMainCoverage(p,source,3);
});
for(const reverse of [false,true])test('merge, local edit, source edit, continuation and remerge keep actual coverage, reverse='+reverse,()=>{
 const p=createProject(),a=road(p,[[100,400],[250,400],[400,400]],reverse),b=road(p,[[600,500],[800,500],[1100,500]],false);
 const child=main(p,a,7),id=child.nodes[1],saved={...p.nodes[id]};p.nodes[id].y+=5;Object.assign(p.nodes[id],saved);p.nodes[id].y+=35;
 const source=mergeSmartRoadsAtNodes(p,a,b,at(p,a,400),at(p,b,600));assertRenderedMainCoverage(p,source);
 assert.deepEqual(p.nodes[id],{...saved,y:saved.y+35});
 p.nodes[source.nodes[2]].y+=20;reflowSmartRoadMembers(p,source);assertRenderedMainCoverage(p,source);
 const old=new Map(p.features.flatMap(f=>f.nodes.map(id=>[id,{...p.nodes[id]}]))),chains=new Map(p.features.map(f=>[f.id,[...f.nodes]])),end=p.nodes[source.nodes.at(-1)];
 appendContinuation(p,source,[end,{x:end.x+180,y:end.y+50}]);
 for(const [id,q] of old)assert.deepEqual(p.nodes[id],q);
 for(const [id,nodes] of chains)assert.ok(p.features.find(f=>f.id===id).nodes.join('|').includes(nodes.join('|')),'the old node chain must remain intact, not merely remain in the node dictionary');
 assertRenderedMainCoverage(p,source);
 const next=road(p,[[1500,600],[1700,600],[1900,650]],false);
 mergeSmartRoadsAtNodes(p,source,next,source.nodes.at(-1),next.nodes[0]);assertRenderedMainCoverage(p,source);
});
for(const mixedTypes of [false,true])test('all frontage, cycle and walking bands own their connectors, mixed frontage='+mixedTypes,()=>{
 const p=createProject(),a=road(p,[[100,400],[250,400],[400,400]],false),b=road(p,[[650,500],[850,500],[1100,500]],false);
 for(const f of [a,b]){
  applyRoadProfile(p,f,{...f.extensions.smartRoad,sideLeft:true,sideRight:true,sideType:mixedTypes&&f===b?'street':'service',cycleLeft:true,cycleRight:true,sidewalkLeft:true,sidewalkRight:true});
  connectSmartRoadCrossings(p,f);
 }
 const source=mergeSmartRoadsAtNodes(p,a,b,a.nodes.at(-1),b.nodes[0]),scene=deriveSmartProject(p);
 const bands=scene.features.filter(f=>f.geometry==='line'&&f.extensions?.smartPart?.parent===source.id);
 assert.equal(bands.length,8,'two mains, two frontage roads, two cycleways and two footways');
 assert.ok(bands.every(f=>p.features.some(g=>g.id===f.id)),'no duplicate generated connector in any band');
 for(const f of bands.filter(f=>f.extensions.smartPart.role==='side'))assert.equal(f.category,'service');
 assertUntouchedOffsets(p,source,true);
});
export function assertRenderedMainCoverage(p,source,expected=2){
 const scene=deriveSmartProject(p),mains=scene.features.filter(f=>f.extensions?.smartPart?.role==='main');
 assert.equal(mains.length,expected,`final scene contains extra main paths: ${JSON.stringify(mains.map(f=>({id:f.id,parts:smartMemberParts(f).map(b=>[b.band,b.sourceFrom,b.sourceTo])})))}`);
 const generated=mains.filter(f=>!p.features.some(g=>g.id===f.id));
 assert.equal(generated.length,0,'no generated copy of a connector already owned by physical paths');
 for(const band of ['forward','backward']){
  const ranges=p.features.flatMap(smartMemberParts).filter(b=>b.parent===source.id&&b.band===band).map(b=>[b.sourceFrom??0,b.sourceTo??1]).sort((a,b)=>a[0]-b[0]);
  assert.ok(ranges.length,band+' missing physical coverage');let end=0;
  for(const [from,to] of ranges){assert.ok(from<=end+1e-7,band+' connector interval is unowned');end=Math.max(end,to)}
  assert.ok(end>=1-1e-7,band+' physical coverage ends before the source');
 }
}
for(const shape of ['straight','bent'])for(const gap of [0,80,400])for(const reverseA of [false,true])for(const reverseB of [false,true])for(const prejoined of [0,1,2])
test(`rendered merge coverage ${shape} gap=${gap} A=${reverseA} B=${reverseB} prejoined=${prejoined}`,()=>{
 let p=createProject();
 const a=road(p,[[100,400],[250,400],[400,400]],reverseA),b=road(p,shape==='straight'?[[400+gap,400],[700+gap,400],[1000+gap,400]]:[[400+gap,500],[600+gap,650],[1000+gap,650]],reverseB);
 // Every smart-road scenario includes a node moved away and back.
 const editable=main(p,a,7),point=p.nodes[editable.nodes[1]],before={...point};point.x+=3;point.y+=5;Object.assign(point,before);
 for(let k=0;k<prejoined;k++){
  const offset=k? -7:7,l=main(p,a,offset),r=main(p,b,offset*(reverseA===reverseB?1:-1));
  mergeSmartRoadsAtNodes(p,l,r,at(p,l,400),at(p,r,400+gap));
 }
 const joined=mergeSmartRoadsAtNodes(p,a,b,at(p,a,400),at(p,b,400+gap));
 assertRenderedMainCoverage(p,joined);assertUntouchedOffsets(p,joined);
 for(let k=0;k<3;k++){reflowSmartRoadMembers(p,joined);assertRenderedMainCoverage(p,joined)}
 p=validateProject(JSON.parse(JSON.stringify(p)));
 assertRenderedMainCoverage(p,p.features.find(f=>f.id===joined.id));
 assertUntouchedOffsets(p,p.features.find(f=>f.id===joined.id));
});
