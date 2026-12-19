import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../../assets/vendor/three/three.module.js';
import { GlobeView } from '../../src/planet/globe.js';
import { planetParameters, planetExtent,projectCoordinate } from '../../src/planet/coordinates.js';

// Independent geodetic ECEF coordinates (axes matched to the editor camera).
function geodetic(lon, lat, f) {
  const r = Math.PI / 180,
    phi = lat * r,
    lambda = lon * r,
    e2 = f * (2 - f),
    n = 1 / Math.sqrt(1 - e2 * Math.sin(phi) ** 2);
  return new THREE.Vector3(
    n * Math.cos(phi) * Math.sin(lambda),
    n * (1 - e2) * Math.sin(phi),
    n * Math.cos(phi) * Math.cos(lambda),
  );
}
for (const flattening of [0, 1 / 298.257223563, 0.49])
  for (const [longitude, latitude] of [
    [0, 0],
    [179, 20],
    [-130, 70],
    [40, -75],
  ])
    for (const zoom of [0.5, 4, 100, 50000])
      test(`globe geographic ray hit f=${flattening} center=${longitude},${latitude} zoom=${zoom}`, () => {
        const width = 1200,
          height = 800,
          left = 120,
          top = 60,
          group = new THREE.Group(),
          camera = new THREE.PerspectiveCamera(40, width / height, Math.min(0.01, 1 / zoom), 20);
        group.rotation.set((latitude * Math.PI) / 180, (-longitude * Math.PI) / 180, 0, 'XYZ');
        group.updateMatrixWorld(true);
        camera.position.copy(geodetic(longitude, latitude, flattening).applyMatrix4(group.matrixWorld));
        camera.position.z += 2.6 / zoom;
        camera.updateProjectionMatrix();
        camera.updateMatrixWorld(true);
        const globe = {
          planet: { flattening },
          group,
          camera,
          ray: new THREE.Raycaster(),
          renderer: { domElement: { getBoundingClientRect: () => ({ width, height, left, top }) } },
        };
        for (const [dx, dy] of [
          [0, 0],
          [-1, -1],
          [1, 1],
          [-0.2, 0.3],
          [0.4, -0.1],
        ]) {
          const lon = longitude + dx / zoom,
            lat = latitude + dy / zoom,
            point = geodetic(lon, lat, flattening).applyMatrix4(group.matrixWorld).project(camera);
          const back = GlobeView.prototype.pick.call(globe, {
            clientX: left + ((point.x + 1) * width) / 2,
            clientY: top + ((1 - point.y) * height) / 2,
          });
          assert.ok(back);
          assert.ok(Math.abs(back.latitude - lat) < 1e-6, JSON.stringify({ lon, lat, back }));
          assert.ok(Math.abs(((back.longitude - lon + 540) % 360) - 180) < 1e-6, JSON.stringify({ lon, lat, back }));
        }
      });

for (const editorProjection of ['north', 'south'])
  test('polar vector cap uses the same geographic raster frame '+editorProjection, async () => {
    const planet=planetParameters({editorProjection}),extent=planetExtent(planet),key=editorProjection+'Cap',image={width:16,height:16},calls=[],globe={planet,vectorLayers:new Map(),vectorRasters:{setLayers:async layers=>calls.push(layers)},requestRender(){}};
    GlobeView.prototype.setPatch.call(globe,{x:0,y:0,w:extent.width,h:extent.height},image,true,planet,key);
    await Promise.resolve();assert.equal(calls.length,1);assert.equal(calls[0][0].image,image);
    const {imageUV}=await import('../../src/planet/raster-geography.js');
    for(const longitude of [-123,-43,17,73,153])for(const latitude of [62.3,70.3,81.3]){
      const lat=latitude*(editorProjection==='north'?1:-1),uv=imageUV(calls[0][0].frame,longitude,lat),point=projectCoordinate(longitude,lat,planet);
      assert.ok(Math.abs(uv.x-point.x/extent.width)<1e-10);assert.ok(Math.abs(uv.y-point.y/extent.height)<1e-10);
    }
  });
