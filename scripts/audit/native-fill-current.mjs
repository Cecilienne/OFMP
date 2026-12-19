import fs from'node:fs/promises';import{webcrypto,createHash}from'node:crypto';globalThis.crypto??=webcrypto;
import{fillSnapshot}from'../../src/editor/fill/snapshot.js';import{executeFill}from'../../src/editor/fill/worker.js';import{nativeGeometryStats,setNativeGeometryEnabled}from'../../src/geometry-native/index.mjs';
const p=JSON.parse(await fs.readFile('.desktop-test/performance-2026-10-30/source.ofmp','utf8')),snapshot=fillSnapshot(p),rows=[];
const once=process.argv.find(a=>a.startsWith('--once='))?.slice(7);
for(const native of once?[once==='native']:[false,true,true,false]){
  setNativeGeometryEnabled(native);const start=performance.now();
  const result=await executeFill({snapshot,revision:'native-audit-'+rows.length,mode:'land',point:{x:10000,y:15000},previewOnly:true,options:{ignoreLowRoads:true,excludeBuildings:true,excludeLand:true}});
  const row={native,ms:performance.now()-start,area:result.area,nodes:result.rings.flat().length,hash:createHash('sha256').update(JSON.stringify(result.rings)).digest('hex'),memory:process.memoryUsage(),maxRSSKB:process.resourceUsage().maxRSS,nativeStats:{...nativeGeometryStats}};rows.push(row);console.log(JSON.stringify(row));
  if(once)await fs.writeFile(`.desktop-test/native-contours-2026-11-02/fill-${once}.json`,JSON.stringify({row,rings:result.rings}));
}
if(!once)await fs.writeFile('.desktop-test/native-contours-2026-11-02/fill-benchmark.json',JSON.stringify(rows,null,2));
