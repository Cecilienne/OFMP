import test from 'node:test';
import assert from 'node:assert/strict';
import { stationCurve } from '../../src/editor/geometry/alignment/station-curve.js';
import { measuredPath, pathHit } from '../../src/editor/geometry/alignment/turnout.js';
import { setNativeGeometryEnabled, nativeStationStats, nativeGeometryStats } from '../../src/geometry-native/index.mjs';

for (const fixture of [
  { name:'tight circle with free ends', radius:180, phase:0, length:550, minimumRadius:160 },
  { name:'long reverse curve with constrained joins', reverse:true, length:1800, minimumRadius:300, maximumRate:1e-4, smoothness:8000, pinned:true },
  { name:'translated curve with a free terminal', radius:450, phase:1.1, length:650, offset:18000, minimumRadius:400, maximumRate:1e-4, pinEnd:true },
  { name:'unbounded sampled fit', reverse:true, length:430 },
]) test(`C++ station fit matches the JS curve: ${fixture.name}`,()=>{
  const points=Array.from({length:201},(_,i)=>{
    const s=fixture.length*i/200;
    return fixture.reverse?{x:s,y:25*Math.sin(s/200)}:{
      x:(fixture.offset||0)+fixture.radius*Math.sin(s/fixture.radius+fixture.phase),
      y:(fixture.offset||0)-fixture.radius*Math.cos(s/fixture.radius+fixture.phase)};
  });
  const options={minimumRadius:fixture.minimumRadius,maximumRate:fixture.maximumRate,smoothness:fixture.smoothness};
  if(fixture.pinned){options.startAngle=Math.atan(25/200);options.endAngle=Math.atan(25/200*Math.cos(fixture.length/200));}
  if(fixture.pinEnd)options.endAngle=fixture.length/fixture.radius+fixture.phase;
  const enabled=nativeGeometryStats.enabled;
  let js,native;
  try{
    setNativeGeometryEnabled(false);js=stationCurve(points,options);
    setNativeGeometryEnabled(true);const calls=nativeStationStats.fits;native=stationCurve(points,options);
    assert.ok(nativeStationStats.fits>calls,'release verification requires the compiled C++ solver');
  }finally{setNativeGeometryEnabled(enabled);}
  const a=measuredPath(js.points),b=measuredPath(native.points);
  const error=Math.max(...js.points.map(p=>pathHit(b,p).d),...native.points.map(p=>pathHit(a,p).d));
  assert.ok(error<.005,`C++ and JS must describe the same railway: ${error}m`);
  assert.ok(Math.abs(native.length-js.length)<.01);
  assert.equal(native.pieces.length,js.pieces.length);
});
