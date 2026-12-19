import fs from'node:fs/promises';import path from'node:path';import{pathToFileURL}from'node:url';import{webcrypto}from'node:crypto';globalThis.crypto??=webcrypto;
const dir=path.resolve('.desktop-test/scatter-display-roads-2026-11-01'),original=path.resolve('src/building/src/parcel-geometry.mjs');
let code=await fs.readFile(original,'utf8');
code=code.replace(/(from\s*|import\s*)(['"])(\.\.?\/[^'"]+)\2/g,(_m,a,b,c)=>a+b+pathToFileURL(path.resolve(path.dirname(original),c)).href+b);
code=code.replace('return polygons\n    .flatMap','const mapped = polygons\n    .flatMap');
code=code.replace('.filter((r) => r.length >= 3);','.filter((r) => r.length >= 3);\n  if(mapped.length<32)return mapped;\n  return mapped.map(path=>{let y=-Infinity;for(const p of path)y=Math.max(y,p.Y);return {path,y};}).sort((a,b)=>a.y-b.y).map(row=>row.path);');
const file=path.join(dir,'parcel-geometry-sorted.mjs');await fs.writeFile(file,code);
const sorted=await import(pathToFileURL(file)),normal=await import('../../src/editor/fill/geometry.js'),{executeFill}=await import('../../src/editor/fill/worker.js'),{fillSnapshot}=await import('../../src/editor/fill/snapshot.js');
const p=JSON.parse(await fs.readFile('.desktop-test/performance-2026-10-30/source.ofmp','utf8')),snapshot=fillSnapshot(p),methods={...normal.clip};
for(const variant of process.argv[2]?[process.argv[2]]:['normal','sorted']){
 Object.assign(normal.clip,variant==='normal'?methods:sorted.clip);
 const start=performance.now(),result=await executeFill({snapshot:structuredClone(snapshot),revision:variant,mode:'land',point:{x:13900,y:12100},previewOnly:true,options:{ignoreLowRoads:true,excludeBuildings:true,excludeLand:true}});
 await fs.writeFile(path.join(dir,'land-sorted-'+variant+'.json'),JSON.stringify(result));
 console.log(JSON.stringify({variant,ms:performance.now()-start,area:result?.area,nodes:result?.rings?.flat().length}));
}
Object.assign(normal.clip,methods);
