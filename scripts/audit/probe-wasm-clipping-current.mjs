import fs from'node:fs/promises';import{webcrypto}from'node:crypto';globalThis.crypto??=webcrypto;
import{clip,area}from'../../src/editor/fill/geometry.js';import{executeFill}from'../../src/editor/fill/worker.js';import{fillSnapshot}from'../../src/editor/fill/snapshot.js';
const dir='.desktop-test/scatter-display-roads-2026-11-01',variant=process.argv[2]||'wasm',normal={...clip};
if(variant==='wasm')Object.assign(clip,(await import('../../'+dir+'/wasm-probe/adapter.mjs')).clip);
const p=JSON.parse(await fs.readFile('.desktop-test/performance-2026-10-30/source.ofmp','utf8')),snapshot=fillSnapshot(p),start=performance.now();
const result=await executeFill({snapshot,revision:variant,mode:'land',point:{x:Number(process.argv[3]||13900),y:Number(process.argv[4]||12100)},previewOnly:true,options:{ignoreLowRoads:true,excludeBuildings:true,excludeLand:true}});
await fs.writeFile(dir+'/land-wasm-'+variant+'.json',JSON.stringify(result));console.log(JSON.stringify({variant,ms:performance.now()-start,area:result?.area,nodes:result?.rings?.flat().length}));
Object.assign(clip,normal);
