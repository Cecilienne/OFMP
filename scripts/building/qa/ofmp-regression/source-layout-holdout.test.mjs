import test from "node:test";
import assert from "node:assert/strict";
import { sameSourceLayout } from "./source-layout-holdout.mjs";
const source={buildings:[{ring_dm:[[0,0],[100,0],[100,150],[0,150],[0,0]]},{ring_dm:[[200,200],[400,200],[400,300],[200,300],[200,200]]}]};
test("blind-source exclusion catches translated, rotated and differently started near duplicates",()=>{
  const duplicate={buildings:source.buildings.toReversed?.()??[...source.buildings].reverse()};
  duplicate.buildings=duplicate.buildings.map(b=>{
    const points=b.ring_dm.slice(0,-1).map(([x,y])=>[1000-y+1,500+x-1]);
    points.push(points.shift());points.push(points[0]);
    return {ring_dm:points};
  });
  assert.equal(sameSourceLayout(source,duplicate),true);
});
test("blind-source exclusion keeps a genuinely different arrangement",()=>{
  const changed=structuredClone(source);
  changed.buildings[1].ring_dm=changed.buildings[1].ring_dm.map(([x,y])=>[x+100,y]);
  assert.equal(sameSourceLayout(source,changed),false);
});
