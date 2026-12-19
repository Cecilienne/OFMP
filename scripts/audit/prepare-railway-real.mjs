import fs from 'node:fs/promises';
import path from 'node:path';
const dir='tests/fixtures/railway-real';
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y),wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));
for(const file of (await fs.readdir(dir)).filter(f=>f.endsWith('-osm.json'))){
 const data=JSON.parse(await fs.readFile(path.join(dir,file))),source=data.ofmpSource,lat=(source.bounds[0]+source.bounds[2])/2,lon=(source.bounds[1]+source.bounds[3])/2;
 const ways=data.elements.filter(e=>e.type==='way'&&e.geometry?.length>1&&!['siding','spur','yard','crossover'].includes(e.tags?.service));
 for(const w of ways)w.nodes??=w.geometry.map(p=>`${p.lat}:${p.lon}`);
 const ends=new Map();for(const w of ways)for(const n of [w.nodes[0],w.nodes.at(-1)]){if(!ends.has(n))ends.set(n,[]);ends.get(n).push(w);}
 const coords=w=>w.geometry.map(p=>({x:(p.lon-lon)*Math.cos(lat*Math.PI/180)*111319.49079327357,y:(lat-p.lat)*111319.49079327357}));
 const used=new Set(),chains=[];
 for(const seed of ways){if(used.has(seed.id))continue;used.add(seed.id);let ids=seed.nodes.slice(),points=coords(seed),members=[seed];
  for(let end=0;end<2;end++){
   if(end){ids.reverse();points.reverse();}
   for(let step=0;step<500;step++){
    const last=points.at(-1),prev=points.at(-2),heading=Math.atan2(last.y-prev.y,last.x-prev.x);
    const candidates=(ends.get(ids.at(-1))||[]).filter(w=>!used.has(w.id)).map(w=>{let ps=coords(w),ns=w.nodes.slice();if(ns[0]!==ids.at(-1)){ps.reverse();ns.reverse();}return{w,ps,ns,turn:Math.abs(wrap(Math.atan2(ps[1].y-ps[0].y,ps[1].x-ps[0].x)-heading))};}).sort((a,b)=>a.turn-b.turn);
    const next=candidates[0];if(!next||next.turn>.5)break;used.add(next.w.id);points.push(...next.ps.slice(1));ids.push(...next.ns.slice(1));members.push(next.w);
   }
  }
  let length=0;for(let i=1;i<points.length;i++)length+=distance(points[i-1],points[i]);
  if(length>400)chains.push({points,ids,length,members:members.map(w=>({id:w.id,tags:w.tags}))});
 }
 chains.sort((a,b)=>b.length-a.length);
 const bounds={minX:(source.bounds[1]-lon)*Math.cos(lat*Math.PI/180)*111319.49079327357,maxX:(source.bounds[3]-lon)*Math.cos(lat*Math.PI/180)*111319.49079327357,minY:(lat-source.bounds[2])*111319.49079327357,maxY:(lat-source.bounds[0])*111319.49079327357};
 const cropped=[];
 for(const c of chains){let from=-1;for(let i=0;i<=c.points.length;i++){
   const p=c.points[i],inside=p&&p.x>=bounds.minX&&p.x<=bounds.maxX&&p.y>=bounds.minY&&p.y<=bounds.maxY;
   if(inside&&from<0)from=i;
   if(from>=0&&(!inside||i===c.points.length)){const ps=c.points.slice(Math.max(0,from-1),Math.min(c.points.length,i+1));let length=0;for(let j=1;j<ps.length;j++)length+=distance(ps[j-1],ps[j]);if(length>400)cropped.push({...c,points:ps,ids:c.ids.slice(Math.max(0,from-1),Math.min(c.points.length,i+1)),length});from=-1;}
 }}
 cropped.sort((a,b)=>b.length-a.length);
 const selected=cropped.slice(0,4).map((c,i)=>({id:source.name+'-'+i,...c}));
 await fs.writeFile(path.join(dir,source.name+'.json'),JSON.stringify({source,projection:{lat,lon},chains:selected},null,2));
 console.log(source.name,selected.map(c=>({length:Math.round(c.length),nodes:c.points.length,ways:c.members.length,names:[...new Set(c.members.map(w=>w.tags.name||w.tags.ref).filter(Boolean))]})));
}
