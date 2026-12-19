// Apply renderer adaptations requested for the editor, preserving the OSM
// integer-zoom source rules and the existing style file schema.
import fs from 'node:fs';
import { categories, category } from "../../src/editor/model/model.js";
import { isRoad } from "../../src/editor/model/catalog.js";
import { linePaint } from "../audit/osm-line-paint.mjs";
import { carto, numberValue } from "../audit/osm-layer-rules.mjs";
const file='assets/style-presets/osm-carto.style';
const bundle=JSON.parse(fs.readFileSync(file,'utf8'));
const equivalents={secondary:'primary',secondary_link:'primary',motorway_link:'motorway',trunk_link:'trunk',primary_link:'primary',tertiary_link:'tertiary'};
for(const c of categories.filter(c=>isRoad(c.id)&&bundle.policies[c.id]?.allowWidth!==false)) {
  const id=c.id, min=bundle.display.minZoom[id];
  if(!Number.isFinite(min))continue;
  const equivalent=equivalents[id]||id;
  const source=category(equivalent), first=linePaint(source,min);
  if(!first)continue;
  const normal=Math.max(12,min+1), existing=bundle.display.styleRanges[id]||[];
  const styleAt=z=>structuredClone(existing.filter(r=>r.minZoom<=z).at(-1)?.style||{});
  // OSM stroke variables include the full normal-road stroke at z12. That
  // value must not become the permanent minimum at every higher zoom.
  const floor=numberValue(carto.variables.get(`@${equivalent}-width-z11`))||first.widthPx;
  bundle.styles[id]={...bundle.styles[id],screenFloorPx:floor,widthInterpolation:'linear'};
  const ranges=[];
  for(let z=min;z<=22;z++) {
    const style=styleAt(z), simple=z<normal;
    let lowWidth=numberValue(carto.variables.get(`@${equivalent}-width-z${z}`));
    if(!Number.isFinite(lowWidth))lowWidth=linePaint(source,z)?.widthPx||floor;
    style.renderMode=simple?'line':'band';
    style.screenFloorPx=simple?lowWidth:floor;
    if(simple){
      const paint=linePaint(source,z);
      if(paint)style.color=paint.color;
      style.casingPattern='none';
      style.structureStyles=Object.fromEntries(['ground','bridge','tunnel'].map(kind=>[kind,{
        ...bundle.styles[id]?.structureStyles?.[kind],renderMode:'line',casingPattern:'none',screenFloorPx:lowWidth,
      }]));
    }
    ranges.push({minZoom:z,maxZoom:z===22?24:z+.999999,style});
  }
  bundle.display.styleRanges[id]=ranges;
}
// Station labels stay on one line as requested. Carto's 3em wrapping is not
// applied to names in this editor; explicit line breaks remain model text.
for(const id of ['rail_station','metro_station']) {
  bundle.styles[id].label={...bundle.styles[id].label,wrapWidthPx:0};
  for(const range of bundle.display.styleRanges[id]||[]) if(range.style.label)range.style.label.wrapWidthPx=0;
}
fs.writeFileSync(file,JSON.stringify(bundle,null,2)+'\n');
console.log('Updated OSM zoom transitions and station text.');
