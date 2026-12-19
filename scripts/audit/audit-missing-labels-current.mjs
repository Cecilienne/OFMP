import fs from 'node:fs';
import {webcrypto}from'node:crypto';globalThis.crypto??=webcrypto;
import {categories,createProject,addFeature} from '../../src/editor/model/model.js';
import {resolvedTextStyle} from '../../src/editor/model/style-resolver.js';
import {sourceCategory,authoredProperties,numberValue} from './osm-layer-rules.mjs';
const project=createProject(),missing=[],checked=[];
for(const c of categories){
 const mapping=sourceCategory(c), expected=[];
 for(let z=0;z<=22;z++)for(const layer of mapping.layers){
  const {result}=authoredProperties(mapping,z,layer,{way_pixels:c.geometry==='point'?64:1000000});
  const size=numberValue(result['text-size']);
  if(result['text-name']&&size>0){expected.push({z,layer,size});break;}
 }
 if(!expected.length)continue;
 const f={id:'audit-'+c.id,category:c.id,geometry:c.geometry,nodes:[],style:{},name:'测试名称'};
 const absent=expected.filter(({z})=>{const s=resolvedTextStyle(project,f,z);return s.minZoom>z||s.maxZoom<z||s.opacity===0;});
 checked.push({id:c.id,name:c.name,start:expected[0].z,source:expected[0].layer});
 if(absent.length)missing.push({id:c.id,name:c.name,zoom:absent.map(r=>r.z),source:absent[0].layer});
}
fs.writeFileSync('.desktop-test/export-labels-2026-10-29/missing-label-audit.json',JSON.stringify({checked,missing},null,2));
console.log(JSON.stringify({checked:checked.length,missing}));
