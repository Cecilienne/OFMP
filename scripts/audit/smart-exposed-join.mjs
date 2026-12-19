import {webcrypto} from 'node:crypto';globalThis.crypto ||=webcrypto;
import {createProject,addFeature} from '../../src/editor/model/model.js';
import {connectSmartRoadCrossings,mergeSmartRoadsAtNodes} from '../../src/smart-roads/model/smart-topology.js';
import {smartMemberParts} from '../../src/smart-roads/model/smart-member.js';
import {reflowSmartRoadMembers} from '../../src/smart-roads/model/member-reflow.js';
const p=createProject(),road=x=>{const f=addFeature(p,'primary',[0,300,600].map(k=>({x:x+k,y:300})),{extensions:{smartRoad:{enabled:true,version:2,mode:'undivided',forwardWidth:10,backwardWidth:10,medianWidth:4}}});connectSmartRoadCrossings(p,f);return f},a=road(0),b=road(600);
const main=(f,band)=>p.features.find(g=>smartMemberParts(g).some(x=>x.parent===f.id&&x.band===band));
const dump=stage=>console.log(JSON.stringify({stage,features:p.features.map(f=>({id:f.id,smart:!!f.extensions?.smartRoad?.enabled,nodes:f.nodes.map(id=>({id,...p.nodes[id]})),parts:smartMemberParts(f)}))},null,2));
for(const band of ['forward','backward']){const l=main(a,band),r=main(b,band);mergeSmartRoadsAtNodes(p,l,r,l.nodes.at(-1),r.nodes[0]);}
dump('before');mergeSmartRoadsAtNodes(p,a,b,a.nodes[0],b.nodes[0]);dump('merged');for(let i=0;i<3;i++)reflowSmartRoadMembers(p,a);dump('reflow');
