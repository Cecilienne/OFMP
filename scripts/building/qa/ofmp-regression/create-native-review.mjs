import fs from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const base=path.join(root,"../OFMP-archive-2026-11-06/deprecated/experiments/building_generater-workbench/realness-20261025");
const arg=(name,fallback)=>process.argv.find(v=>v.startsWith(`--${name}=`))?.slice(name.length+3)??fallback;
const names={japan:"日本住宅",europe:"欧洲","north-america":"北美住宅",china:"中国住宅","global-mixed-residential":"混合住宅","global-commercial":"传统商业","global-office":"高层办公","global-industrial":"工业"};
const normal=JSON.parse(await fs.readFile(path.join(base,arg("normal-stage","validated"),"review.json")));
const edges=JSON.parse(await fs.readFile(path.join(base,arg("edge-stage","edge-final"),"review.json")));
const scale=1.35;
for(const kind of ["normal","edge","edge-variants"].filter(kind=>arg("only","all")==="all"||arg("only","all")===kind)){
  const edge=kind!=="normal";
  const styles=kind==="edge-variants"?new Array(4).fill("north-america"):edge?["north-america","japan","europe","global-mixed-residential"]:Object.keys(names);
  const cards=[];
  for(let i=0;i<styles.length;i++){
    const style=styles[i],name=kind==="edge-variants"?`${style}-edge${i===1?"":`-${i}`}`:edge?`${style}-edge`:style;
    const state=JSON.parse(await fs.readFile(path.join(base,"ofmp-render",name,"ofmp-render-state.json")));
    const image=await fs.readFile(path.join(base,"ofmp-render",name,"ofmp-map.png"));
    const p=JSON.parse(await fs.readFile(state.projectPath));
    const vb=state.state.svgViewBox.split(/\s+/).map(Number);
    const nativeScale=state.state.map.width*(state.screenshotSize.width/state.state.innerWidth)/vb[2];
    const imageScale=scale/nativeScale;
    const x=10+(i%2)*500,y=46+Math.floor(i/2)*370;
    const imageX=x+245+(vb[0]-p.extent.width/2)*scale;
    const imageY=y+180+(vb[1]-p.extent.height/2)*scale;
    const row=(edge?edges:normal).cases.find(r=>r.id===`${style}-${edge?`edge-${kind==="edge-variants"?i:1}`:"3"}`);
    cards.push(`<g><defs><clipPath id="clip${i}"><rect x="${x+1}" y="${y+32}" width="488" height="280"/></clipPath></defs><rect x="${x}" y="${y}" width="490" height="360" rx="9" fill="#fff" stroke="#d0cbc2"/><text x="${x+12}" y="${y+24}" font-family="sans-serif" font-size="18">${names[style]}${edge?` · 城市边缘${kind==="edge-variants"?` ${i+1}`:""}`:" · OFMP 实际街区"}</text><g clip-path="url(#clip${i})"><image href="data:image/png;base64,${image.toString("base64")}" x="${imageX}" y="${imageY}" width="${state.mapCrop.width*imageScale}" height="${state.mapCrop.height*imageScale}"/></g><text x="${x+12}" y="${y+339}" font-family="sans-serif" font-size="13" fill="#58534c">${row.metrics.buildings} 栋 · 建筑占地 ${(row.metrics.coverage*100).toFixed(1)}%${edge?"":" · 来源真实街区模板"}</text><path d="M${x+398} ${y+330}h67.5" stroke="#555" stroke-width="2"/><text x="${x+398}" y="${y+323}" font-family="sans-serif" font-size="10">50 m</text></g>`);
  }
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="1010" height="${styles.length/2*370+76}"><rect width="100%" height="100%" fill="#f1eee8"/><text x="13" y="29" font-family="sans-serif" font-size="18">OFMP 原生渲染 · 统一比例 1.35 px/m · ${edge?"城市边缘的不同建筑形态":"八种风格"}</text>${cards.join("")}<text x="13" y="${styles.length/2*370+62}" font-family="sans-serif" font-size="11" fill="#686157">源建筑 © OpenStreetMap contributors · ODbL · OFMP 脚本加载存档并实际渲染截图</text></svg>`;
  await fs.writeFile(path.join(base,kind==="edge-variants"?"native-city-edge-variants.svg":edge?"native-city-edge.svg":"native-eight-styles.svg"),svg);
}
console.log(base);
