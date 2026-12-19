import fs from'node:fs/promises';
import{differenceInCells as before}from'../../.desktop-test/style-width-workflow-2026-11-02/before/physical-rooms-before.mjs';
import{differenceInCells as after}from'../../src/editor/fill/physical-rooms.js';
import{area,clip}from'../../src/editor/fill/geometry.js';
import{createSeededRandom}from'../../src/building/src/ofmp-generator.mjs';
const box=(x,y,w,h)=>[[[x,y],[x+w,y],[x+w,y+h],[x,y+h],[x,y]]],random=createSeededRandom('physical-parity-current'),cases=[];
for(let i=0;i<40;i++)cases.push({name:'overlap-holes-'+i,canvas:[box(-100,0,1000,1000),box(-100,0,1000,1000)],masks:Array.from({length:60},()=>box(-200+random()*1600,-200+random()*1600,10+random()*300,10+random()*300))});
const holes=[];for(let y=1;y<45;y++)for(let x=1;x<45;x++)holes.push(box(x*50,y*50,30,30)[0]);
cases.push({name:'dense-existing-holes',canvas:[[...box(0,0,2400,2400),...holes]],masks:holes.map(h=>box(h[0][0]+5,h[0][1]+5,20,20))});
const rows=[];
for(const c of cases){let start=performance.now(),a=before(c.canvas,c.masks,256),oldMs=performance.now()-start;start=performance.now();const b=after(c.canvas,c.masks,256),newMs=performance.now()-start,delta=area(clip.xor(a,b));if(delta>.001)throw Error(c.name+' delta '+delta);rows.push({name:c.name,oldMs,newMs,delta});}
await fs.writeFile('.desktop-test/style-width-workflow-2026-11-02/physical-benchmark.json',JSON.stringify(rows,null,2));console.log(JSON.stringify({cases:rows.length,maxDelta:Math.max(...rows.map(r=>r.delta)),dense:rows.at(-1)}));
