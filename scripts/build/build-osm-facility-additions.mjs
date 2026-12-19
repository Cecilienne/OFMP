import fs from 'node:fs';
import { categories } from "../../src/editor/model/model.js";
import { linePaint } from "../audit/osm-line-paint.mjs";
import { sourceCategory, authoredProperties, numberValue, carto } from "../audit/osm-layer-rules.mjs";
import { colour } from "../audit/osm-carto-source.mjs";
const file='assets/style-presets/osm-carto.style';
const bundle=JSON.parse(fs.readFileSync(file,'utf8'));
const ids=['platform_area','building_train_station','airport_terminal','bridge_area',
  'cliff','ridge','arete','embankment','groyne','breakwater','pipeline','goods_conveyor','city_wall','power_line'];
const report=[];
const defaults={};
for(const id of ids){
  const c=categories.find(c=>c.id===id), mapping=sourceCategory(c),ranges=[];
  for(let z=0;z<=22;z++){
    let style;
    if(c.geometry==='line'){
      const paint=linePaint(c,z);
      if(paint)style={...paint,secondaryPattern:paint.secondaryPattern||'none',extraStrokes:paint.extraStrokes||[]};
    }
    else {
      const raw=Object.assign({},...mapping.layers.map(layer=>authoredProperties(mapping,z,layer,{way_pixels:65536}).result));
      const color=colour(carto,raw['polygon-fill']);
      if(color)style={color,widthM:0,...(raw['line-color']?{edgeColor:colour(carto,raw['line-color']),areaStrokeWidthPx:numberValue(raw['line-width'])||0}:{areaStrokeWidthPx:0})};
    }
    if(style)ranges.push({minZoom:z,maxZoom:z===22?24:z+.999999,style});
  }
  if(!ranges.length)throw Error('No authored paint for '+id);
  bundle.styles[id]={...ranges.at(-1).style,label:{minZoom:24}};
  bundle.policies[id]={allowColor:false,allowStyle:false,allowWidth:false};
  bundle.display.minZoom[id]=ranges[0].minZoom;
  bundle.display.styleRanges[id]=ranges;
  if(c.geometry==='line')defaults[id]=ranges.find(r=>r.minZoom===18)?.style||ranges.at(-1).style;
  report.push({id,name:c.name,tags:c.osm,minZoom:ranges[0].minZoom,layers:mapping.layers,style:ranges.at(-1).style});
}
fs.writeFileSync(file,JSON.stringify(bundle,null,2)+'\n');
fs.mkdirSync('.workspace-artifacts/audit-evidence', { recursive: true });
fs.writeFileSync('.workspace-artifacts/audit-evidence/facility-addition-styles.json',JSON.stringify(report,null,2)+'\n');
fs.writeFileSync('src/editor/model/facility-line-paint.js','// Generated from official OSM Carto rules by scripts/build/build-osm-facility-additions.mjs.\nexport const FACILITY_LINE_PAINT = '+JSON.stringify(defaults,null,2)+';\n');
console.log('OSM_ADDITION_STYLES_APPLIED',ids.length);
