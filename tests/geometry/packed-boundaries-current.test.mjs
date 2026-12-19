import test from 'node:test';
import assert from 'node:assert/strict';
import {
  prepareSegments,
  nearbySegments,
  hasNearbySegments,
  pointInPreparedRing,
  prepareRing,
} from '../../src/building/src/prepared-ring.mjs';
import { pointInRing } from '../../src/building/src/geometry.mjs';
import { createSeededRandom } from '../../src/building/src/ofmp-generator.mjs';
import { ringInside } from '../../src/building/src/ofmp-generator.mjs';
test('packed boundaries preserve all exact segment candidates, metadata and point containment', () => {
  const random = createSeededRandom('packed-queries'),
    items = Array.from({ length: 12000 }, (_, index) => {
      const a = { x: random() * 1e6 - 5e5, y: random() * 1e6 - 5e5 };
      return {
        a,
        b: { x: a.x + (random() - 0.5) * 40000, y: a.y + (random() - 0.5) * 40000 },
        owner: 'owner-' + index,
        index,
      };
    }),
    prepared = prepareSegments(items);
  for (let i = 0; i < 500; i++) {
    const x = random() * 1e6 - 5e5,
      y = random() * 1e6 - 5e5,
      w = random() * 100000,
      h = random() * 100000,
      b = { minX: x, minY: y, maxX: x + w, maxY: y + h },
      expected = items
        .filter(
          (s) =>
            Math.min(s.a.x, s.b.x) <= b.maxX &&
            Math.max(s.a.x, s.b.x) >= b.minX &&
            Math.min(s.a.y, s.b.y) <= b.maxY &&
            Math.max(s.a.y, s.b.y) >= b.minY,
        )
        .map((s) => s.index)
        .sort((a, b) => a - b),
      found = nearbySegments(prepared, b);
    assert.deepEqual(
      found.map((s) => s.index).sort((a, b) => a - b),
      expected,
    );
    assert.equal(hasNearbySegments(prepared, b), !!expected.length);
    for (const s of found) assert.equal(s.owner, items[s.index].owner);
  }
  const ring = Array.from({ length: 1200 }, (_, i) => {
    const a = (i * 2 * Math.PI) / 1200,
      r = 100 + 30 * Math.sin(a * 15);
    return { x: r * Math.cos(a), y: r * Math.sin(a) };
  });
  ring.push(ring[0]);
  const index = prepareRing(ring);
  for (let i = 0; i < 2000; i++) {
    const p = { x: random() * 400 - 200, y: random() * 400 - 200 };
    assert.equal(pointInPreparedRing(p, index), pointInRing(p, ring));
  }
});
test('convex containment shortcut preserves the original precision boundary test',()=>{
 const random=createSeededRandom('convex-precision-equivalence');
 for(let row=0;row<120;row++){
  const count=4+row%13,angle=random()*6.28,ox=random()*1e6,oy=random()*1e6,outer=Array.from({length:count},(_,i)=>({x:ox+500*Math.cos(angle+i*2*Math.PI/count),y:oy+300*Math.sin(angle+i*2*Math.PI/count)}));outer.push(outer[0]);const prepared=prepareRing(outer);
  for(let k=0;k<40;k++){
   const a=outer[k%count],b=outer[(k+1)%count],t=random(),epsilon=[0,1e-9,-1e-9,5e-8,-5e-8,2e-7,-2e-7][k%7],dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy),p={x:a.x+dx*t-dy/len*epsilon,y:a.y+dy*t+dx/len*epsilon},inner=[p,{x:ox,y:oy},{x:ox+1,y:oy+1},p];
   assert.equal(ringInside(outer,inner),inner.every(p=>pointInPreparedRing(p,prepared)));
  }
 }
});
