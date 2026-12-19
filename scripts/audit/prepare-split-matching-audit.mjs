import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fillSnapshot} from '../../src/editor/fill/snapshot.js';
const directory=path.resolve('.desktop-test/split-matching-2026-10-28');
await fs.mkdir(directory,{recursive:true});
const file=path.join(directory,'source.ofmp');
let bytes;
try{bytes=await fs.readFile(file);}catch(error){if(error.code!=='ENOENT')throw error;bytes=await fs.readFile('C:/Users/18169/Downloads/玭城.ofmp');await fs.writeFile(file,bytes,{flag:'wx'});}
const project=JSON.parse(bytes),snapshot=fillSnapshot(project);
await fs.writeFile(path.join(directory,'source-info.json'),JSON.stringify({features:project.features.length,nodes:Object.keys(project.nodes).length,sha256:createHash('sha256').update(bytes).digest('hex')},null,2));
const baseline=path.join(directory,'baseline');
try{await fs.access(path.join(baseline,'package.json'));}catch{
 for(const relative of ['src/building/src','src/editor/fill','assets/vendor/fflate'])await fs.cp(relative,path.join(baseline,relative),{recursive:true});
 await fs.writeFile(path.join(baseline,'package.json'),JSON.stringify({type:'module'}));
}
const names=project.features.filter(f=>/州中|岳江东|文浦东|和平北|和平南/.test(f.name||'')).map(f=>{
 const points=f.nodes.map(id=>project.nodes[id]);return{id:f.id,name:f.name,category:f.category,bounds:{minX:Math.min(...points.map(p=>p.x)),maxX:Math.max(...points.map(p=>p.x)),minY:Math.min(...points.map(p=>p.y)),maxY:Math.max(...points.map(p=>p.y))}};
});
await fs.writeFile(path.join(directory,'streets.json'),JSON.stringify(names,null,2));
await fs.writeFile(path.join(directory,'snapshot.json'),JSON.stringify(snapshot));
console.log(JSON.stringify({directory,features:project.features.length,streets:names}));
