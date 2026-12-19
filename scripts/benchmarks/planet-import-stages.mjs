import fs from 'node:fs/promises';
import {webcrypto} from 'node:crypto';globalThis.crypto??=webcrypto;
import {validateProject} from '../../src/editor/model/model.js';
import {createPlanet} from '../../src/planet/project.js';
import {importMap,placementBox} from '../../src/planet/transfer.js';
import {archivePlanetEdits} from '../../src/planet/atlas.js';
import {HistoryCodec} from '../../src/editor/state/history-codec.js';
const source=validateProject(JSON.parse(await fs.readFile(process.env.OFMP_PERF_PROJECT||'C:/Users/18169/Downloads/玭城.ofmp','utf8')),{tolerant:true}),p=createPlanet(),codec=new HistoryCodec(),rows=[];
const measure=(name,fn)=>{const start=performance.now(),value=fn();return {name,milliseconds:performance.now()-start,value};};
codec.capture(p);
for(let i=0;i<4;i++){
  const stages=[];
  for(const [name,fn] of [['import',()=>importMap(p,source,placementBox(source,p.extensions.planet,{longitude:30,latitude:i===0?70:i===1?-70:25}))],['archive',()=>archivePlanetEdits(p)],['history',()=>codec.capture(p)]]){
    const {value,...row}=measure(name,fn);stages.push({...row,...(name==='history'?{characters:value.length}: {})});
  }
  rows.push({import:i+1,features:Object.keys(p.extensions.planetAtlas.features).length,nodes:Object.keys(p.extensions.planetAtlas.nodes).length,stages});
}
console.log(JSON.stringify(rows,null,2));
