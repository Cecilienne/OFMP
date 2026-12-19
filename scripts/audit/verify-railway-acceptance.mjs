import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import {validateAlignment,distance}from '../../src/editor/geometry/alignment/alignment.js';

const file=process.argv[2]||'.desktop-test/railway-current/railway-accepted.json',rows=JSON.parse(await fs.readFile(file));
assert.equal(rows.length,6);
let cases=0,nativeFits=0;
for(const row of rows){
  assert.equal(row.variants.length,9,row.name);
  for(const name of ['original','jitter','sparse']){
    const variants=row.variants.filter(v=>v.variant===name).sort((a,b)=>a.overview-b.overview);assert.equal(variants.length,3);
    let previous=Infinity;
    for(const v of variants){
      assert.ok(v.alignment,`${row.name} ${name} ${v.overview}: ${v.error}`);
      const a=v.alignment;validateAlignment(a,a.options);
      for(const key of ['minimumRadius','curvatureRate','minimumTangent'])assert.equal(a.options[key],row.params[key]);
      assert.ok(distance(a.points[0],row.source[0])<1e-3);assert.ok(distance(a.points.at(-1),row.source.at(-1))<1e-3);
      assert.ok(v.pieces<=previous,`${row.name} ${name}: more pieces at higher overview`);previous=v.pieces;
      assert.ok(Number.isFinite(v.sourceNodeError.max));cases++;nativeFits+=v.nativeFits||0;
    }
  }
}
console.log(JSON.stringify({routes:rows.length,cases,nativeFits,hardConstraints:true,endpoints:true,monotoneModelOrder:true},null,2));
