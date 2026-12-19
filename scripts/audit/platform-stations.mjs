import fs from 'node:fs/promises';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { createProject, addFeature } from '../../src/editor/model/model.js';
import { platformRails, applyPlatformPlan } from '../../src/editor/model/platforms.js';
import { platformPick, platformPlan, PLATFORM_DEFAULTS } from '../../src/editor/geometry/alignment/platform.js';
import { measuredPath, pathHit, pathPose } from '../../src/editor/geometry/alignment/turnout.js';
import { drawing } from '../../src/editor/render/render.js';
const out = new URL('../../.desktop-test/platform-stations/', import.meta.url);
await fs.mkdir(out,{recursive:true});
const specs={tokyo:{lat:35.6813,lon:139.7671,w:750,h:1250},'paris-est':{lat:48.8794,lon:2.3601,w:760,h:1250},
  'shanghai-hongqiao':{lat:31.196,lon:121.3162,w:950,h:1800}};
const summary=[];
for(const [name,spec]of Object.entries(specs)){
  const source=JSON.parse(await fs.readFile(new URL(`../../tests/fixtures/platform-stations/${name}.json`,import.meta.url),'utf8'));
  const project=createProject();project.name=name;project.extent={width:spec.w,height:spec.h};
  project.extensions.display.lodEnabled=false;
  const projectPoint=p=>({x:(p.lon-spec.lon)*111320*Math.cos(spec.lat*Math.PI/180)+spec.w/2,
    y:(spec.lat-p.lat)*111320+spec.h/2});
  const inside=p=>p.x>=0&&p.y>=0&&p.x<=spec.w&&p.y<=spec.h;
  const runs=[],platforms=[];
  for(const e of source.elements){
    if(!e.geometry?.length)continue;
    const points=e.geometry.map(projectPoint),tags=e.tags||{};
    if(tags.railway==='platform'){if(points.some(inside))platforms.push({id:e.id,points,tags});continue;}
    if(!['rail','subway','light_rail','tram'].includes(tags.railway))continue;
    // Keep only the station review window; retain a short support beyond its
    // border so that a long OSM way cannot inflate the model or fit time.
    let run=[];
    for(let i=0;i<points.length;i++){
      const p=points[i],near=p.x>=-100&&p.x<=spec.w+100&&p.y>=-100&&p.y<=spec.h+100;
      if(near){if(!run.length&&i)run.push(points[i-1]);run.push(p);}
      else if(run.length){run.push(p);if(run.length>1)runs.push({points:run,tags});run=[];}
    }
    if(run.length>1)runs.push({points:run,tags});
  }
  // OSM track sections are split at switches and tags. Only degree-two
  // endpoints at the same grade are stitched; no guessed cross-track join.
  const key=p=>`${Math.round(p.x*20)}:${Math.round(p.y*20)}`;
  const grade=t=>`${t.layer||0}:${t.tunnel==='yes'?'tunnel':t.bridge==='yes'?'bridge':'ground'}:${t.railway}`;
  for(let pass=0;pass<20;pass++){
    const ends=new Map();
    for(const r of runs)if(!r.dead)for(const end of [0,1]){
      const k=grade(r.tags)+':'+key(end?r.points.at(-1):r.points[0]);
      if(!ends.has(k))ends.set(k,[]);ends.get(k).push({r,end});
    }
    let joined=0;
    for(const list of ends.values())if(list.length===2){
      const [a,b]=list;if(a.r===b.r||a.r.dead||b.r.dead)continue;
      const pa=a.end?a.r.points:a.r.points.slice().reverse(),pb=b.end?b.r.points.slice().reverse():b.r.points;
      a.r.points=[...pa,...pb.slice(1)];b.r.dead=true;joined++;
    }
    if(!joined)break;
  }
  const shared=new Map();
  for(const r of runs.filter(r=>!r.dead)){
    const f=addFeature(project,r.tags.railway==='subway'?'metro':r.tags.railway==='tram'?'tram':'rail',r.points,{
      level:Number(r.tags.layer)||0,structure:r.tags.tunnel==='yes'?'tunnel':r.tags.bridge==='yes'?'bridge':'ground',
      extensions:{platformLocked:true},properties:{name:r.tags.name||''},
    });
    for(const i of [0,f.nodes.length-1]){const k=grade(r.tags)+':'+key(project.nodes[f.nodes[i]]);if(shared.has(k))f.nodes[i]=shared.get(k);else shared.set(k,f.nodes[i]);}
  }
  const rails=platformRails(project),targets=[];
  for(const p of platforms){
    const cx=p.points.reduce((s,p)=>s+p.x,0)/p.points.length,cy=p.points.reduce((s,p)=>s+p.y,0)/p.points.length;
    const q={x:cx,y:cy},pick=platformPick(rails,q,'island',50);
    if(!pick)continue;
    const stations=p.points.map(p=>pathHit(pick.first.path,p).station),length=Math.max(...stations)-Math.min(...stations);
    if(length<45)continue;
    const center=pathPose(pick.first.path,(Math.max(...stations)+Math.min(...stations))/2);
    // Retain the actual platform's transverse position, not a way's biased
    // centroid (closed OSM rings often repeat their first coordinate).
    const n={x:-Math.sin(center.angle),y:Math.cos(center.angle)},hit=pathHit(pick.second.path,center);
    const cursor={x:(center.x+hit.x)/2,y:(center.y+hit.y)/2};
    const candidate=platformPick(rails,cursor,'island',50);
    if(!candidate)continue;
    const ids=[candidate.first.id,candidate.second.id].sort().join('|');
    if(targets.some(t=>t.ids===ids))continue;
    targets.push({x:cursor.x,y:cursor.y,length,ids,source:p.id});
  }
  if(targets.length<10){
    const central={x:spec.w/2,y:spec.h/2};
    let nearby=rails.map(r=>({r,hit:pathHit(r.path,central)})).filter(r=>r.r.path.length>200&&r.hit.d<260);
    const groups=new Map();for(const a of nearby){const k=`${a.r.feature.level}:${a.r.feature.structure}`;if(!groups.has(k))groups.set(k,[]);groups.get(k).push(a);}
    nearby=[...groups.values()].sort((a,b)=>b.length-a.length)[0]||[];
    const heading=nearby[0]?.hit.angle||0;
    nearby.sort((a,b)=>(a.hit.x-b.hit.x)*-Math.sin(heading)+(a.hit.y-b.hit.y)*Math.cos(heading));
    for(let i=1;i<nearby.length;i++){
      const a=nearby[i-1],b=nearby[i],q={x:(a.hit.x+b.hit.x)/2,y:(a.hit.y+b.hit.y)/2},pick=platformPick(rails,q,'island',50);
      if(!pick)continue;
      const ids=[pick.first.id,pick.second.id].sort().join('|');if(targets.some(t=>t.ids===ids))continue;
      targets.push({...q,length:name==='shanghai-hongqiao'?450:220,ids});
    }
  }
  await fs.writeFile(new URL(name+'-input.ofmp',out),JSON.stringify(project));
  await fs.writeFile(new URL(name+'-targets.json',out),JSON.stringify(targets));
  const generated=[],failures=[];
  for(const target of targets){
    try{
      const rs=platformRails(project),pick=platformPick(rs,target,'island',50);
      const started=performance.now(),plan=platformPlan(rs,pick,{...PLATFORM_DEFAULTS.island,length:target.length},{final:true});
      if(!plan)throw Error('no surface');
      const platform=applyPlatformPlan(project,plan);
      generated.push({id:platform.id,source:target.source,length:plan.length,minWidth:Math.min(...plan.width),maxWidth:Math.max(...plan.width),ms:performance.now()-started});
    }catch(e){failures.push({target,error:e.message});}
  }
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${spec.w}" height="${spec.h}" viewBox="0 0 ${spec.w} ${spec.h}">${drawing(project,{scale:2,labels:false,background:true})}</svg>`;
  await fs.writeFile(new URL(name+'.svg',out),svg);await fs.writeFile(new URL(name+'.ofmp',out),JSON.stringify(project));
  summary.push({name,rails:rails.length,sourcePlatforms:platforms.length,generated,failures});
  console.log(name,rails.length,targets.length,generated.length,failures.length);
}
await fs.writeFile(new URL('results.json',out),JSON.stringify(summary,null,2));
