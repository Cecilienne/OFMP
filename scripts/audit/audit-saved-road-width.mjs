import fs from 'node:fs';
import {deriveSmartProject} from "../../src/smart-roads/model/derived-project.js";
import {resolvedStyle} from "../../src/editor/model/style-resolver.js";
import {roadWidth,roadEdgeWidth} from "../../src/editor/render/road-width.js";
import {smartMemberPart} from "../../src/smart-roads/model/smart-member.js";
import {isRoad} from "../../src/editor/model/catalog.js";
const file=process.argv[2] || 'C:/Users/18169/Downloads/pinchen.ofmp';
const p=JSON.parse(fs.readFileSync(file,'utf8')),scene=deriveSmartProject(p);
const unusual=p.features.filter(f=>isRoad(f.category)).flatMap(f=>{
  const entries=Object.entries(f.style||{}).filter(([k])=>!['color','widthM','startCap','endCap','pattern','opacity'].includes(k));
  return entries.length?[{id:f.id,category:f.category,style:Object.fromEntries(entries)}]:[];
});
const rows=p.features.filter(f=>f.extensions?.smartRoad?.enabled).map(f=>{
  const pr=f.extensions.smartRoad;
  const children=scene.smartBands.get(f.id)?.filter(c=>(c.extensions?.smartPart||smartMemberPart(c))?.role==='main')||[];
  const nodes=f.nodes.map(id=>p.nodes[id]);
  return {id:f.id,category:f.category,name:f.name||f.properties?.name,style:f.style,profile:{mode:pr.mode,forward:pr.forwardWidth,backward:pr.backwardWidth,median:pr.medianWidth},center:{x:nodes.reduce((a,q)=>a+q.x,0)/nodes.length,y:nodes.reduce((a,q)=>a+q.y,0)/nodes.length},children:children.map(c=>{
    const part=c.extensions?.smartPart||smartMemberPart(c);
    return {id:c.id,category:c.category,part,style:c.style,widths:[12,14,15,16].map(z=>{
      const scale=2**z/156543.033928,s=resolvedStyle(scene,c,z);
      return{z,widthM:s.widthM,widthPx:s.widthPx,screenFloorPx:s.screenFloorPx,renderMode:s.renderMode,fillPx:roadWidth(scene,c,scale,s)*scale,edgePx:roadEdgeWidth(scene,c,scale)*scale};
    })};
  })};
});
fs.writeFileSync('.tmp-latest-width-audit.json',JSON.stringify({file,featureCount:p.features.length,unusual,rows},null,2));
console.log(JSON.stringify({file,unusual,rows:rows.map(r=>({...r,children:r.children.map(c=>({id:c.id,category:c.category,band:c.part.band,offset:c.part.offset,width:c.style.widthM,materialized:c.part.materialized,widths:c.widths}))}))},null,2));
