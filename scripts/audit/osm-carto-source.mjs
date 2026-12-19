// Read the checked-in official CartoCSS source. This deliberately extracts
// authored rules, rather than guessing a zoom from a category name.
import fs from 'node:fs';
import path from 'node:path';
export function readCarto(directory) {
  const rules = [], variables = new Map();
  for (const file of fs.readdirSync(directory).filter(f => f.endsWith('.mss'))) {
    const raw = fs.readFileSync(path.join(directory,file),'utf8');
    const source = raw.replace(/\/\*[\s\S]*?\*\//g,m=>m.replace(/[^\n]/g,' ')).replace(/\/\/[^\n]*/g,m=>' '.repeat(m.length));
    let at=0;
    function block(selectors=['']) {
      while(at<source.length) {
        while(/\s/.test(source[at]||'')&&at<source.length)at++;
        if(source[at]==='}') {at++;return;}
        const start=at; let quote='',depth=0;
        while(at<source.length) {
          const c=source[at];
          if(quote) {if(c===quote&&source[at-1]!=='\\')quote='';}
          else if(c==='"'||c==="'")quote=c;
          else if(c==='('||c==='[')depth++;
          else if(c===')'||c===']')depth--;
          else if(!depth&&['{',';','}'].includes(c))break;
          at++;
        }
        const text=source.slice(start,at).trim(), terminator=source[at++];
        if(terminator==='{') {
          const choices=text.split(',').map(s=>s.trim()).filter(Boolean);
          block(selectors.flatMap(a=>choices.map(b=>a+b)).filter(selector=>
            new Set(selector.match(/#[\w-]+/g)||[]).size<=1));
        } else if(text.includes(':')) {
          const separator=text.indexOf(':'), key=text.slice(0,separator).trim(),value=text.slice(separator+1).trim();
          if(key.startsWith('@'))variables.set(key,value);
          else for(const selector of selectors)rules.push({selector,key,value,file,line:raw.slice(0,start).split('\n').length,order:rules.length});
        }
        if(terminator==='}')return;
      }
    }
    block();
  }
  return {rules,variables};
}
export function matches(selector, attrs) {
  for(const constraint of selector.matchAll(/\[\s*([^\]]+)\]/g)) {
    const m=constraint[1].match(/^([\w:"'-]+)\s*(!=|>=|<=|=|>|<)\s*(.+)$/);
    if(!m)return false;
    const key=m[1].replace(/^['"]|['"]$/g,''), op=m[2];
    const quoted=/^['"]/.test(m[3]);
    const val=m[3].replace(/^['"]|['"]$/g,'');
    const wanted=val==='null'?null:!quoted&&Number.isFinite(Number(val))?Number(val):val;
    const actual=attrs[key]??null;
    if(op==='='&&actual!==wanted||op==='!='&&actual===wanted)return false;
    if(['>','<','>=','<='].includes(op)) {
      if(actual==null||wanted==null)return false;
      if(op==='>'&&!(actual>wanted)||op==='<'&&!(actual<wanted)||op==='>='&&!(actual>=wanted)||op==='<='&&!(actual<=wanted))return false;
    }
  }
  return true;
}
export function properties(carto,attrs,layer,keys=null) {
  const result={},origins={};
  carto.layers??=new Map();
  const zoomFloor=r=>Math.max(0,...[...r.selector.matchAll(/\[zoom\s*(?:>=|=|>)\s*(\d+)\]/g)].map(m=>Number(m[1])));
  if(!carto.layers.has(layer))carto.layers.set(layer,carto.rules.filter(r=>r.selector.match(/#[\w-]+/)?.[0]===layer)
    .sort((a,b)=>zoomFloor(a)-zoomFloor(b)||(a.selector.match(/\[/g)||[]).length-(b.selector.match(/\[/g)||[]).length||a.order-b.order));
  for(const r of carto.layers.get(layer))if((!keys||keys.has(r.key))&&matches(r.selector,attrs)) {result[r.key]=r.value;origins[r.key]=`${r.file}:${r.line} ${r.selector}`;}
  return {result,origins};
}
export function colour(carto,value,seen=new Set()) {
  if(!value)return null;
  if (/^rgba?\([\d.,%\s]+\)$/i.test(value)) return value.toLowerCase();
  if(/^#[0-9a-f]{3}$/i.test(value))return '#'+[...value.slice(1)].map(c=>c+c).join('').toLowerCase();
  if(/^#[0-9a-f]{6}$/i.test(value))return value.toLowerCase();
  if(value.startsWith('@')) {
    if(seen.has(value))return null;
    return colour(carto,carto.variables.get(value),new Set([...seen,value]));
  }
  const named={black:'#000000',white:'#ffffff',grey:'#808080',gray:'#808080',salmon:'#fa8072',blue:'#0000ff',green:'#008000',red:'#ff0000',purple:'#800080',yellow:'#ffff00',brown:'#a52a2a'};
  if(named[value])return named[value];
  const fn=value.match(/^(darken|lighten|saturate|desaturate)\((.+),\s*([\d.]+)%\)$/);
  if(!fn)return null;
  const base=colour(carto,fn[2].trim(),seen); if(!base)return null;
  const rgb=[1,3,5].map(i=>parseInt(base.slice(i,i+2),16)/255);
  const max=Math.max(...rgb),min=Math.min(...rgb),diff=max-min;
  let h=0,s=0,l=(max+min)/2;
  if(diff){s=diff/(1-Math.abs(2*l-1));h=(max===rgb[0]?(rgb[1]-rgb[2])/diff+(rgb[1]<rgb[2]?6:0):max===rgb[1]?(rgb[2]-rgb[0])/diff+2:(rgb[0]-rgb[1])/diff+4)/6;}
  const amount=Number(fn[3])/100;
  if(fn[1]==='darken')l-=amount;if(fn[1]==='lighten')l+=amount;
  if(fn[1]==='saturate')s+=amount;if(fn[1]==='desaturate')s-=amount;
  l=Math.max(0,Math.min(1,l));s=Math.max(0,Math.min(1,s));
  const c=(1-Math.abs(2*l-1))*s,x=c*(1-Math.abs(h*6%2-1)),m=l-c/2;
  const channels=h<1/6?[c,x,0]:h<2/6?[x,c,0]:h<3/6?[0,c,x]:h<4/6?[0,x,c]:h<5/6?[x,0,c]:[c,0,x];
  return '#'+channels.map(v=>Math.round((v+m)*255).toString(16).padStart(2,'0')).join('');
}
