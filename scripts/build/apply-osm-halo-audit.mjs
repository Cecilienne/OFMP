import fs from 'node:fs';
import { categories } from '../../src/editor/model/model.js';
import { sourceHalo } from '../audit/osm-text-halos.mjs';
const file='assets/style-presets/osm-carto.style', bundle=JSON.parse(fs.readFileSync(file,'utf8')), changes=[];
function update(id,z,label,expected) {
  if(!label||!expected)return;
  for(const [key,value] of Object.entries(expected)) {
    if(typeof value==='number'&&!Number.isFinite(value))continue;
    if(label[key]!==value)changes.push({id,zoom:z,key,before:label[key],after:value});
    label[key]=value;
  }
}
for(const c of categories) {
  const style=bundle.styles[c.id];if(!style)continue;
  if(!style.label) {
    const first=Array.from({length:25},(_,z)=>z).find(z=>sourceHalo(c,z));
    if(first!==undefined)style.label={minZoom:first};
  }
  const z=Number(style.label?.minZoom??16);
  update(c.id,'base',style.label,sourceHalo(c,z));
  const ranges=bundle.display.styleRanges[c.id]||[], next=[];
  for(const row of ranges) {
    const cuts=[Number(row.minZoom),...Array.from({length:25},(_,i)=>i).filter(z=>z>row.minZoom&&z<=row.maxZoom)];
    let previous=null;
    for(let i=0;i<cuts.length;i++) {
      const part=structuredClone(row),z=cuts[i], expected=sourceHalo(c,Math.floor(z));
      part.minZoom=z;part.maxZoom=i+1<cuts.length?cuts[i+1]-.000001:row.maxZoom;
      update(c.id,z,part.style.label,expected);
      if(previous && JSON.stringify(previous.style)===JSON.stringify(part.style))previous.maxZoom=part.maxZoom;
      else {next.push(part);previous=part;}
    }
  }
  if(ranges.length)bundle.display.styleRanges[c.id]=next;
}
fs.writeFileSync(file,JSON.stringify(bundle,null,2)+'\n');
fs.mkdirSync('.workspace-artifacts/audit-evidence', { recursive: true });
fs.writeFileSync('.workspace-artifacts/audit-evidence/osm-halo-corrections-2026-10-24.json',JSON.stringify(changes,null,2)+'\n');
console.log(JSON.stringify({changedFields:changes.length,categories:[...new Set(changes.map(c=>c.id))]}));
