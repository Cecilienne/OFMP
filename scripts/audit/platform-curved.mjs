import fs from 'node:fs/promises';import{webcrypto}from'node:crypto';globalThis.crypto??=webcrypto;
import{createProject,addFeature}from'../../src/editor/model/model.js';
import{platformRails,applyPlatformPlan}from'../../src/editor/model/platforms.js';
import{platformPick,platformPlan,PLATFORM_DEFAULTS,transverseHit}from'../../src/editor/geometry/alignment/platform.js';
import{pathPose}from'../../src/editor/geometry/alignment/turnout.js';
import{selfIntersects}from'../../src/editor/geometry/engineering-connector.js';
import{drawing}from'../../src/editor/render/render.js';
const out=new URL('../../.desktop-test/platform-curved/',import.meta.url);await fs.mkdir(out,{recursive:true});
const results=[];
for(const radius of [500,1000,3000])for(const terminal of[false,true])for(const locked of['none','inner','outer'])for(const reversed of[false,true]){
 const name=`r${radius}-${terminal?'terminal':'through'}-${locked}-${reversed?'reverse':'forward'}`,p=createProject();
 p.extent={width:1800,height:1200};p.extensions.display.lodEnabled=false;p.name=name;
 for(let i=0;i<6;i++){
  const r=radius+i*4.8,ps=Array.from({length:101},(_,j)=>{const a=(j/100-.5)*Math.min(1.2,1100/radius);return{x:900+r*Math.sin(a),y:350+r*(1-Math.cos(a))+i*4.8}});
  const f=addFeature(p,'rail',reversed?ps.reverse():ps);if(locked==='inner'&&i===2||locked==='outer'&&i===3)f.extensions.platformLocked=true;
 }
 const rails=platformRails(p),a=rails[2],b=rails[3],station=terminal?a.path.length*.92:a.path.length*.5;
 const pose=pathPose(a.path,station),q=transverseHit(b.path,pose),cursor={x:(pose.x+q.x)/2,y:(pose.y+q.y)/2};
 const options={...PLATFORM_DEFAULTS.island,shape:'belly',length:300,minWidth:6,maxWidth:12};
 let result;
 try{
  const begin=performance.now(),pick=platformPick(rails,cursor),plan=platformPlan(rails,pick,options,{final:true});
  if(!plan)throw Error('no surface');
  const feature=applyPlatformPlan(p,plan),crossing=selfIntersects([...plan.points,plan.points[0]]);
  result={name,ms:performance.now()-begin,length:plan.length,minWidth:Math.min(...plan.width),maxWidth:Math.max(...plan.width),crossing,
    blocked:plan.blocked.length,feature:feature.id};
  await fs.writeFile(new URL(name+'.ofmp',out),JSON.stringify(p));
  await fs.writeFile(new URL(name+'.svg',out),`<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900" viewBox="200 280 1400 800">${drawing(p,{scale:3,labels:false})}</svg>`);
 }catch(e){result={name,error:e.message};}
 results.push(result);console.log(JSON.stringify(result));
}
await fs.writeFile(new URL('results.json',out),JSON.stringify(results,null,2));
