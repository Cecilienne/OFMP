import fs from 'node:fs/promises';
import { webcrypto } from 'node:crypto';
globalThis.crypto??=webcrypto;
import {createProject,addFeature} from '../../src/editor/model/model.js';
import {platformRails,applyPlatformPlan} from '../../src/editor/model/platforms.js';
import {platformPick,platformPlan,PLATFORM_DEFAULTS,transverseHit} from '../../src/editor/geometry/alignment/platform.js';
import {pathHit,pathPose} from '../../src/editor/geometry/alignment/turnout.js';
import {drawing}from '../../src/editor/render/render.js';
const output=new URL('../../.desktop-test/platform-construction/',import.meta.url);await fs.mkdir(output,{recursive:true});
const summary=[];
// The starting geometry contains only straight parallel tracks, not copied
// station throats. Platforms, widths and locks construct the final yard.
for(const[name,count,length,shape]of [['hongqiao',16,450,'straight'],['tokyo',10,300,'straight'],['paris-est',15,300,'belly']]){
 const p=createProject();p.name=name+'-construction';p.extent={width:1300,height:650};p.extensions.display.lodEnabled=false;
 const tracks=[];for(let i=0;i<count*2;i++)tracks.push(addFeature(p,'rail',[{x:40,y:210+i*4.8},{x:1260,y:210+i*4.8}]));
 const steps=[];
 await fs.writeFile(new URL(name+'-input.ofmp',output),JSON.stringify(p));
 for(let i=0;i<count;i++){
  const rails=platformRails(p),a=rails.find(r=>r.id===tracks[i*2].id),b=rails.find(r=>r.id===tracks[i*2+1].id);
  const centerX=name==='paris-est'?600+(i%4)*15:650;
  const hitA=transverseHit(a.path,{x:centerX,y:0,angle:0},1500),hitB=transverseHit(b.path,hitA,1500);
  const cursor={x:(hitA.x+hitB.x)/2,y:(hitA.y+hitB.y)/2};
  const options={...PLATFORM_DEFAULTS.island,length:length+(name==='paris-est'?(i%4)*15:0),shape,
    width:name==='tokyo'?8:12,minWidth:6,maxWidth:name==='paris-est'?10:12};
  const started=performance.now(),pick=platformPick(rails,cursor,'island',60);
  const plan=platformPlan(rails,pick,options,{final:true});
  if(!plan)throw Error(`${name} ${i}: no platform`);
  const f=applyPlatformPlan(p,plan);
  tracks[i*2].extensions.platformLocked=true;tracks[i*2+1].extensions.platformLocked=true;
  steps.push({index:i,ms:performance.now()-started,minWidth:Math.min(...plan.width),maxWidth:Math.max(...plan.width),
    changes:plan.changes.length,blocked:plan.blocked,length:plan.length,start:f.extensions.railwayPlatform.center[0],end:f.extensions.railwayPlatform.center.at(-1)});
  console.log(name,i,Math.round(steps.at(-1).ms),steps.at(-1).minWidth.toFixed(2),steps.at(-1).maxWidth.toFixed(2),plan.blocked.length,
    tracks.findIndex(f=>f.id===pick.first.id),tracks.findIndex(f=>f.id===pick.second.id));
 }
 await fs.writeFile(new URL(name+'.ofmp',output),JSON.stringify(p));
 await fs.writeFile(new URL(name+'.svg',output),`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 120 1300 500" width="1600" height="615">${drawing(p,{scale:2,background:true,labels:false})}</svg>`);
 summary.push({name,steps});
}
await fs.writeFile(new URL('results.json',output),JSON.stringify(summary,null,2));
