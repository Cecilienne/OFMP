import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { createProject, addFeature } from "../../src/editor/model/model.js";
import { waterSurfaceLayout, isWaterSurface } from "../../src/editor/geometry/water-surfaces.js";
import { surfaceBoundaryHit,preferContainingSurface,outlineOnlySurface,sharedSurfaceSide } from "../../src/editor/geometry/surface-pick.js";

globalThis.crypto ??= webcrypto;
const rectangle = (x, y, size) => [
  { x, y }, { x: x + size, y }, { x: x + size, y: y + size }, { x, y: y + size },
];

test('land-use polygons select near outlines but not by clicking the filled interior', () => {
  const project = createProject();
  const land = addFeature(project, 'residential', rectangle(0, 0, 100));
  assert.equal(surfaceBoundaryHit(project, land, { x: 50, y: 50 }, 8), false);
  assert.equal(surfaceBoundaryHit(project, land, { x: 50, y: 4 }, 8), true);
  assert.equal(surfaceBoundaryHit(project, land, { x: 50, y: -4 }, 8), true);
});

test('adjacent outline-only surfaces resolve the shared edge from the clicked interior side',()=>{
  const p=createProject(),left=addFeature(p,'park',rectangle(0,0,100)),right=addFeature(p,'residential',rectangle(100,0,100));
  assert.equal(preferContainingSurface(p,[left,right],{x:103,y:50}),right);
  assert.equal(preferContainingSurface(p,[right,left],{x:97,y:50}),left);
  assert.equal(preferContainingSurface(p,[right,left],{x:100,y:-3}),right,'outside both keeps the painter-order tie');
  for(const id of ['house','apartments','building_commercial','airport_terminal']){
    const f=addFeature(p,id,rectangle(300,0,100));
    assert.equal(outlineOnlySurface(p,f),false,id);
    assert.equal(surfaceBoundaryHit(p,f,{x:350,y:50},8),true,id+' interior');
  }
});

test('water polygons use visible shoreline and never capture their filled interior', () => {
  const project = createProject();
  const water = addFeature(project, 'water', rectangle(0, 0, 100));
  const layout = waterSurfaceLayout(project);
  assert.equal(surfaceBoundaryHit(project, water, { x: 50, y: 50 }, 8, layout), false);
  assert.equal(surfaceBoundaryHit(project, water, { x: 50, y: 4 }, 8, layout), true);
  assert.equal(surfaceBoundaryHit(project, water, { x: 50, y: -4 }, 8, layout), true);
});

test('coastline picks agree with full clipping for raw shores, cut islands and wet holes', () => {
  const project = createProject();
  const water = addFeature(project, 'sea', rectangle(0, 0, 300));
  const hole = addFeature(project, 'custom_polygon', rectangle(200, 200, 50));
  water.holes = [hole.nodes];
  project.styles.island.paintClass = 'water';
  const first = addFeature(project, 'island', rectangle(100, 100, 70));
  const second = addFeature(project, 'island', rectangle(140, 140, 60));
  for (const features of [[water], [water, first, second]]) {
    const full = waterSurfaceLayout(project, features);
    const query = waterSurfaceLayout(project, features, null, { forHit: true });
    for (const point of [{ x: 0, y: 200 }, { x: 150, y: 5 }, { x: 103, y: 130 },
      { x: 135, y: 135 }, { x: 250, y: 200 }])
      assert.equal(surfaceBoundaryHit(project, water, point, 6, query), surfaceBoundaryHit(project, water, point, 6, full));
  }
  const layout = waterSurfaceLayout(project, [water, first, second]);
  assert.equal(surfaceBoundaryHit(project, water, { x: 170, y: 165 }, 2, layout), false, 'covered island boundary is not a shoreline');
  assert.equal(surfaceBoundaryHit(project, water, { x: 200, y: 230 }, 2, layout), true, 'original water hole remains selectable');
});

test('shared building and surface boundaries follow the filled side of the cursor', () => {
  const p = createProject();
  const building = addFeature(p, 'house', rectangle(0, 0, 100));
  for (const id of ['park', 'water']) {
    const other = addFeature(p, id, rectangle(100, 0, 100));
    const nearby = addFeature(p, id, rectangle(102, 0, 100));
    const layout = waterSurfaceLayout(p);
    assert.equal(sharedSurfaceSide(p, building, [nearby, other], { x: 104, y: 50 }, 12, layout), other);
    assert.equal(sharedSurfaceSide(p, other, [building], { x: 97, y: 50 }, 12, layout), building);
    assert.equal(sharedSurfaceSide(p, building, [nearby], { x: 104, y: 50 }, 12, layout), building);
  }
});

test('official water-area categories share the water surface path', () => {
  const project = createProject();
  for (const id of ['basin', 'reservoir_land', 'riverbank', 'dock', 'marina']) {
    const feature = addFeature(project, id, rectangle(0, 0, 100));
    assert.equal(isWaterSurface(feature), true, id);
    assert.ok(waterSurfaceLayout(project).surfaces.has(feature.id), id);
  }
});
