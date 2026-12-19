import fs from 'node:fs/promises';
import { createHash,webcrypto } from 'node:crypto';
globalThis.crypto??=webcrypto;
import assert from 'node:assert/strict';
import { validateProject,addFeature,removeFeature } from '../../src/editor/model/model.js';
import { drawing } from '../../src/editor/render/render.js';
import {VectorTileCache} from '../../src/editor/render/tiles.js';

const fixture=process.env.OFMP_PERF_PROJECT||'C:/Users/18169/Downloads/玭城.ofmp';
const baseline=process.argv[2], record=process.argv.includes('--record');
const verifyCache=process.argv.includes('--verify-cache');
const p=validateProject(JSON.parse(await fs.readFile(fixture,'utf8')),{tolerant:true}), results=[];
for(const z of [12,14,15,16,17,18]) {
  const scale=2**z/156543.033928,viewport={x:p.extent.width*.45-550/scale,y:p.extent.height*.45-400/scale,w:1100/scale,h:800/scale};
  const start=performance.now(),html=drawing(p,{scale,viewport,references:false});
  results.push({zoom:z,bytes:html.length,hash:createHash('sha256').update(html).digest('hex'),milliseconds:performance.now()-start});
  if(verifyCache) {
    const cache=new VectorTileCache(),options={scale,viewport,references:false,cache,geometryRevision:z};
    assert.equal(drawing(p,{...options,revision:z}),html);
    const point=addFeature(p,'custom_point',[{x:viewport.x+viewport.w/2,y:viewport.y+viewport.h/2}],{name:'缓存一致性检查'});
    cache.appendSourcePoints(p,z+.1);
    assert.equal(drawing(p,{...options,revision:z+.1}),drawing(p,{scale,viewport,references:false}),`z${z}: point edit must preserve exact geometry, icons, collision layout and ordering`);
    assert.equal(cache.stats.paintBuilds,1);
    removeFeature(p,point.id);
  }
}
if(record)await fs.writeFile(baseline,JSON.stringify(results,null,2));
else {
  const expected=JSON.parse(await fs.readFile(baseline,'utf8'));
  assert.deepEqual(results.map(({milliseconds,...r})=>r),expected.map(({milliseconds,...r})=>r),'all geometry, labels, icons, arrows, paint order and zoom rules must remain byte-for-byte identical');
}
console.log(JSON.stringify({fixture,results},null,2));
