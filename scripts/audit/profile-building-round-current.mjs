import fs from 'node:fs/promises';
import {webcrypto} from 'node:crypto';
globalThis.crypto ??= webcrypto;
import {executeFill} from '../../src/editor/fill/worker.js';
const snapshot=JSON.parse(await fs.readFile('.desktop-test/performance-2026-10-30/snapshot.json','utf8'));
const land=process.env.OFMP_PROFILE_LAND, point=process.env.OFMP_PROFILE_POINT?JSON.parse(process.env.OFMP_PROFILE_POINT):land?{x:19012.393363543266,y:16913.066759856203}:{x:13900,y:12100}, rings=land?undefined:[[{x:13850,y:12060},{x:13950,y:12060},{x:13950,y:12140},{x:13850,y:12140}]];
if(process.env.OFMP_PROFILE_PREPARE){const start=performance.now();await executeFill({type:'prepare',mode:'building',options:{style:process.env.OFMP_BUILDING_STYLE||'japan'}});console.log(JSON.stringify({prepareMs:performance.now()-start}));}
for(let i=0;i<(land?1:4);i++) {
 const start=performance.now(), stages=[];
 try {
  const result=await executeFill({snapshot:i?undefined:snapshot,revision:'profile-current',mode:land?'land':'building',point,rings,seed:'profile-'+i,options:{buildingMode:'draw',style:process.env.OFMP_BUILDING_STYLE||'japan',ignoreLowRoads:!!land,excludeBuildings:true,excludeLand:false}}, {onStage:stage=>{stages.push({stage,ms:performance.now()-start});if(land&&performance.now()-start>15000)throw Error('PROFILE_STAGE_BOUND');}});
  console.log(JSON.stringify({round:i,ms:performance.now()-start,area:result.area,buildings:result.buildings?.length,stages}));
 }catch(error){console.log(JSON.stringify({round:i,error:error.stack,stages}));}
}
