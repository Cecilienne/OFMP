import fs from 'node:fs';
import { categories } from "../../src/editor/model/model.js";
const directory='test-fixtures/osm-carto-source';
const existing=new Set(categories.flatMap(c=>Object.entries(c.osm||{}).map(([k,v])=>`${k}=${v}`)));
const categoryIds=new Set(categories.map(c=>c.id));
const found=new Map();
const keys='amenity|tourism|shop|leisure|natural|landuse|man_made|historic|barrier|highway|railway|aeroway|aerialway|waterway|power';
for(const file of fs.readdirSync(directory).filter(f=>f.endsWith('.mss'))) {
  const raw=fs.readFileSync(`${directory}/${file}`,'utf8');
  for(const m of raw.matchAll(new RegExp(`\\[feature\\s*=\\s*['"](${keys})_([^'"]+)['"]\\]`,'g'))) {
    const tag=`${m[1]}=${m[2]}`;
    if(!existing.has(tag)&&!found.has(tag))found.set(tag,{key:m[1],value:m[2],source:`${file}:${raw.slice(0,m.index).split('\n').length}`});
  }
  for(const m of raw.matchAll(new RegExp(`\\[(${keys})\\s*=\\s*['"]([^'"]+)['"]\\]`,'g'))) {
    const tag=`${m[1]}=${m[2]}`;
    if(!existing.has(tag)&&!found.has(tag))found.set(tag,{key:m[1],value:m[2],source:`${file}:${raw.slice(0,m.index).split('\n').length}`});
  }
}
// Internal derived SQL values and rendering fallbacks are not OSM objects.
for(const [tag,row] of found)if(categoryIds.has(row.value)||['other','no','yes','all','none','unknown','motorway_junction','waterway_river','railway'].includes(row.value)||/int[-_]/i.test(row.value)||row.key==='highway'&&['runway','taxiway'].includes(row.value))found.delete(tag);
const station=new Set(['ferry_terminal','taxi','halt','tram_stop','subway_entrance','station','stop_position']);
const lineNatural=new Set(['coastline','cliff','ridge','arete','earth_bank']);
const groups=(r)=>station.has(r.value)||r.value==='platform'?'车站':r.key==='highway'?(['elevator','ford'].includes(r.value)?'设施':'用地'):r.key==='railway'?(r.value==='crossing'?'设施':'交通路线'):r.key==='aerialway'?'交通路线':r.key==='waterway'?'水系':r.key==='landuse'?'用地':r.key==='leisure'?(['beach_resort','ice_rink','miniature_golf','water_park','swimming_area','outdoor_seating'].includes(r.value)?'用地':'设施'):r.key==='natural'?(lineNatural.has(r.value)?'特殊线条':['bay','strait','reef','shoal'].includes(r.value)?'水系':['peninsula','cape'].includes(r.value)?'标记':'设施'):r.key==='power'?(['line','minor_line','cable'].includes(r.value)?'特殊线条':r.value==='plant'?'用地':'设施'):r.key==='aeroway'?(r.value==='terminal'?'建筑':['apron','aerodrome'].includes(r.value)?'用地':['runway','taxiway'].includes(r.value)?'交通路线':'设施'):r.key==='man_made'?(r.value==='bridge'?'建筑':['pipeline','goods_conveyor','embankment','cutline','pier','breakwater','groyne'].includes(r.value)?'特殊线条':['works','wastewater_plant','waste_water_plant','water_works'].includes(r.value)?'用地':'设施'):r.key==='barrier'&&['wall','fence','hedge','retaining_wall','city_wall','ditch'].includes(r.value)||r.key==='historic'&&r.value==='citywalls'?'特殊线条':r.key==='tourism'&&r.value==='theme_park'||r.key==='amenity'&&['grave_yard','parking_space','motorcycle_parking'].includes(r.value)?'用地':'设施';
const list=[...found].map(([tag,r])=>({tag,group:groups(r),source:r.source})).sort((a,b)=>a.group.localeCompare(b.group,'zh')||a.tag.localeCompare(b.tag));
fs.mkdirSync('.workspace-artifacts/audit-evidence',{recursive:true});
fs.writeFileSync('.workspace-artifacts/audit-evidence/osm-missing-objects.json',JSON.stringify(list,null,2)+'\n');
fs.writeFileSync('.workspace-artifacts/audit-evidence/osm-missing-objects.md',`# OSM Carto 对象覆盖缺项\n\n以已保存的官方 MSS 源码和当前分类的 OSM 标签映射对比，发现 ${list.length} 个尚无分类映射的渲染对象类型。不是全部 OSM 标签清单；内部 SQL 派生值和同一对象的样式参数不作为对象。面与点均可存在的自然对象需按几何类型分别归类。本清单只列建议，不添加分类。\n\n| 缺失对象标签 | 建议大图层 | 官方来源 |\n|---|---|---|\n${list.map(r=>`| ${r.tag} | ${r.group} | ${r.source} |`).join('\n')}\n`);
console.log(JSON.stringify({count:list.length,groups:Object.fromEntries([...new Set(list.map(r=>r.group))].map(g=>[g,list.filter(r=>r.group===g).map(r=>r.tag)]))},null,2));
