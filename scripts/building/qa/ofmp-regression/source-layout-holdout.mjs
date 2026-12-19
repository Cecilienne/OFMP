import { polygonArea, polygonCentroid } from "../../../../src/building/src/geometry.mjs";
import { dominantRingAngle } from "../../../../src/building/src/ofmp-generator.mjs";

const cache = new WeakMap();
function layout(template) {
  if (cache.has(template)) return cache.get(template);
  const buildings=template.buildings.map(b=>{
    const ring=b.ring_dm.map(([x,y])=>({x:x/10,y:y/10}));
    return {ring,area:polygonArea(ring),center:polygonCentroid(ring)};
  });
  const area=buildings.reduce((s,b)=>s+b.area,0);
  const center=buildings.reduce((s,b)=>({x:s.x+b.center.x*b.area/area,y:s.y+b.center.y*b.area/area}),{x:0,y:0});
  const largest=buildings.reduce((best,b)=>!best||b.area>best.area?b:best,null);
  const result={buildings,area,center,angle:dominantRingAngle(largest.ring)};
  cache.set(template,result);
  return result;
}
const distanceToEdge=(p,a,b)=>{
  const dx=b.x-a.x,dy=b.y-a.y,t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy||1)));
  return Math.hypot(p.x-a.x-t*dx,p.y-a.y-t*dy);
};
const distanceToRing=(p,ring)=>Math.min(...ring.slice(1).map((b,i)=>distanceToEdge(p,ring[i],b)));

// Repeated OSM windows may draw an otherwise identical block with a different
// starting vertex, translation, rotation, or decimetre coordinate rounding.
// Exact hashes alone do not provide an honest withheld-source visual test.
export function sameSourceLayout(reference,candidate,toleranceM=1) {
  const a=layout(reference),b=layout(candidate);
  if(a.buildings.length!==b.buildings.length||Math.abs(a.area/b.area-1)>.03)return false;
  const angles=[0,Math.PI,Math.PI/2,-Math.PI/2,...[0,1,2,3].map(k=>a.angle-b.angle+k*Math.PI/2)];
  for(const angle of angles){
    const cos=Math.cos(angle),sin=Math.sin(angle);
    const transform=p=>({x:a.center.x+(p.x-b.center.x)*cos-(p.y-b.center.y)*sin,y:a.center.y+(p.x-b.center.x)*sin+(p.y-b.center.y)*cos});
    const available=b.buildings.map(building=>({...building,center:transform(building.center),ring:building.ring.map(transform)}));
    let match=true;
    for(const building of a.buildings){
      const index=available.findIndex(other=>Math.abs(building.area-other.area)<=Math.max(2,building.area*.04)
        &&Math.hypot(building.center.x-other.center.x,building.center.y-other.center.y)<=toleranceM
        &&building.ring.every(p=>distanceToRing(p,other.ring)<=toleranceM)
        &&other.ring.every(p=>distanceToRing(p,building.ring)<=toleranceM));
      if(index<0){match=false;break;}
      available.splice(index,1);
    }
    if(match)return true;
  }
  return false;
}
