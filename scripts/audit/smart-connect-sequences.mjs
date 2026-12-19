import {webcrypto} from 'node:crypto';globalThis.crypto ||= webcrypto;
import {createProject,addFeature} from '../../src/editor/model/model.js';
import {connectSmartRoadCrossings,mergeSmartRoadsAtNodes} from '../../src/smart-roads/model/smart-topology.js';
import {smartMemberParts} from '../../src/smart-roads/model/smart-member.js';
import {reflowSmartRoadMembers} from '../../src/smart-roads/model/member-reflow.js';
for(let n=0;n<128;n++){
 const p=createProject(),sources=[];let stage='create';
 try{
 for(let k=0;k<3;k++){let a=[[k*600,300],[k*600+300,300+(k===1?50:0)],[k*600+600,300]];if(n&(1<<k))a.reverse();
 const f=addFeature(p,'primary',a.map(([x,y])=>({x,y})),{extensions:{smartRoad:{enabled:true,mode:'undivided',version:2,forwardWidth:10,backwardWidth:10,medianWidth:4}}});connectSmartRoadCrossings(p,f);sources.push(f);}
 for(let k=0;k<2;k++)for(const band of ['forward','backward']){
 stage='member join '+k+' '+band;
 const a=p.features.find(f=>smartMemberParts(f).some(b=>b.parent===sources[k].id&&b.band===band));
 const b=p.features.find(f=>f!==a&&smartMemberParts(f).some(b=>b.parent===sources[k+1].id&&b.band===band));
 if(!a||!b)continue;
 const near=(f,x)=>[f.nodes[0],f.nodes.at(-1)].sort((i,j)=>Math.abs(p.nodes[i].x-x)-Math.abs(p.nodes[j].x-x))[0];
 const joined=mergeSmartRoadsAtNodes(p,a,b,near(a,(k+1)*600),near(b,(k+1)*600));
 const q=p.nodes[joined.nodes[1]],before={...q};q.y+=1;Object.assign(q,before);
 if(n&8)q.y+=23;
 if(n&16)reflowSmartRoadMembers(p,sources[k]);
 }
 for(const k of ((n&32)?[1,0]:[0,1])){
 stage='source join '+k;
 const a=p.features.find(f=>f.extensions?.smartRoad?.enabled&&f.nodes.includes(sources[k].nodes[0]))||p.features.find(f=>f.extensions?.smartRoad?.enabled);
 const b=p.features.find(f=>f!==a&&f.extensions?.smartRoad?.enabled);if(!b)continue;
 mergeSmartRoadsAtNodes(p,a,b,(n&64)?a.nodes[0]:a.nodes.at(-1),b.nodes[0]);
 for(const f of p.features.filter(f=>f.extensions?.smartRoad?.enabled))reflowSmartRoadMembers(p,f);
 }
 for(const f of p.features)for(const id of f.nodes)if(!p.nodes[id])throw Error('dangling '+id);
 }catch(e){console.log(JSON.stringify({n,stage,error:e.stack}));}
}
