import fs from 'node:fs';
const profile=JSON.parse(fs.readFileSync(process.argv[2],'utf8')),byId=new Map(profile.nodes.map(n=>[n.id,n])),weights=new Map();
for(let i=0;i<(profile.samples||[]).length;i++){const id=profile.samples[i];weights.set(id,(weights.get(id)||0)+(profile.timeDeltas?.[i]||1000));}
const totals=new Map();
for(const [id,micros] of weights){const f=byId.get(id).callFrame,key=JSON.stringify([f.functionName,f.url,f.lineNumber]);const row=totals.get(key)||{ms:0,function:f.functionName,source:f.url.split('/').slice(-2).join('/'),line:f.lineNumber+1};row.ms+=micros/1000;totals.set(key,row);}
console.log(JSON.stringify([...totals.values()].sort((a,b)=>b.ms-a.ms).slice(0,35).map(row=>({...row,ms:Math.round(row.ms*10)/10})),null,2));
