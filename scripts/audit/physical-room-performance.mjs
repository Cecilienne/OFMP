import fs from 'node:fs';
import {webcrypto}from 'node:crypto';
import {validateProject}from '../../src/editor/model/model.js';
import {fillSnapshot}from '../../src/editor/fill/snapshot.js';
import {boundaryProject}from '../../src/editor/fill/parcels.js';
import {majorRoads}from '../../src/editor/fill/options.js';
import {lineBuffer}from '../../src/editor/fill/geometry.js';
import {physicalRooms}from '../../src/editor/fill/physical-rooms.js';
globalThis.crypto??=webcrypto;
const start=performance.now(),p=validateProject(JSON.parse(fs.readFileSync('.desktop-test/fill-smart-2026-10-29/source.ofmp'))),s=fillSnapshot(p),network=boundaryProject(s,{ignoreLowRoads:true}),masks=[];
console.log('snapshot',Math.round(performance.now()-start));
let slow=[];
for(const road of network.roads){
 if(['road','path'].includes(road.role)&&!majorRoads.has(road.category))continue;
 const begin=performance.now(),radius=Number(road.widthM||0)/2;
 if(radius>0)masks.push(...lineBuffer(road.points,radius,road));
 const ms=performance.now()-begin;if(ms>50)slow.push({id:road.id,points:road.points.length,ms:Math.round(ms)});
}
console.log('masks',Math.round(performance.now()-start),masks.length,'vertices',masks.flat(2).length,'slow',JSON.stringify(slow));
const free=physicalRooms(s.extent.width,s.extent.height,masks);console.log('rooms',Math.round(performance.now()-start),free.length,free.flat(2).length);
