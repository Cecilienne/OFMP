import test from 'node:test';import assert from 'node:assert/strict';
import {clip,offset,simpleGeometry,lineBuffer} from '../../src/building/src/parcel-geometry.mjs';
import {nativeGeometryStats,setNativeGeometryEnabled} from '../../src/geometry-native/index.mjs';
import {nativeRailwayAvailable,nativeRailwayOptimize,nativeRailwayStats,nativeGeometryMemory}from '../../src/geometry-native/index.mjs';
import {prepareSegments,nearbySegments,segmentsOnLine,hasNearbySegments,containsPreparedPolygon,pointInPreparedRing} from '../../src/building/src/prepared-ring.mjs';
const box=(x,y,w,h)=>[[[x,y],[x+w,y],[x+w,y+h],[x,y+h],[x,y]]];
const area=g=>g.reduce((sum,p)=>sum+p.reduce((s,r,i)=>s+(i?-1:1)*Math.abs(r.reduce((n,a,j)=>{const b=r[(j+1)%r.length];return n+a[0]*b[1]-b[0]*a[1]},0)/2),0),0);

test('portable railway solver rejects invalid buffers and releases repeated fitting allocations',()=>{
 assert.equal(nativeRailwayAvailable(),true);
 const args={states:[{sign:0,floor:0}],seed:[1],options:{minimumRadius:600,curvatureRate:1/36000,minimumTangent:50},start:{x:0,y:0},end:{x:1000,y:0},sourceLength:1000,fitScale:3,fittingError:.1,ps:[{x:0,y:0},{x:1000,y:0}],weights:[1,1],iterations:2};
 const before=nativeRailwayStats.fits;assert.ok(nativeRailwayOptimize(args));
 for(const bad of [{sourceLength:NaN},{sourceLength:Infinity},{seed:[NaN]},{states:[{sign:0,floor:Infinity}]},{weights:[1,Infinity]},{options:{...args.options,minimumRadius:0}}])assert.equal(nativeRailwayOptimize({...args,...bad}),null);
 const memory=nativeGeometryMemory();for(let i=0;i<200;i++)assert.ok(nativeRailwayOptimize(args));
 assert.equal(nativeGeometryMemory(),memory,'repeated calls must not grow the native heap');assert.ok(nativeRailwayStats.fits>=before+201);
});
test('C++ binary is available and boolean geometry agrees with the JS reference',()=>{
  assert.equal(nativeGeometryStats.enabled,true,nativeGeometryStats.error);
  for(let i=0;i<100;i++)for(const name of ['union','intersection','difference','xor']){
    const a=[box(-150+i*.017,20,120+i,150),box(30,140,80,70)],b=[box(-20,40+i*.03,60,220)];
    setNativeGeometryEnabled(false);const old=clip[name](a,b);setNativeGeometryEnabled(true);const next=clip[name](a,b);
    setNativeGeometryEnabled(false);assert.ok(area(clip.xor(old,next))<1e-7,`${name} ${i}`);setNativeGeometryEnabled(true);
  }
  assert.ok(nativeGeometryStats.calls>=400);
});
test('C++ offsets preserve holes, round and sharp corners on the millimetre grid',()=>{
  const input=[[[...box(100,100,200,150)[0]], [...box(140,140,60,50)[0]].reverse()]];
  for(const angular of [false,true])for(const radius of [-20,-2,2,20]){
    setNativeGeometryEnabled(false);const old=offset(input,radius,{angular});setNativeGeometryEnabled(true);const next=offset(input,radius,{angular});
    setNativeGeometryEnabled(false);assert.ok(area(clip.xor(old,next))<.001,`${angular} ${radius}`);setNativeGeometryEnabled(true);
  }
  assert.ok(simpleGeometry([box(0,0,20,20)]).length);
});
test('C++ road footprints retain independently hidden round caps',()=>{
  for(const startCap of ['round','butt'])for(const endCap of ['round','butt'])for(const radius of [1,5,15]){
    const line=[{x:120,y:50},{x:80,y:160},{x:220,y:260}];
    setNativeGeometryEnabled(false);const old=lineBuffer(line,radius,{startCap,endCap});setNativeGeometryEnabled(true);const next=lineBuffer(line,radius,{startCap,endCap});
    setNativeGeometryEnabled(false);assert.ok(area(clip.xor(old,next))<.001);setNativeGeometryEnabled(true);
  }
});
test('C++ spatial indices retain exact ordered candidates and containment near boundaries',()=>{
  const items=Array.from({length:16000},(_,i)=>({a:{x:Math.sin(i*2.1)*1000,y:Math.cos(i*.7)*1000},b:{x:Math.sin(i*2.1+.003)*1000,y:Math.cos(i*.7+.003)*1000},owner:i%33}));
  setNativeGeometryEnabled(false);const old=prepareSegments(items);setNativeGeometryEnabled(true);const next=prepareSegments(items);assert.ok(next.nativeHandle);
  for(let i=0;i<300;i++){
    const x=Math.sin(i)*900,y=Math.cos(i*.7)*900,q={minX:x-10,minY:y-10,maxX:x+10,maxY:y+10};
    assert.deepEqual(nearbySegments(next,q),nearbySegments(old,q));assert.equal(hasNearbySegments(next,q),hasNearbySegments(old,q));
    const point={x,y},dx=Math.sin(i*.9),dy=Math.cos(i*.9),end=i%2?{x:x+100,y:y+120}:null;
    assert.deepEqual(segmentsOnLine(next,point,dx,dy,end),segmentsOnLine(old,point,dx,dy,end));assert.equal(containsPreparedPolygon(next,point),containsPreparedPolygon(old,point));assert.equal(pointInPreparedRing(point,next),pointInPreparedRing(point,old));
    for(const delta of [-1e-7,0,1e-7]){const p={x:items[i].a.x+delta,y:items[i].a.y};assert.equal(pointInPreparedRing(p,next),pointInPreparedRing(p,old));}
  }
});
