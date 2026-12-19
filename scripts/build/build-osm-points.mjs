import fs from 'node:fs';
import path from 'node:path';
import { categories } from "../../src/editor/model/model.js";
import { readCarto, properties, colour } from "../audit/osm-carto-source.mjs";
import { sourceCategory, carto } from "../audit/osm-layer-rules.mjs";
const dir='test-fixtures/osm-carto-source';
const symbolRoot=path.resolve('..','OFMP-assets-archive','map-symbols');
const iconBounds=fs.existsSync(path.join(dir,'icon-bounds.json'))?JSON.parse(fs.readFileSync(path.join(dir,'icon-bounds.json'),'utf8')):{};
const out=[], files=new Set();
// These are the exact icons declared by OSM iD's tagging-schema presets.
// Carto has no point symbol for these tags; preserve its label threshold,
// or the editor's catalog threshold when no Carto label rule exists.
const idIcons = {
  rock:['temaki','boulder1.svg','natural/stone'],
  crossing:['temaki','crossing_markings-zebra.svg','highway/crossing'],
  parking_entrance:['maki','entrance-alt1.svg','amenity/parking_entrance'],
  school:['maki','school.svg','education/school'],
  attraction:['maki','star.svg','tourism/attraction'],
  zoo:['temaki','zoo.svg','tourism/zoo'],
  mall:['temaki','shopping_mall.svg','shop/mall'],
  platform_point:['temaki','sign_and_bench.svg','public_transport/_platform_point'],
};
const number=(v)=>v?.startsWith('@')?Number(carto.variables.get(v)):Number(v);
for(const c of categories.filter(c=>c.geometry==='point'&&c.group!=='标记'&&c.id!=='svg_text')) {
  const [key,value]=Object.entries(c.osm||{})[0]||[];
  const attrs={feature:key==='shop'?'shop':key+'_'+value,...c.osm,int_access:'yes',is_building:'no',station:c.id==='metro_station'?'subway':null,way_pixels:64};
  // Information is a family whose symbol depends on this tag. Use the OSM
  // default board for the catalog's generic information category.
  if(c.id==='information')attrs.information='board';
  const layers=sourceCategory(c).layers;
  const station=layers.includes('#stations');
  const entry={id:c.id,steps:[],limitations:[]};
  for(let z=0;z<=22;z++) {
    const all=layers.map(layer=>properties(carto,{...attrs,zoom:z},layer));
    const rawMarker=Object.assign({},...all.map(a=>a.result));
    const nozzle = Object.fromEntries(Object.entries(rawMarker).filter(([key])=>key.startsWith('nozzle/')).map(([key,value])=>[key.slice(7),value]));
    const marker = c.id==='fountain' ? {...rawMarker,...nozzle} : rawMarker;
    const origins=Object.assign({},...all.map(a=>a.origins));
    const text=station?marker:Object.assign({},properties(carto,{...attrs,zoom:z},'#text-point').result,properties(carto,{...attrs,zoom:z},'#text-low-priority').result);
    const svg=marker['marker-file']?.match(/url\(['"]([^'"]+)['"]\)/)?.[1];
    const size=number(marker['marker-width']);
    const color=colour(carto,marker['marker-fill']||marker['marker-line-color']);
    const components = [];
    const component = (props) => {
      const sizePx=number(props['marker-width']);
      if (sizePx>0) components.push({sizePx,color:colour(carto,props['marker-fill']),opacity:Number(props.opacity??1)});
    };
    if(c.id==='fountain'&&!svg&&Number.isFinite(size)) {component(rawMarker);component(nozzle);}
    if(c.id==='tree'&&Number.isFinite(size)) {
      component(rawMarker);
      const trunk=Object.fromEntries(Object.entries(rawMarker).filter(([key])=>key.startsWith('trunk/')).map(([key,value])=>[key.slice(6),value]));
      component(trunk);
    }
    const state={zoom:z,visible:!!(svg||Number.isFinite(size)),file:svg||null,size:Number.isFinite(size)?size:null,color,
      ...(components.length?{components}:{}),
      label:text['text-name']?{sizePx:number(text['text-size'])||10,color:colour(carto,text['text-fill'])||color,dy:number(text['text-dy'])||0,weight:text['text-face-name']?.includes('bold')?700:400,...(Number.isFinite(number(text['text-wrap-width']))?{wrapWidthPx:number(text['text-wrap-width'])}:{}),...(Number.isFinite(number(text['text-line-spacing']))?{lineSpacing:number(text['text-line-spacing'])}:{})}:null};
    if(z===0||JSON.stringify({...state,zoom:0})!==JSON.stringify({...entry.steps.at(-1),zoom:0}))entry.steps.push(state);
    if(svg)files.add(svg);
    if(svg&&!entry.source)entry.source=origins['marker-file'];
  }
  if(!entry.steps.some(s=>s.visible)&&idIcons[c.id]) {
    const [library,file,preset]=idIcons[c.id];
    const firstLabel=entry.steps.find(s=>s.label);
    const minZoom=firstLabel?.zoom??c.minZoom??15;
    entry.steps=Array.from({length:23},(_,zoom)=>{
      const old=entry.steps.filter(s=>s.zoom<=zoom).at(-1);
      return {...old,zoom,visible:zoom>=minZoom,library,file:zoom>=minZoom?`${library}/${file}`:null,size:zoom>=minZoom?15:null,color:old.color||c.color};
    }).filter((s,i,all)=>!i||JSON.stringify({...s,zoom:0})!==JSON.stringify({...all[i-1],zoom:0}));
    entry.iconPreset=preset;
    entry.source=`https://github.com/openstreetmap/id-tagging-schema/blob/main/data/presets/${preset}.json`;
    entry.limitations.push('OSM Carto 无独立点图标，采用 OSM iD 对应预设图标；图标显示级别沿用 Carto 文字规则，无文字规则时沿用编辑器分类默认值。');
    files.add(`${library}/${file}`);
  }
  if(['rail_station','metro_station'].includes(c.id))for(const step of entry.steps)if(step.label)step.label.wrapWidthPx=0;
  if(!entry.steps.some(s=>s.visible))entry.limitations.push('无独立 OSM 图标。');
  if(c.id==='information')entry.limitations.push('泛化分类使用 information=board；不同 information 标签须使用相应变体。');
  if(c.id==='airport')entry.limitations.push('当前分类按无 IATA/ICAO 编码的机场规则；有编码、受限权限的机场阈值不同。');
  if(c.id==='rail_crossing')entry.limitations.push('分类未携带 int_isminor，采用普通道口缩放规则。');
  if(c.id==='tower')entry.limitations.push('按无高度、无 tower:type 的通用塔规则；高度与类型另有规则。');
  out.push(entry);
}
fs.writeFileSync(path.join(dir,'point-audit.json'),JSON.stringify(out,null,2)+'\n');
fs.writeFileSync(path.join(dir,'point-assets.json'),JSON.stringify([...files].sort(),null,2)+'\n');
const simpleStep = step => !step.components?.length && step.visible && ((!step.file && Number(step.size) > 0) || /\/square4_in6\.svg$/.test(step.file));
if(process.argv.includes('--apply') || process.argv.includes('--apply-simplification')) {
  const file='assets/style-presets/osm-carto.style',bundle=JSON.parse(fs.readFileSync(file,'utf8'));
  const selectedEntries = out.filter(entry=>entry.id!=='custom_point'&&(!process.argv.includes('--apply-simplification') ||
    categories.find(c=>c.id===entry.id)?.group==='设施'&&entry.steps.some(s=>simpleStep(s)||s.components?.length)));
  const sources = new Map();
  await Promise.all([...new Set(selectedEntries.flatMap(entry=>entry.steps.filter(s=>s.file&&!simpleStep(s)).map(s=>s.file)))].map(async file=>{
    const archive=path.join(symbolRoot,selectedEntries.flatMap(e=>e.steps).find(s=>s.file===file)?.library||'osm-carto',path.basename(file));
    const cached=path.join(dir,file);
    // Preserve the official path namespace. Flat archives can contain a
    // different icon with the same basename (notably bar.svg).
    if(fs.existsSync(cached))sources.set(file,fs.readFileSync(cached,'utf8'));
    else if(fs.existsSync(archive))sources.set(file,fs.readFileSync(archive,'utf8'));
    else throw Error('Missing checked official SVG source: '+file);
  }));
  function paint(step, entry) {
    const style={iconVisible:step.visible};
    if(step.color)style.color=step.color;
    const simple = entry.steps.filter(simpleStep);
    if (simple.length) {
      style.iconSimplifyZoom = entry.steps.find(s => s.zoom > simple.at(-1).zoom && s.visible && s.file && !simpleStep(s))?.zoom ?? 25;
      style.iconSimplifyShape = simple[0].file ? 'square' : 'circle';
    }
    if(step.components?.length) {
      const width=Math.max(...step.components.map(c=>c.sizePx));
      style.iconSvg=`<svg viewBox="${-width/2} ${-width/2} ${width} ${width}">${step.components.map(c=>`<circle r="${c.sizePx/2}" fill="${c.color}" opacity="${c.opacity}"/>`).join('')}</svg>`;
      style.iconSizePx=width;style.iconSimplifyZoom=0;
    } else if(simpleStep(step)) {
      style.iconSizePx = step.file ? 4 : step.size;
      const size=style.iconSizePx;
      style.iconSvg=style.iconSimplifyShape==='square'
        ? `<svg viewBox="0 0 ${size} ${size}"><rect width="${size}" height="${size}" fill="${step.color}"/></svg>`
        : `<svg viewBox="${-size/2} ${-size/2} ${size} ${size}"><circle r="${size/2}" fill="${step.color}"/></svg>`;
    } else if(step.file) {
      const raw=sources.get(step.file);
      const match=raw.match(/<svg\b[\s\S]*?<\/svg>/i)?.[0];
      if(!match)throw Error('Invalid SVG '+step.file);
      style.iconSvg=step.color?match.replace(/\s(?:fill|stroke)="(?!none")[^"]+"/g,m=>m.replace(/"[^"]+"/,`"${step.color}"`)):match;
      if(!/^<svg\b[^>]*\sfill=/.test(style.iconSvg))style.iconSvg=style.iconSvg.replace(/<svg\b/,`<svg fill="${step.color||'#000000'}"`);
      const viewBox=match.match(/viewBox="([^"]+)"/)?.[1]?.split(/\s+/).map(Number);
      const bounds=iconBounds[step.file];
      if(bounds&&viewBox)style.iconSvg=style.iconSvg.replace(/viewBox="[^"]+"/,`viewBox="${bounds.x+(bounds.width-viewBox[2])/2} ${bounds.y+(bounds.height-viewBox[3])/2} ${viewBox[2]} ${viewBox[3]}"`);
      style.iconSizePx=step.size??viewBox?.[2]??Number(match.match(/\bwidth="([\d.]+)"/)?.[1])??14;
    }
    style.label=step.label ? {...step.label,position:step.label.dy>0?'below':'auto',
      minZoom:step.zoom,offsetPx:0,opacity:1} : {opacity:0};
    return style;
  }
  for(const entry of selectedEntries) {
    if (process.argv.includes('--apply-simplification')) {
      const base = paint(entry.steps.at(-1), entry);
      bundle.styles[entry.id] = { ...bundle.styles[entry.id], ...base };
      const old = bundle.display.styleRanges[entry.id] || [];
      const boundaries = [...new Set([0, 25, ...entry.steps.map(s => s.zoom),
        ...old.map(r => r.minZoom)])].sort((a,b) => a-b);
      bundle.display.styleRanges[entry.id] = boundaries.slice(0,-1).map((zoom,i) => {
        const previous = old.filter(r => r.minZoom <= zoom).at(-1)?.style || {};
        const source = entry.steps.filter(s => s.zoom <= zoom).at(-1);
        const appearance = paint(source, entry);
        const style = { ...previous, ...appearance };
        if (simpleStep(source)) delete style.iconSvg;
        return { minZoom: zoom, maxZoom: boundaries[i+1]-.001, style };
      });
      console.log(JSON.stringify({id:entry.id,simple:entry.steps.filter(simpleStep).map(s=>({zoom:s.zoom,size:s.file?4:s.size})),threshold:base.iconSimplifyZoom,source:entry.source}));
      continue;
    }
    const visible=entry.steps.find(s=>s.visible),label=entry.steps.find(s=>s.label);
    bundle.display.minZoom[entry.id]=visible?.zoom??label?.zoom??24;
    bundle.styles[entry.id]={...bundle.styles[entry.id],...paint(entry.steps.at(-1),entry),label:{...bundle.styles[entry.id]?.label,...(label?{...label.label,position:label.label.dy>0?'below':'auto',minZoom:label.zoom}:{minZoom:24})}};
    bundle.display.styleRanges[entry.id]=entry.steps.map((s,i)=>({minZoom:s.zoom,maxZoom:Math.min(24,(entry.steps[i+1]?.zoom??25)-0.001),style:{...paint(s,entry),label:{...(s.label||{}),position:s.label?.dy>0?'below':'auto',minZoom:s.label?s.zoom:24}}}));
    // SVG shape/colour is shared by the layer, never a local point override.
    bundle.policies[entry.id]={allowColor:false,allowStyle:false,allowWidth:false};
  }
  fs.writeFileSync(file,JSON.stringify(bundle,null,2)+'\n');
}
console.log(JSON.stringify({categories:out.length,assets:files.size,withoutIcon:out.filter(a=>!a.steps.some(s=>s.visible)).map(a=>a.id)},null,2));
