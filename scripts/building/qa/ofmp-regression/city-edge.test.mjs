import test from "node:test";
import assert from "node:assert/strict";
import { createSeededRandom, extractEdgeTarget, placeEdgeTemplate, readPack, ringInside, ringCrossesRoad, ringsOverlap } from "../../../../src/building/src/ofmp-generator.mjs";
import { selfIntersects, distance } from "../../../../src/building/src/geometry.mjs";

const project = {
  nodes: { a: {x:0,y:0}, b: {x:110,y:0}, c: {x:220,y:18}, d: {x:350,y:45} },
  features: [{id:"fringe-road",geometry:"line",category:"street",nodes:["a","b","c","d"],style:{widthM:6}}],
};
const pack = await readPack(new URL("../../../../src/building/data/north-america/templates-v1.ogb.br", import.meta.url));

test("city-edge envelopes follow a bend, taper at both ends and reproduce by seed", () => {
  const options = { point:{x:130,y:12}, length:160, depth:70 };
  const edge = extractEdgeTarget(project,{...options,random:createSeededRandom("fringe-test")});
  const same = extractEdgeTarget(project,{...options,random:createSeededRandom("fringe-test")});
  assert.deepEqual(edge.ring,same.ring);
  assert.ok(edge.ring.length>10);
  assert.equal(selfIntersects(edge.ring),false);
  assert.ok(edge.depthProfile[0].depth<Math.max(...edge.depthProfile.map(p=>p.depth)));
  assert.ok(edge.depthProfile.at(-1).depth<Math.max(...edge.depthProfile.map(p=>p.depth)));
});

test("fringe buildings remain complete rigid footprints from one traceable source block", () => {
  const edge = extractEdgeTarget(project,{point:{x:130,y:12},length:160,depth:70,random:createSeededRandom("fringe-test")});
  const result=placeEdgeTemplate(pack,edge,{random:createSeededRandom("fringe-place")});
  assert.ok(result.buildings.length>0);
  for(let i=0;i<result.buildings.length;i++) {
    const source=pack.templates[result.index].buildings[result.sourceBuildingIndices[i]].ring_dm.map(([x,y])=>({x:x/10,y:y/10}));
    const building=result.buildings[i];
    assert.equal(source.length,building.length);
    for(let j=1;j<source.length;j++) assert.ok(Math.abs(distance(source[j-1],source[j])*result.scale-distance(building[j-1],building[j]))<1e-6);
    assert.equal(ringInside(edge.ring,building),true);
    assert.equal(ringCrossesRoad([building],[{points:edge.frontage.map(p=>p.point),widthM:edge.road.widthM},...edge.roads]),false);
    assert.ok(result.buildings.slice(i+1).every(other=>!ringsOverlap(building,other)));
  }
});

test("a garden-shed-only library cannot masquerade as a residential city-edge neighbourhood", () => {
  const edge=extractEdgeTarget(project,{point:{x:130,y:12},length:160,depth:70,random:createSeededRandom("fringe-test")});
  const gardens={...pack,templates:pack.templates.slice(0,20).map(t=>({...t,buildings:t.buildings.map(b=>({...b,tags:{building:"allotment_house"}}))}))};
  assert.throws(()=>placeEdgeTemplate(gardens,edge),/No intact source-block fragment/);
});
