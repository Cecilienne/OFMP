import fs from'node:fs/promises';import{execFileSync}from'node:child_process';import{createHash}from'node:crypto';
const file='src/building/src/prepared-ring.mjs',source=await fs.readFile(file,'utf8'),start=source.indexOf('function build(items) {'),end=source.indexOf('\nexport function prepareRing',start);
const build=String.raw`function build(items) {
  const box=bounds(items),sx=65535/(box.maxX-box.minX||1),sy=65535/(box.maxY-box.minY||1);
  const spread=v=>{v=(v|v<<8)&0x00ff00ff;v=(v|v<<4)&0x0f0f0f0f;v=(v|v<<2)&0x33333333;return(v|v<<1)&0x55555555;};
  const keys=new Uint32Array(items.length),order=new Uint32Array(items.length);
  for(let i=0;i<items.length;i++){const a=items[i];keys[i]=(spread(Math.max(0,Math.min(65535,((a.minX+a.maxX)/2-box.minX)*sx)))|(spread(Math.max(0,Math.min(65535,((a.minY+a.maxY)/2-box.minY)*sy)))<<1))>>>0;order[i]=i;}
  order.sort((a,b)=>keys[a]-keys[b]||a-b);
  const node=(start,end)=>{
    if(end-start<=8){const values=[];for(let i=start;i<end;i++)values.push(items[order[i]]);return{...bounds(values),items:values};}
    const mid=(start+end)>>1,left=node(start,mid),right=node(mid,end);
    return{minX:Math.min(left.minX,right.minX),minY:Math.min(left.minY,right.minY),maxX:Math.max(left.maxX,right.maxX),maxY:Math.max(left.maxY,right.maxY),left,right};
  };
  return node(0,items.length);
}`;
const variant=source.slice(0,start)+build+source.slice(end);await fs.writeFile('.desktop-test/style-width-workflow-2026-11-02/packed-ring-candidate.mjs',variant);
try{await fs.writeFile(file,variant);console.log(execFileSync(process.execPath,['scripts/audit/probe-wasm-clipping-current.mjs','normal','10000','15000'],{encoding:'utf8'}));const geometry=JSON.parse(await fs.readFile('.desktop-test/scatter-display-roads-2026-11-01/land-wasm-normal.json','utf8'));console.log('hash',createHash('sha256').update(JSON.stringify(geometry.rings)).digest('hex'));await fs.copyFile('.desktop-test/scatter-display-roads-2026-11-01/land-wasm-normal.json','.desktop-test/style-width-workflow-2026-11-02/packed-ring-result.json');}finally{await fs.writeFile(file,source);}
