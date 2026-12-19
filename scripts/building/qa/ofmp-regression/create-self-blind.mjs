import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomInt } from "node:crypto";
import { createSeededRandom, insetRing, placeTemplate, readPack, ringInside, ringsOverlap, ringCrossesRoad } from "../../../../src/building/src/ofmp-generator.mjs";
import { polygonArea, bounds } from "../../../../src/building/src/geometry.mjs";
import { sameSourceLayout } from "./source-layout-holdout.mjs";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const arg=(name,fallback)=>process.argv.find(v=>v.startsWith(`--${name}=`))?.slice(name.length+3)??fallback;
const round=arg("round","1");
const out=path.join(root,`../OFMP-archive-2026-11-06/deprecated/experiments/building_generater-workbench/realness-20261025/self-blind${round==="1"?"":`-${round}`}`);
await fs.mkdir(out,{recursive:true});
const styles=["japan","europe","north-america","china","global-mixed-residential","global-commercial","global-office","global-industrial"];
const key=[]; const rows=[];
const meters=ring=>ring.map(([x,y])=>({x:x/10,y:y/10}));
function fingerprint(template){
  const all=template.buildings.flatMap(b=>b.ring_dm); const x=all.reduce((n,p)=>n+p[0],0)/all.length;const y=all.reduce((n,p)=>n+p[1],0)/all.length;
  return template.buildings.map(b=>b.ring_dm.map(p=>`${Math.round(p[0]-x)},${Math.round(p[1]-y)}`).sort().join(";")).sort().join("|");
}
for(const style of styles){
  const pack=await readPack(path.join(root,"../OFMP-archive-2026-11-06/deprecated/tools-building_generater/data",style,"templates-v1.ogb.br"));
  const random=createSeededRandom(`blind-source-20261025-${style}${round==="1"?"":`-${round}`}`);
  const order=pack.templates.map((template,index)=>({template,index,order:random()})).sort((a,b)=>a.order-b.order);
  let found=null;
  for(const {template,index} of order){
    const outer=meters(template.ring_dm);const a=polygonArea(outer);const b=bounds(outer);
    if(a<4500||a>16000||Math.max(b.maxX-b.minX,b.maxY-b.minY)>245)continue;
    const target=insetRing(outer,new Array(outer.length-1).fill(6)).ring;
    if(target.length<4)continue;
    const real=template.buildings.map(b=>meters(b.ring_dm));
    if(round!=="1"&&["global-office","global-industrial"].includes(style)&&real.length<3)continue;
    if(!real.every(r=>ringInside(target,r))||real.some((r,i)=>real.slice(i+1).some(other=>ringsOverlap(r,other))))continue;
    const coverage=real.reduce((n,r)=>n+polygonArea(r),0)/polygonArea(target);
    if(style==="global-commercial"&&coverage<0.5)continue;
    const internal=["china","global-commercial","global-office","global-industrial"].includes(style)?[]:(template.internal_roads??[]).map(r=>({points:meters(r.points_dm),widthM:3,deadEnd:r.dead_end}));
    if(ringCrossesRoad(real,internal))continue;
    const excluded=fingerprint(template);
    const library={...pack,templates:pack.templates.filter(t=>fingerprint(t)!==excluded&&!sameSourceLayout(template,t))};
    try{
      const generated=placeTemplate(library,target,{roads:internal,qualityFirst:false,random:createSeededRandom(`blind-generation-20261025-${style}${round==="1"?"":`-${round}`}`)});
      const generatedSourceIndices=[...new Set(generated.sourceTemplateIndexes??[generated.index])].map(i=>pack.templates.indexOf(library.templates[i]));
      found={style,index,outer,target,internal,real,generated:generated.buildings,generatedSourceIndices,excluded:pack.templates.length-library.templates.length};
      break;
    }catch{}
  }
  if(!found)throw Error(`No usable withheld block for ${style}`);
  const generatedSide=randomInt(2)===0?"A":"B";
  key.push({style,generatedSide,sourceIndex:found.index,generatedSourceIndices:found.generatedSourceIndices,excludedNearDuplicateTemplates:found.excluded});
  rows.push({...found,panels:generatedSide==="A"?[found.generated,found.real]:[found.real,found.generated]});
  console.log(`Prepared ${style}`);
}
function panel(row,buildings,label,x,y){
  const b=bounds(row.outer),cx=(b.minX+b.maxX)/2,cy=(b.minY+b.maxY)/2,s=1.4;
  const pts=r=>r.map(p=>`${(x+245+(p.x-cx)*s).toFixed(2)},${(y+195-(p.y-cy)*s).toFixed(2)}`).join(" ");
  const roads=`<polyline points="${pts(row.outer)}" fill="none" stroke="#bbb8b0" stroke-width="9.8" stroke-linejoin="round"/><polyline points="${pts(row.outer)}" fill="none" stroke="white" stroke-width="8.4" stroke-linejoin="round"/>`+row.internal.map(r=>`<polyline points="${pts(r.points)}" fill="none" stroke="white" stroke-width="4.2" stroke-linecap="round"/>`).join("");
  return `<g><rect x="${x}" y="${y}" width="490" height="365" rx="8" fill="#f7f5f0" stroke="#d3cec5"/><text x="${x+12}" y="${y+23}" font-family="sans-serif" font-size="17">${row.style} · ${label}</text>${roads}${buildings.map(r=>`<polygon points="${pts(r)}" fill="#c8c5bf" stroke="#807b72" stroke-width=".65"/>`).join("")}<path d="M${x+400} ${y+337}h70" stroke="#555" stroke-width="2"/><text x="${x+400}" y="${y+331}" font-family="sans-serif" font-size="10">50 m</text></g>`;
}
for(let sheet=0;sheet<2;sheet++){
  const subset=rows.slice(sheet*4,sheet*4+4);
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="1010" height="1520"><rect width="100%" height="100%" fill="#eeebe5"/><text x="12" y="25" font-family="sans-serif" font-size="17">Unrevealed A/B review · fixed 1.4 px/m</text>${subset.flatMap((r,i)=>r.panels.map((bs,j)=>panel(r,bs,j?"B":"A",10+j*500,42+i*370))).join("")}</svg>`;
  await fs.writeFile(path.join(out,`blind-${sheet+1}.svg`),svg);
}
await fs.writeFile(path.join(out,"private-key.json"),JSON.stringify(key));
await fs.writeFile(path.join(out,"method.json"),JSON.stringify({method:"leave-one-layout-out; remove exact hashes and rigidly matching complete layouts within 1m, regardless of translation, rotation or ring starting vertex; not a geographic holdout",styles,unifiedPixelsPerMeter:1.4}));
console.log(out);
