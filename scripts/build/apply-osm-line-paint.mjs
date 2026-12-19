import fs from 'node:fs';
import {categories} from "../../src/editor/model/model.js";
import {linePaint,bridgeCasing,bridgeBackground} from "../audit/osm-line-paint.mjs";
import {sourceCategory,authoredProperties,numberValue,carto} from "../audit/osm-layer-rules.mjs";
import {colour} from "../audit/osm-carto-source.mjs";
const file='assets/style-presets/osm-carto.style',bundle=JSON.parse(fs.readFileSync(file,'utf8'));
const fixed=c=>c.geometry==='line'&&(c.osm?.railway||c.osm?.admin_level||c.osm?.barrier||c.osm?.aeroway||c.id==='ferry'||['footway','cycleway','path','bridleway','steps','via_ferrata'].includes(c.id));
const report=[];
for(const c of categories.filter(fixed)){
 const mapping=sourceCategory(c),ranges=[];
 for(let z=0;z<=22;z++){
  const ground=linePaint(c,z);if(!ground)continue;
  const style={...ground,secondaryPattern:ground.secondaryPattern||'none',casingPattern:'none'};
  const structureStyles={ground:{...style},bridge:{...style},tunnel:{...style}};
  for(const structure of ['bridge','tunnel']){
   const paint=linePaint(c,z,structure);if(!paint)continue;
   structureStyles[structure]={...paint,secondaryPattern:paint.secondaryPattern||'none',casingPattern:'none'};
   if(structure==='bridge'){
    const casing=bridgeCasing(c,z);
    if(casing)Object.assign(structureStyles.bridge,{casingWidthPx:casing.widthPx,edgeColor:casing.color,casingPattern:'solid'});
    const background=bridgeBackground(c,z);
    if(background)Object.assign(structureStyles.bridge,{backgroundWidthPx:background.widthPx,backgroundColor:background.color});
   }
  }
  ranges.push({minZoom:z,maxZoom:z===22?24:z+.999999,style:{...style,structureStyles}});
 }
 if(!ranges.length){report.push({id:c.id,status:'no-authored-line'});continue;}
 // Layer-fixed screen widths implement Carto strokes; ordinary physical
 // road widths remain object-editable and are never copied into this pass.
 bundle.policies[c.id]={...bundle.policies[c.id],allowWidth:false};
 bundle.styles[c.id]={...bundle.styles[c.id],...ranges.at(-1).style,...(c.osm?.railway?{widthInterpolation:'linear'}:{})};
 bundle.display.styleRanges[c.id]=ranges;
 report.push({id:c.id,status:'source-applied',zooms:ranges.map(r=>r.minZoom)});
}
fs.writeFileSync(file,JSON.stringify(bundle,null,2)+'\n');
fs.mkdirSync('.workspace-artifacts/audit-evidence', { recursive: true });
fs.writeFileSync('.workspace-artifacts/audit-evidence/osm-line-paint.json',JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report));
