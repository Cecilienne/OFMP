import {carto,sourceCategory,authoredProperties,numberValue,layerBounds} from "./osm-layer-rules.mjs";
import {properties,colour} from "./osm-carto-source.mjs";
import fs from 'node:fs';
import path from 'node:path';
const symbolRoot=path.resolve('..','OFMP-assets-archive','map-symbols');
const array=value=>String(value||'').split(',').map(Number).filter(Number.isFinite);
const surfaceCarto={...carto,rules:carto.rules.filter(r=>!r.selector.includes('::casing')&&!r.selector.includes('::halo')&&!r.selector.includes('::bridges_and_tunnels_background')),layers:new Map()};
const barrierFeatureCarto={...surfaceCarto,rules:surfaceCarto.rules.filter(r=>r.selector.includes('[feature')),layers:new Map()};
const attachmentCartos=new Map();
const attachmentCarto=name=>{
 if(!attachmentCartos.has(name))attachmentCartos.set(name,{...carto,rules:carto.rules.filter(r=>r.selector.includes('::'+name)),layers:new Map()});
 return attachmentCartos.get(name);
};
function paint(raw,prefix=''){
  const color=colour(carto,raw[prefix+'line-color']),width=numberValue(raw[prefix+'line-width']);
  if(!color||!(width>0))return null;
  const dash=raw[prefix+'line-dasharray'];
  return {color,widthPx:width,renderMode:'line',pattern:dash&&dash!=='none'?'dashed':'solid',dashUnits:'px',
    ...(dash&&dash!=='none'?{dashArray:array(dash)}:{})};
}
export function linePaint(c,zoom,structure='ground'){
 const mapping=sourceCategory(c);
 if(mapping.tags.admin_level){
  const layer=zoom<8?'#admin-low-zoom':zoom<13?'#admin-mid-zoom':'#admin-high-zoom';
  if(zoom<(layerBounds.get(layer)?.min??0))return null;
  const attachment=name=>properties(attachmentCarto(name),
     {...mapping.attrs,zoom,admin_level:String(mapping.tags.admin_level)},layer).result;
  const wide=paint(attachment('wideline')),thin=paint(attachment('narrowline'),'thin/')||paint(attachment('narrowline'));
  if(wide)return {...wide,opacity:.5,...(thin?{secondaryColor:thin.color,secondaryWidthRatio:thin.widthPx/wide.widthPx,
    secondaryPattern:thin.pattern,secondaryDashArray:thin.dashArray||[1,0]}:{})};
  return paint(attachment('firstline'));
 }
 let layers=mapping.layers;
 if(mapping.tags.railway||mapping.tags.highway)layers=structure==='ground'?mapping.layers.filter(l=>l!=='#roads-casing'):[structure==='tunnel'?'#tunnels':'#bridges'];
 let result=null;
 for(const layer of layers){
   const bounds=layerBounds.get(layer);if(bounds&&(zoom<bounds.min||zoom>bounds.max))continue;
   const attrs={...mapping.attrs,zoom,int_bridge_tunnel:structure==='ground'?'no':structure};
   const raw={...properties(surfaceCarto,attrs,layer).result};
   // A later generic zoom condition cannot override the subtype's authored
   // colour. Resolve barrier feature rules after the generic barrier stroke.
   if(mapping.tags.barrier)Object.assign(raw,properties(barrierFeatureCarto,attrs,layer).result);
   const texture=raw['line-pattern-file']?.match(/url\(['"]([^'"]+)['"]\)/)?.[1];
   if(texture){
     const svg=fs.readFileSync(path.join(symbolRoot,'osm-carto',path.basename(texture)),'utf8');
     result={color:'#999999',widthPx:1,renderMode:'line',pattern:'solid',linePattern:{svg}};
     continue;
   }
   const main=paint(raw,'dark/')||paint(raw)||paint(raw,'line/');
   if(!main)continue;
   result=main;
   const light=paint(raw,'light/')||paint(raw,'dash/')||paint(raw,'barrier/');
   if(light)Object.assign(result,{secondaryColor:light.color,secondaryWidthRatio:light.widthPx/main.widthPx,
     secondaryPattern:light.pattern,secondaryDashArray:light.dashArray||[1,0]});
   const center=paint(raw,'center/');
   if(center)result.extraStrokes=[{color:center.color,widthPx:center.widthPx,...(center.dashArray?{dashArray:center.dashArray}:{})}];
 }
 return result;
}
export function bridgeCasing(c,zoom){
 const mapping=sourceCategory(c),subset=attachmentCarto('casing');
 return paint(properties(subset,{...mapping.attrs,zoom,int_bridge_tunnel:'bridge'},'#bridges').result);
}
export function bridgeBackground(c,zoom){
 const mapping=sourceCategory(c),subset=attachmentCarto('bridges_and_tunnels_background');
 return paint(properties(subset,{...mapping.attrs,zoom,int_bridge_tunnel:'bridge'},'#bridges').result);
}
