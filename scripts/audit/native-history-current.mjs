import fs from'node:fs/promises';import{webcrypto,createHash}from'node:crypto';globalThis.crypto??=webcrypto;import{HistoryCodec}from'../../src/editor/state/history-codec.js';
const p=JSON.parse(await fs.readFile('.desktop-test/scatter-display-roads-2026-11-01/source.ofmp','utf8')),codec=new HistoryCodec(),states=[];
const ids=Object.keys(p.nodes).slice(0,2000);for(let i=0;i<40;i++){p.nodes[ids[i*17]].x+=.25;states.push(codec.capture(p));}
const before=codec.stats(),start=performance.now();codec.acknowledge(codec.assetIds());codec.compactAcknowledged();const after=codec.stats(),compressionMs=performance.now()-start;
for(const i of [0,5,20,39]){const q=codec.restore(states[i]);if(q.features.length!==p.features.length||Object.keys(q.nodes).length!==Object.keys(p.nodes).length)throw Error('History lost geometry');}
const result={states:states.length,before,after,compressionMs,features:p.features.length,nodes:Object.keys(p.nodes).length};await fs.writeFile('.desktop-test/native-contours-2026-11-02/history-benchmark.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result));
