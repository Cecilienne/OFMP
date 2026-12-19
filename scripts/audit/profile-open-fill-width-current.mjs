import fs from'node:fs/promises';import inspector from'node:inspector';import{webcrypto}from'node:crypto';globalThis.crypto??=webcrypto;
import{fillSnapshot}from'../../src/editor/fill/snapshot.js';import{executeFill}from'../../src/editor/fill/worker.js';
const p=JSON.parse(await fs.readFile('.desktop-test/performance-2026-10-30/source.ofmp','utf8')),snapshot=fillSnapshot(p),rows=[];let last=performance.now();
const session=new inspector.Session();session.connect();await new Promise(r=>session.post('Profiler.enable',r));await new Promise(r=>session.post('Profiler.start',r));
const result=await executeFill({snapshot,revision:'open-profile-current',mode:'land',point:{x:10000,y:15000},previewOnly:true,options:{ignoreLowRoads:true,excludeBuildings:true,excludeLand:true}},{onStage:name=>{const now=performance.now();rows.push({name,ms:now-last});last=now;}});
const profile=await new Promise((resolve,reject)=>session.post('Profiler.stop',(e,r)=>e?reject(e):resolve(r.profile)));session.disconnect();
await fs.writeFile('.desktop-test/style-width-workflow-2026-11-02/open-fill.cpuprofile',JSON.stringify(profile));await fs.writeFile('.desktop-test/style-width-workflow-2026-11-02/open-stages.json',JSON.stringify(rows,null,2));console.log(JSON.stringify({area:result.area,nodes:result.rings.flat().length,stages:rows.filter(r=>r.ms>80)}));
