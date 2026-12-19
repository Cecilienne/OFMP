import fs from 'node:fs/promises';
import {categories} from '../../src/editor/model/model.js';
import {styleRange} from '../../src/editor/model/style-resolver.js';
import {sourceCategory,layerBounds,carto} from './osm-layer-rules.mjs';
import {matches} from './osm-carto-source.mjs';

const output='.desktop-test/refinements-2026-10-28',write=process.argv.includes('--write');
await fs.mkdir(output,{recursive:true});
const numbers=[...new Set([0,1,...carto.rules.flatMap(r=>[...r.selector.matchAll(/way_pixels\s*(?:>|>=|<=|<|=)\s*([\d.]+)/g)].flatMap(m=>[Number(m[1]),Number(m[1])+0.001])),1e20])].sort((a,b)=>a-b);
const areaRules=[];
const zoomFloor=r=>Math.max(0,...[...r.selector.matchAll(/\[zoom\s*(?:>=|=|>)\s*(\d+)\]/g)].map(m=>Number(m[1])));
const textRules=carto.rules.filter(r=>r.key==='text-name').sort((a,b)=>zoomFloor(a)-zoomFloor(b)||(a.selector.match(/\[/g)||[]).length-(b.selector.match(/\[/g)||[]).length||a.order-b.order);
for(const c of categories.filter(c=>c.geometry==='polygon'&&!c.id.startsWith('custom_')&&!c.id.startsWith('svg_'))){
  const mapping=sourceCategory(c),layers=mapping.layers.filter(l=>/text/.test(l));if(!layers.length)continue;
  const rules=[];
  for(let z=0;z<=24;z++){
    let min=1e30,origin=null;
    const attrs={...mapping.attrs,zoom:z};
    const candidates=layers.map(layer=>{
      const bounds=layerBounds.get(layer);if(!bounds||z<bounds.min||z>bounds.max)return [];
      return textRules.filter(r=>r.selector.match(/#[\w-]+/)?.[0]===layer&&matches(r.selector.replace(/\[way_pixels[^\]]+\]/g,''),attrs));
    });
    for(const n of numbers){
      for(const rules of candidates){const rule=rules.filter(r=>matches(r.selector,{...attrs,way_pixels:n})).at(-1);if(rule&&rule.value!=='""'){min=n;origin=`${rule.file}:${rule.line} ${rule.selector}`;break}}
      if(min<1e30)break;
    }
      rules.push({z,min:min<1e30?Math.floor(min):min,origin});
  }
  if(rules.some(r=>r.min>0&&r.min<1e30))areaRules.push({id:c.id,name:c.name,rules});
}
await fs.writeFile(output+'/polygon-label-area-rules.json',JSON.stringify(areaRules,null,2));
const darken=color=>{
  if(!/^#[\da-f]{6}$/i.test(color||''))return color;
  const channels=[1,3,5].map(i=>parseInt(color.slice(i,i+2),16)),peak=Math.max(...channels),floor=Math.min(...channels);
  if(peak<65)return color;
  return '#'+channels.map(v=>Math.round(24+(v-floor)*.24+Math.min(22,floor*.09)).toString(16).padStart(2,'0')).join('');
};
const changed=[];
for(const name of['osm-carto','gray','dark']){
  const file='assets/style-presets/'+name+'.style',before=await fs.readFile(file,'utf8'),b=JSON.parse(before),p={styles:b.styles,extensions:{display:b.display}};
  b.display.maxZoom??={};b.display.maxZoom.label_city=14;b.styles.label_city.label.maxZoom=14;
  b.display.styleRanges.label_city=(b.display.styleRanges.label_city||[]).filter(r=>r.minZoom<=14).map(r=>({...r,maxZoom:Math.min(14,r.maxZoom)}));
  for(const r of b.display.styleRanges.label_city||[])if(r.style.label)r.style.label.maxZoom=14;
  if(name==='gray')for(const c of categories.filter(c=>c.group==='建筑')){
    b.display.minZoom[c.id]=16;b.styles[c.id].label.minZoom=Math.max(16,b.styles[c.id].label.minZoom||0);
    b.display.styleRanges[c.id]=(b.display.styleRanges[c.id]||[]).filter(r=>r.maxZoom>=16).map(r=>({...r,minZoom:Math.max(16,r.minZoom),style:{...r.style,label:{...r.style.label,minZoom:Math.max(16,r.style.label?.minZoom||0)}}}));
  }
  for(const {id,rules}of areaRules){
    const first=rules.find(r=>r.min<1e30),building=categories.find(c=>c.id===id)?.group==='建筑';
    if(first){b.styles[id].label={...b.styles[id].label,minZoom:Math.max(first.z,name!=='osm-carto'&&building?16:0),areaMinPx:first.min}}
    const original=b.display.styleRanges[id]||[],stops=new Set([0,25]);
    for(let i=1;i<rules.length;i++)if(rules[i].min!==rules[i-1].min)stops.add(i);
    for(const r of original){stops.add(r.minZoom);if(r.maxZoom<24)stops.add(Math.round((r.maxZoom+.000001)*1e6)/1e6)}
    const sorted=[...stops].filter(n=>n>=0&&n<=25).sort((a,b)=>a-b),ranges=[];
    for(let i=0;i<sorted.length-1;i++){
      const min=sorted[i],max=Math.min(24,sorted[i+1]-.000001);if(max<min)continue;
      const old=styleRange(p,id,min+.0000001)||{},threshold=rules[Math.min(24,Math.floor(min))].min;
      if(threshold>=1e30&&min<(b.styles[id].label.minZoom||0)&&Object.keys(old).every(k=>k==='label')&&Object.keys(old.label||{}).every(k=>k==='areaMinPx'))continue;
      const style={...old,label:{...old.label,areaMinPx:threshold}};
      if(style.label.minZoom!=null)style.label.minZoom=Math.max(style.label.minZoom,b.styles[id].label.minZoom||0);
      const prior=ranges.at(-1);if(prior&&JSON.stringify(prior.style)===JSON.stringify(style))prior.maxZoom=max;else ranges.push({minZoom:min,maxZoom:max,style});
    }
    b.display.styleRanges[id]=ranges;
  }
  // Area and banded line borders use the same visible outside thickness.
  b.styles.plaza.areaStrokeWidthPx=2;b.styles.plaza.edgeColor=b.styles.pedestrian.edgeColor;
  b.styles.pedestrian.edgeWidthPx=1;for(const r of b.display.styleRanges.pedestrian||[])r.style.edgeWidthPx=1;
  for(const r of b.display.styleRanges.plaza||[])r.style={...r.style,areaStrokeWidthPx:2,edgeColor:(styleRange(p,'pedestrian',r.minZoom)||{}).edgeColor||b.styles.pedestrian.edgeColor};
  if(name==='dark')for(const c of categories.filter(c=>c.group==='用地')){
    const base=b.styles[c.id];
    const paint=style=>{
      if(style.color)style.color=c.id==='residential'?b.theme.background:darken(style.color);
      if(style.edgeColor)style.edgeColor=darken(style.edgeColor);
      if(style.fillPattern){style.fillPattern={...style.fillPattern,background:c.id==='residential'?b.theme.background:darken(style.fillPattern.background||style.color||base.color)}}
      if(style.label)style.label={...style.label,color:'#b5c2bc',haloColor:b.theme.background,haloPx:style.label.haloPx??1};
    };
    paint(base);for(const r of b.display.styleRanges[c.id]||[])paint(r.style);
  }
  if(name==='dark'){
    b.styles.plaza.edgeColor=b.styles.pedestrian.edgeColor;
    for(const r of b.display.styleRanges.plaza||[])r.style.edgeColor=(styleRange(p,'pedestrian',r.minZoom)||{}).edgeColor||b.styles.pedestrian.edgeColor;
  }
  if(write){await fs.writeFile(output+'/'+name+'-before.style',before,{flag:'wx'}).catch(e=>{if(e.code!=='EEXIST')throw e});await fs.writeFile(file,JSON.stringify(b,null,2)+'\n')}
  changed.push({name,areaRuleLayers:areaRules.length,landLayers:categories.filter(c=>c.group==='用地').length});
}
console.log(JSON.stringify({write,changed}));
