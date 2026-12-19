import fs from 'node:fs/promises';
import {webcrypto} from 'node:crypto';
globalThis.crypto??=webcrypto;
import {validateProject,category} from '../../src/editor/model/model.js';
import {createPlanet} from '../../src/planet/project.js';
import {placementBox,importMap} from '../../src/planet/transfer.js';
import {archivePlanetEdits,planetWindow} from '../../src/planet/atlas.js';
import {planetExtent} from '../../src/planet/coordinates.js';
import {drawing} from '../../src/editor/render/render.js';
import {containsPoint} from '../../src/editor/geometry/rings.js';
const source=validateProject(JSON.parse(await fs.readFile(process.env.OFMP_PERF_PROJECT||'C:/Users/18169/Downloads/玭城.ofmp','utf8')),{tolerant:true});
const p=createPlanet();importMap(p,source,placementBox(source,p.extensions.planet,{longitude:30,latitude:70}));archivePlanetEdits(p);
const results=[];
for(const projection of ['mercator','north','south']) {
  const planet={...p.extensions.planet,editorProjection:projection},extent=planetExtent(planet);
  const window=planetWindow(p,{x:0,y:0,w:extent.width,h:extent.height},{projection:planet,includeReferences:false});
  const scale=2**14/156543.033928,html=drawing(window,{scale,labels:false,references:false}),order=new Map();
  for(const match of html.matchAll(/data-id="([^"]+)"/g)) order.set(match[1],match.index);
  const waters=window.features.filter(f=>f.geometry==='polygon'&&category(f.category)?.group==='水系'),failures=[];
  for(const f of window.features.filter(f=>f.geometry==='line'&&category(f.category)?.group==='路网')) {
    if(!order.has(f.id))continue;
    for(const water of waters) {
      if((order.get(water.id)??-1)<order.get(f.id))continue;
      let hit=false;
      for(let i=1;i<f.nodes.length&&!hit;i++) {const a=window.nodes[f.nodes[i-1]],b=window.nodes[f.nodes[i]];hit=containsPoint(window,water,{x:(a.x+b.x)/2,y:(a.y+b.y)/2});}
      if(hit)failures.push({road:f.id,name:f.name,category:f.category,level:f.level,structure:f.structure,water:water.id,waterCategory:water.category});
    }
  }
  results.push({projection,failures});
}
console.log(JSON.stringify(results,null,2));
if(results.some(r=>r.failures.length))process.exitCode=1;
