import fs from 'node:fs/promises';
import path from 'node:path';
import {polygonArea,polygonCentroid} from '../../src/building/src/geometry.mjs';
const directory=path.resolve('.desktop-test/split-matching-2026-10-28'),file=path.join(directory,'source.ofmp'),p=JSON.parse(await fs.readFile(file));
const singles=p.features.filter(f=>f.extensions?.buildingGenerator&&f.geometry==='polygon').map(f=>{
 const ring=f.nodes.map(id=>p.nodes[id]),point=polygonCentroid([...ring,ring[0]]);
 return {id:f.id,point,area:polygonArea([...ring,ring[0]]),generator:f.extensions.buildingGenerator};
}).filter(f=>f.point.x>14000&&f.point.x<14800&&f.point.y>10150&&f.point.y<10650);
console.log(JSON.stringify(singles));await fs.writeFile(path.join(directory,'nearby-buildings.json'),JSON.stringify(singles,null,2));
const cases=[{name:'large-block-reference',pass:true,project:file,bounds:{minX:14650,maxX:15120,minY:8780,maxY:9350}},{name:'single-building-reference',pass:true,project:file,bounds:{minX:14220,maxX:14600,minY:10180,maxY:10510}}];
const target=path.join(directory,'reference');await fs.mkdir(target,{recursive:true});await fs.writeFile(path.join(target,'cases.json'),JSON.stringify(cases,null,2));
