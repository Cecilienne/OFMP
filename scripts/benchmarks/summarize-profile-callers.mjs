import fs from 'node:fs';
const profile=JSON.parse(fs.readFileSync(process.argv[2],'utf8')),
  nodes=new Map(profile.nodes.map(node=>[node.id,node])), parents=new Map(),totals=new Map();
for(const node of profile.nodes)for(const id of node.children||[])parents.set(id,node.id);
for(let i=0;i<profile.samples.length;i++){
  const seen=new Set();
  for(let id=profile.samples[i];id;id=parents.get(id)){
    const frame=nodes.get(id).callFrame;
    if(!frame.url||!frame.url.includes('/src/'))continue;
    const key=frame.functionName+' '+frame.url.split('/src/').at(-1)+':'+(frame.lineNumber+1);
    if(!seen.has(key))totals.set(key,(totals.get(key)||0)+(profile.timeDeltas[i]||0)/1000);
    seen.add(key);
  }
}
console.log([...totals].sort((a,b)=>b[1]-a[1]).slice(0,45).map(([key,ms])=>({key,ms:Math.round(ms)})));
