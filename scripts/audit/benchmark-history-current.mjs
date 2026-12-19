import fs from 'node:fs/promises';
import path from 'node:path';
import { webcrypto } from 'node:crypto';
import { HistoryCodec } from '../../src/editor/state/history-codec.js';
globalThis.crypto??=webcrypto;
const dir=path.resolve('.desktop-test/refinements-2026-10-28'),p=JSON.parse(await fs.readFile(path.join(dir,'source.ofmp'))),codec=new HistoryCodec(),captureStart=performance.now(),data=codec.capture(p),captureMs=performance.now()-captureStart,times=[];
for(let i=0;i<9;i++){const start=performance.now();const restored=codec.restore(data);if(restored.features.length!==p.features.length)throw Error('lost data');times.push(performance.now()-start)}
const ordered=times.slice(1).sort((a,b)=>a-b),result={features:p.features.length,nodes:Object.keys(p.nodes).length,characters:data.length,captureMs,restoreMedianMs:ordered[Math.floor(ordered.length/2)],times};
await fs.writeFile(path.join(dir,'history-'+(process.argv[2]||'before')+'.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
