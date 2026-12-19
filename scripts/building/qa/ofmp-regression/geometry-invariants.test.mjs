import test from "node:test";
import assert from "node:assert/strict";
import { rectangleRing, ringInside, ringsOverlap, ringCrossesRoad, rankTemplates, extractRoadFaces, placeTemplate, createSeededRandom, addGeneratedBuildingsToOfmpProject, generateOfmpProject } from "../../../../src/building/src/ofmp-generator.mjs";
import { highRiseFootprintShare, commercialHighRiseFootprintMax, traditionalCommercialEvidence } from "../../../../src/building/src/global-style-classifier.mjs";

test("terraced houses can share a wall without overlapping", () => {
  const a = rectangleRing(10, 8); const b = rectangleRing(10, 8, { x: 10, y: 0 });
  assert.equal(ringsOverlap(a, b), false);
  assert.equal(ringsOverlap(a, rectangleRing(10, 8, { x: 9.999, y: 0 })), true);
  assert.equal(ringsOverlap(a, a), true);
});

test("a footprint cannot bridge a concave target notch even when its vertices fit", () => {
  const target = [[0,0],[30,0],[30,30],[18,30],[18,12],[12,12],[12,30],[0,30],[0,0]].map(([x,y])=>({x,y}));
  assert.equal(ringInside(target, rectangleRing(20, 6, { x: 5, y: 20 })), false);
  assert.equal(ringInside(target, rectangleRing(8, 15, { x: 1, y: 10 })), true);
  assert.equal(ringInside(target, rectangleRing(30, 10)), true);
});

test("interior-road collision checks include the road surface width", () => {
  const road = { points: [{ x: 0, y: 0 }, { x: 40, y: 0 }], widthM: 6 };
  assert.equal(ringCrossesRoad([rectangleRing(8, 8, { x: 10, y: 2 })], [road]), true);
  assert.equal(ringCrossesRoad([rectangleRing(8, 8, { x: 10, y: 3.1 })], [road]), false);
});

test("asymmetric source blocks register in the opposite direction as well as the same axis", () => {
  const source = [[0,0],[80,0],[80,30],[40,30],[40,70],[0,70],[0,0]];
  const target = source.map(([x,y]) => ({ x: 200 - x, y: 180 - y }));
  const pack = { styleFamily: "japan", templates: [{ ring_dm: source.map(([x,y]) => [x*10,y*10]), buildings: [{ ring_dm: [[5,5],[15,5],[15,15],[5,15],[5,5]].map(([x,y]) => [x*10,y*10]), tags: {building:"house"} }] }] };
  const candidate = rankTemplates(pack, target)[0];
  assert.ok(Math.abs(Math.abs(candidate.preferredAngle) - Math.PI) < 0.03);
  assert.ok(candidate.preferredTranslation && Number.isFinite(candidate.preferredTranslation.x));
});

test("a cul-de-sac remains interior context and does not become a false boundary notch", () => {
  const project = { nodes: { a:{x:0,y:0},b:{x:100,y:0},c:{x:100,y:100},d:{x:50,y:100},e:{x:0,y:100},f:{x:50,y:60} },
    features:[{id:"perimeter",category:"street",geometry:"line",nodes:["a","b","c","d","e","a"],style:{widthM:6}},
      {id:"dead-end",category:"service",geometry:"line",nodes:["d","f"],style:{widthM:4}}] };
  const {faces}=extractRoadFaces(project);
  assert.equal(faces.length,1);
  assert.ok(Math.abs(faces[0].areaM2-94*94)<1e-6);
  assert.ok(faces[0].innerRoads.some(r=>r.id.startsWith("dead-end")));
  assert.equal(faces[0].ring.some(p=>p.y===60),false);
});

test("a small hairpin access island is interior context while ordinary adjacent blocks stay separate", () => {
  const project = { nodes:{a:{x:0,y:0},b:{x:140,y:0},c:{x:140,y:100},d:{x:75,y:100},e:{x:65,y:100},f:{x:0,y:100},g:{x:65,y:60},h:{x:75,y:60}},
    features:[{id:"outer",geometry:"line",category:"street",nodes:["a","b","c","d","e","f","a"],style:{widthM:6}},
      {id:"hairpin",geometry:"line",category:"service",nodes:["e","g","h","d"],style:{widthM:4}}]};
  const {faces}=extractRoadFaces(project);
  assert.equal(faces.length,1);
  assert.ok(Math.abs(faces[0].areaM2-134*94)<0.01);
  assert.ok(faces[0].innerRoads.length>=3);
});

test("an L-shaped target can use two complete real block layouts when no whole source fits", () => {
  const templates = [];
  for (const height of [40,80]) for (let variant=0;variant<4;variant++) {
    templates.push({ ring_dm:rectangleRing(40,height).map(p=>[p.x*10,p.y*10]), buildings:[
      {tags:{building:"house"},ring_dm:rectangleRing(10,12,{x:4+variant*.2,y:5}).map(p=>[p.x*10,p.y*10])},
      {tags:{building:"house"},ring_dm:rectangleRing(10,12,{x:24,y:height-18}).map(p=>[p.x*10,p.y*10])},
    ]});
  }
  const ring=[[0,0],[80,0],[80,40],[40,40],[40,80],[0,80],[0,0]].map(([x,y])=>({x,y}));
  // Exercise decomposition and the best quality quantile explicitly. A
  // named random seed may legitimately choose the weaker whole-source tail
  // as the quality-weighted sampling distribution evolves.
  const result=placeTemplate({styleFamily:"japan",templates},ring,{random:()=>0,qualityFirst:false});
  assert.ok(result.compositeParts?.length>=2);
  assert.equal(result.buildings.length,result.template.buildings.length);
  assert.ok(result.buildings.every(b=>ringInside(ring,b)));
});

test("new building paint initializes old road-only saves and preserves user paint", () => {
  const placement={buildings:[],styleFamily:"japan"};
  const old={nodes:{},features:[]};
  assert.equal(addGeneratedBuildingsToOfmpProject(old,placement).styles.building.color,"#d9d0c9");
  assert.equal(old.styles,undefined);
  const custom={...old,styles:{building:{color:"#123456",opacity:0.4}}};
  const result=addGeneratedBuildingsToOfmpProject(custom,placement);
  assert.equal(result.styles.building.color,"#123456");
  assert.equal(result.styles.building.opacity,0.4);
});

test("coarse styles ignore low-grade internal streets when extracting their target", () => {
  const project={nodes:{a:{x:0,y:0},b:{x:100,y:0},c:{x:100,y:100},d:{x:0,y:100},e:{x:50,y:0},f:{x:50,y:100}},
    features:[{id:"major",category:"tertiary",geometry:"line",nodes:["a","e","b","c","f","d","a"],style:{widthM:6}},
      {id:"internal",category:"street",geometry:"line",nodes:["e","f"],style:{widthM:4}}]};
  assert.equal(extractRoadFaces(project).faces.length,2);
  const coarse=extractRoadFaces(project,{boundaryRoadPolicy:"tertiary-and-above-only",preserveInteriorRoads:false});
  assert.equal(coarse.faces.length,1);
  assert.equal(coarse.faces[0].innerRoads.length,0);
});

test("traditional-commercial screening measures tall footprint area in each face", () => {
  const towers=[{tags:{building:"commercial","building:levels":"31"},area:600},{tags:{building:"retail"},area:100}];
  assert.ok(highRiseFootprintShare(towers,b=>b.area)>commercialHighRiseFootprintMax);
  const lowRise=[{tags:{building:"retail","building:levels":"3"},area:900},{tags:{building:"commercial",height:"35"},area:100}];
  assert.ok(highRiseFootprintShare(lowRise,b=>b.area)<=commercialHighRiseFootprintMax);
});

test("one small shop does not turn a church-dominated or unknown-use block into traditional commercial", () => {
  const church=[{tags:{building:"church"},area:1800},{tags:{building:"retail"},area:200}];
  assert.equal(traditionalCommercialEvidence(church,b=>b.area,4000).accepted,false);
  assert.equal(traditionalCommercialEvidence([{tags:{building:"yes"},area:2000}],b=>b.area,4000).accepted,false);
  const shops=[{tags:{building:"retail","building:levels":"3"},area:1600},{tags:{building:"yes"},area:400}];
  assert.equal(traditionalCommercialEvidence(shops,b=>b.area,4000).accepted,true);
});

test("an explicit generation seed reproduces even after the source cache has grown", () => {
  const templates=Array.from({length:16},(_,i)=>({ring_dm:rectangleRing(80,60).map(p=>[p.x*10,p.y*10]),
    buildings:[{tags:{building:"house"},ring_dm:rectangleRing(10+i*.1,12,{x:8+i,y:9}).map(p=>[p.x*10,p.y*10])}]}));
  const pack={styleFamily:"north-america",templates};
  const targetRing=rectangleRing(80,60);
  const options={project:{nodes:{},features:[]},pack,targetRing,seed:"repeatable-after-cache",qualityFirst:false};
  const first=generateOfmpProject(options);
  for(let i=0;i<4;i++)placeTemplate(pack,targetRing,{random:createSeededRandom(`grow-cache-${i}`),qualityFirst:false});
  const repeated=generateOfmpProject(options);
  assert.equal(first.placed.index,repeated.placed.index);
  assert.deepEqual(first.placed.buildings,repeated.placed.buildings);
});
