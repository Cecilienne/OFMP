import fs from'node:fs/promises';
import{execFileSync}from'node:child_process';
import{createHash}from'node:crypto';
const file='src/editor/fill/physical-rooms.js',before=await fs.readFile('.desktop-test/style-width-workflow-2026-11-02/before/physical-rooms.js'),after=await fs.readFile(file),rows=[];
try{
  for(const [label,source]of [['before',before],['after',after],['before',before],['after',after]]){
    await fs.writeFile(file,source);
    const out=execFileSync(process.execPath,['scripts/audit/probe-wasm-clipping-current.mjs','normal','10000','15000'],{encoding:'utf8'}),row=JSON.parse(out.trim().split('\n').at(-1));
    const geometry=JSON.parse(await fs.readFile('.desktop-test/scatter-display-roads-2026-11-01/land-wasm-normal.json','utf8'));
    rows.push({label,...row,hash:createHash('sha256').update(JSON.stringify(geometry.rings)).digest('hex')});console.log(JSON.stringify(rows.at(-1)));
  }
}finally{await fs.writeFile(file,after);await fs.writeFile('.desktop-test/style-width-workflow-2026-11-02/physical-city-benchmark.json',JSON.stringify(rows,null,2));}
if(new Set(rows.map(r=>r.hash)).size!==1)throw Error('Real city geometry changed');
