import fs from'node:fs/promises';import inspector from'node:inspector';import{webcrypto}from'node:crypto';globalThis.crypto??=webcrypto;
import{fillSnapshot}from'../../src/editor/fill/snapshot.js';import{executeFill}from'../../src/editor/fill/worker.js';import{fillOptions}from'../../src/editor/fill/options.js';
const dir='.desktop-test/scatter-display-roads-2026-11-01',p=JSON.parse(await fs.readFile('.desktop-test/editor-round-2026-10-31/source.ofmp','utf8')),
 snapshot=fillSnapshot(p),cases=JSON.parse(await fs.readFile('.desktop-test/editor-performance-style-2026-11-01/real-valid-blocks.json','utf8')),
 options=fillOptions({style:'china',buildingMode:'block',ignoreLowRoads:false,excludeLand:false}),revision='profile-ordinary',point=cases[8].point;
await executeFill({type:'prepare',snapshot,revision,options});
const preview=await executeFill({snapshot,revision,mode:'building',previewOnly:true,point,options});
await executeFill({type:'prepare',snapshot:structuredClone(snapshot),revision,options});
const session=new inspector.Session();session.connect();await new Promise(r=>session.post('Profiler.enable',r));await new Promise(r=>session.post('Profiler.start',r));
const start=performance.now(),result=await executeFill({revision,mode:'building',point,options,seed:'profile-eight',selectionPlan:preview.selectionPlan});
const profile=await new Promise((resolve,reject)=>session.post('Profiler.stop',(error,result)=>error?reject(error):resolve(result.profile)));session.disconnect();
await fs.writeFile(dir+'/ordinary-eight-worker.cpuprofile',JSON.stringify(profile));console.log(JSON.stringify({ms:performance.now()-start,count:result.buildings?.length,kind:result.kind,area:result.area}));
