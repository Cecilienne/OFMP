import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash}from'node:crypto';
const target='.workspace-artifacts/audit-evidence/scatter-display-roads-2026-11-02';
const sources={
 scatter:'.desktop-test/scatter-display-roads-2026-11-01/native-1793585778289',
 styles:'.desktop-test/editor-performance-style-2026-11-01/native-1793585778278',
 width:'.desktop-test/editor-performance-style-2026-11-01/native-1793586320960',
 planet:'.desktop-test/editor-performance-style-2026-11-01/planet-native-1793585288382',
 complex:'.desktop-test/performance-2026-10-30/process-1793586171093',
 bus:'.desktop-test/editor-mobile-style-2026-11-01/bus-native-1793579228967',
};
await fs.mkdir(target,{recursive:true});
const images=[],results={};
for(const [group,source]of Object.entries(sources)){
 const folder=path.join(target,group);await fs.mkdir(folder,{recursive:true});
 const record=JSON.parse(await fs.readFile(path.join(source,'results.json'),'utf8'));
 const cases=Array.isArray(record)?record:record.results;
 if(!cases?.length||cases.some(row=>!row.pass))throw Error('Unpassed evidence '+group);
 results[group]={source,passed:cases.length,errors:record.errors||[],cases};
 await fs.copyFile(path.join(source,'results.json'),path.join(folder,'results.json'));
 for(const name of await fs.readdir(source)){
  if(!name.endsWith('.png')||name.startsWith('failure')||name.startsWith('fatal'))continue;
  if(group==='bus'&&!['bus-round-0-area-1.png','bus-round-0-area-4.png','bus-round-2-area-2.png'].includes(name))continue;
  await fs.copyFile(path.join(source,name),path.join(folder,name));images.push({group,name,url:group+'/'+name});
 }
}
const logs=['full-final-delivery.log','delivery-targeted.log','exe-delivery.log','release-hashes-last.log','sharing-cleanup-geos-proof.log','sharing-cleanup-geometry-proof.log','outside-open-shared-road-probe.log','native-fill-containment-final.log'];
for(const name of logs)await fs.copyFile('.desktop-test/scatter-display-roads-2026-11-01/'+name,path.join(target,name));
const stats=JSON.parse(await fs.readFile(path.join(sources.scatter,'saved-city-stats.json'),'utf8'));
await fs.writeFile(path.join(target,'city-statistics.json'),JSON.stringify(stats,null,2));
const bytes=await fs.readFile('.desktop-test/scatter-display-roads-2026-11-01/source.ofmp');
await fs.writeFile(path.join(target,'summary.json'),JSON.stringify({date:'2026-11-02',source:{features:7996,nodes:195767,sha256:createHash('sha256').update(bytes).digest('hex')},tests:{total:4205,passed:4186,failed:0,skipped:19},native:results,city:stats,performanceIncomplete:['Normal blocks are not consistently within 0.5 s for the complete click-to-display path.','First recognition of the extreme 164.6 km² open region still takes about 14.4 s.']},null,2));
const titles={scatter:'设施散布、选择、道路拖动及显示级别',styles:'图层样式实际设置',width:'固定 3 px 枕木线及宽度切换',planet:'星球 SVG 和渐进瓦片',complex:'复杂地图的五种填充流程',bus:'固定公交站样区'};
const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
await fs.writeFile(path.join(target,'gallery.html'),'<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>OFMP 2026-11-02 验收截图</title><style>body{font:16px/1.65 system-ui,sans-serif;margin:0;background:#f2f3f3;color:#19272d}main{max-width:1500px;margin:auto;padding:28px}nav{display:flex;gap:18px;flex-wrap:wrap}h1{font-size:28px}h2{margin-top:42px}figure{margin:20px 0;background:white;padding:12px;border:1px solid #cbd2d4;border-radius:8px}img{display:block;width:100%;height:auto}figcaption{padding:8px 0;overflow-wrap:anywhere}a{color:#116553}.note{padding:16px;background:#fff5d7;border-left:4px solid #c88b26}</style><main><h1>OFMP 实际操作验收 · 2026-11-02</h1><p>最新存档只读副本：7,996 个对象，195,767 个节点。原始存档未写入。全部散布预览与提交一致，同一区域重复执行不再新增。</p><p class="note">性能仍有未达标项：普通街区完整响应尚未稳定在 0.5 秒以内，超大开放区域首次计算仍约 14.4 秒。以下功能检查通过不代表这些性能目标已经完成。</p><nav>'+Object.entries(titles).map(([id,title])=>'<a href="#'+id+'">'+title+'</a>').join('')+'</nav>'+Object.entries(titles).map(([group,title])=>'<section id="'+group+'"><h2>'+title+'</h2>'+images.filter(image=>image.group===group).map(({url,name})=>'<figure><a href="'+escape(url)+'"><img loading="lazy" src="'+escape(url)+'" alt="'+escape(name)+'"></a><figcaption>'+escape(name)+'</figcaption></figure>').join('')+'</section>').join('')+'</main></html>');
console.log(JSON.stringify({target,images:images.length,native:Object.fromEntries(Object.entries(results).map(([name,value])=>[name,value.passed])),city:stats.count}));
