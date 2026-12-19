import test from 'node:test';
import assert from 'node:assert/strict';
import {rankTemplates,rectangleRing,ringInside,placeTemplate,extractRoadFaces,ringCrossesRoad,ringsOverlap} from '../../../../src/building/src/ofmp-generator.mjs';
import {describeStreetStructure,registerStreetStructure} from '../../../../src/building/src/road-structure.mjs';
import {lanePartitionPlans} from '../../../../src/building/src/lane-partition.mjs';
import {polygonArea} from '../../../../src/building/src/geometry.mjs';
const quantize=ring=>ring.map(p=>[p.x*10,p.y*10]);
const rotate=(ring,angle,offset={x:0,y:0})=>ring.map(p=>({x:p.x*Math.cos(angle)-p.y*Math.sin(angle)+offset.x,y:p.x*Math.sin(angle)+p.y*Math.cos(angle)+offset.y}));

test('corresponding parallel road boundaries outrank a similarly sized sheared parcel',()=>{
 const target=rectangleRing(100,80),houses=[rectangleRing(15,10,{x:8,y:12}),rectangleRing(15,10,{x:68,y:55})];
 const parallel={ring_dm:quantize(rectangleRing(94,76)),buildings:houses.map(ring=>({ring_dm:quantize(ring)}))};
 const sheared={ring_dm:quantize(target.map(p=>({x:p.x+p.y*.3,y:p.y}))),buildings:houses.map(ring=>({ring_dm:quantize(ring)}))};
 const ranks=rankTemplates({styleFamily:'japan',templates:[parallel,sheared]},target);
 assert.equal(ranks[0].index,0);
 assert.ok(ranks[0].roadDirectionErrorDegrees<ranks[1].roadDirectionErrorDegrees);
});

test('source ranking does not judge authentic buildings by wall angle',()=>{
 const target=rectangleRing(100,80),house=rectangleRing(15,10,{x:-7.5,y:-5});
 const templates=[0,.35].map(angle=>({ring_dm:quantize(target),buildings:[{ring_dm:quantize(rotate(house,angle,{x:50,y:40}))}]}));
 const ranks=rankTemplates({styleFamily:'japan',templates},target);
 assert.ok(Math.abs(ranks[0].score-ranks[1].score)<1e-10);
});

test('road registration preserves local road direction under rigid map rotation',()=>{
 const source=describeStreetStructure(rectangleRing(90,70));
 const target=describeStreetStructure(rotate(rectangleRing(90,70),.37,{x:23000,y:7800}));
 const pose=registerStreetStructure(source,target)[0];
 assert.ok(pose.roadDirectionErrorDegrees<1e-5);
 assert.ok(pose.structureScore<.01);
});

test('a short dead end entering a face is retained even if its uncut midpoint is outside',()=>{
 const project={nodes:{a:{x:0,y:0},b:{x:100,y:0},c:{x:100,y:100},d:{x:50,y:100},e:{x:0,y:100},f:{x:50,y:94}},features:[
  {id:'outer',category:'street',geometry:'line',nodes:['a','b','c','d','e','a'],style:{widthM:6}},
  {id:'lane',category:'service',geometry:'line',nodes:['d','f'],style:{widthM:4}}]};
 const face=extractRoadFaces(project).faces[0];
 assert.equal(face.innerRoads.length,1);
 assert.ok(Math.abs(face.innerRoads[0].points[0].y-97)<1e-6);
 assert.ok(face.innerRoads[0].points.every(p=>p.y<=97&&p.y>=94));
});

const simpleCost=rings=>rings.reduce((s,r)=>s+r.length*.001,0);
test('dead-end partition follows the actual road width and can connect sideways',()=>{
 const target=rectangleRing(140,90),road={points:[{x:72,y:90},{x:72,y:35}],widthM:6,deadEnd:true};
 const plans=lanePartitionPlans(target,[road],{cost:simpleCost,minPartArea:200,maxPlans:6});
 assert.ok(plans.length>=2);
 assert.ok(plans.some(p=>p.seams.some(s=>Math.abs(s.start.y-s.end.y)<1e-6)));
 for(const plan of plans){
  assert.ok(plan.rings.length>=2);
  assert.ok(plan.rings.reduce((s,r)=>s+polygonArea(r),0)>polygonArea(target)*.94);
  assert.equal(ringCrossesRoad(plan.rings,[road]),false);
  for(let i=0;i<plan.rings.length;i++)for(let j=i+1;j<plan.rings.length;j++)assert.equal(ringsOverlap(plan.rings[i],plan.rings[j]),false);
 }
});

test('lane-led composition transfers all complete source layouts without shrinking to clear the lane',()=>{
 const templates=Array.from({length:12},(_,i)=>({ring_dm:quantize(rectangleRing(48,100)),buildings:[
  {ring_dm:quantize(rectangleRing(24,15,{x:10+i*.1,y:8}))},
  {ring_dm:quantize(rectangleRing(24,15,{x:10+i*.1,y:75}))},
 ]}));
 const road={points:[{x:50,y:100},{x:50,y:60}],widthM:4,deadEnd:true},target=rectangleRing(100,100);
 const result=placeTemplate({styleFamily:'japan',templates},target,{roads:[road],random:()=>0});
 assert.equal(result.splitKind,'lane-partition');
 assert.equal(result.buildings.length,4);
 assert.deepEqual(result.sourceBuildingAdjustments,[]);
 assert.equal(ringCrossesRoad(result.buildings,[road]),false);
 assert.equal(result.compositeParts.length,2);
});

test('containment does not retain stale geometry after the caller edits a polygon',()=>{
 const target=rectangleRing(20,20),footprint=rectangleRing(5,5,{x:25,y:5});
 assert.equal(ringInside(target,footprint),false);
 target[1].x=40;target[2].x=40;
 assert.equal(ringInside(target,footprint),true);
});

test('railways divide target blocks independently of the road hierarchy',()=>{
 const project={nodes:{a:{x:0,y:0},b:{x:160,y:0},c:{x:160,y:100},d:{x:0,y:100},e:{x:95,y:-10},f:{x:95,y:110}},features:[
  {id:'outer',category:'tertiary',geometry:'line',nodes:['a','b','c','d','a'],style:{widthM:6}},
  {id:'rail',category:'rail',geometry:'line',nodes:['e','f'],properties:{tracks:2}}]};
 const result=extractRoadFaces(project,{boundaryRoadPolicy:'tertiary-and-above-only',preserveInteriorRoads:false});
 assert.equal(result.faces.length,2);
 for(const face of result.faces)assert.equal(ringCrossesRoad([face.buildableRing],[{points:[project.nodes.e,project.nodes.f],widthM:7}]),false);
});

test('a shoreline closes land faces and no water surface is admitted as buildable',()=>{
 const project={nodes:{a:{x:0,y:0},b:{x:100,y:0},c:{x:100,y:100},d:{x:0,y:100},e:{x:60,y:-10},f:{x:120,y:-10},g:{x:120,y:110},h:{x:60,y:110}},features:[
  {id:'outer',category:'street',geometry:'line',nodes:['a','b','c','d','a'],style:{widthM:6}},
  {id:'lake',category:'water',geometry:'polygon',nodes:['e','f','g','h','e']}]};
 const result=extractRoadFaces(project);
 assert.equal(result.faces.length,1);
 assert.ok(result.faces[0].buildableRing.every(p=>p.x<=60.001));
});
