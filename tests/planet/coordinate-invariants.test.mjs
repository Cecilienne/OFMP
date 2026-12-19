import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import proj4 from 'proj4';
import { createPlanet } from '../../src/planet/project.js';
import { addFeature } from '../../src/editor/model/model.js';
import { projectCoordinate, geographicCoordinate, planetParameters } from '../../src/planet/coordinates.js';
import { nodeGeographic, projectedView, reprojectProject } from '../../src/planet/reproject.js';
import { archivePlanetEdits, planetWindow } from '../../src/planet/atlas.js';

const lonError = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
for (const flattening of [0, 1 / 298.257223563, 0.1, 0.49])
  for (const centralMeridian of [-170, 0, 140])
    for (const editorProjection of ['mercator', 'north', 'south']) {
      test(`projection round trip f=${flattening} central=${centralMeridian} ${editorProjection}`, () => {
        const p = planetParameters({ flattening, centralMeridian, editorProjection, crs: 'EPSG:3395' });
        for (const longitude of [-179.9, -100, 0, 77, 179.9])
          for (const latitude of [-84, -45, -1, 0, 30, 80, 84]) {
            const q = projectCoordinate(longitude, latitude, p),
              back = geographicCoordinate(q, p);
            assert.ok(lonError(back.longitude, longitude) < 1e-8, JSON.stringify({ longitude, latitude, q, back }));
            assert.ok(Math.abs(back.latitude - latitude) < 1e-8, JSON.stringify({ longitude, latitude, q, back }));
          }
      });
    }

for (const crs of ['EPSG:3857', 'EPSG:3395'])
  test(`Mercator agrees with independent PROJ implementation ${crs}`, () => {
    const p = planetParameters({ crs, centralMeridian: 33 });
    const e = projectCoordinate(33, 0, p);
    for (const longitude of [-100, 0, 33, 150])
      for (const latitude of [-80, -35, 0, 46, 80]) {
        const q = projectCoordinate(longitude, latitude, p);
        const expected = proj4(
          'EPSG:4326',
          `+proj=merc +lon_0=33 +a=${p.radius} +b=${p.crs === 'EPSG:3857' ? p.radius : p.radius * (1 - p.flattening)} +units=m +no_defs`,
          [longitude, latitude],
        );
        assert.ok(Math.abs(q.x - e.x - expected[0]) < 1e-5);
        assert.ok(Math.abs(e.y - q.y - expected[1]) < 1e-5);
      }
  });

for (const editorProjection of ['north', 'south'])
  test(`polar display-only samples retain their own geographic anchors ${editorProjection}`, () => {
    const p = createPlanet();
    const a = { longitude: 10, latitude: editorProjection === 'north' ? 60 : -60 },
      b = { longitude: 70, latitude: a.latitude };
    const points = [a, b].map((geo) => {
      const q = projectCoordinate(geo.longitude, geo.latitude, p.extensions.planet);
      return { ...q, geographic: { ...geo, ...q } };
    });
    const f = addFeature(p, 'street', points);
    f.nodes.forEach((id, i) => Object.assign(p.nodes[id], points[i]));
    const copy = projectedView(p, { ...p.extensions.planet, editorProjection });
    const synthetic = copy.features[0].nodes.filter((id) => !p.nodes[id]);
    assert.ok(synthetic.length > 5);
    for (const id of synthetic) {
      const step = Number(id.split(':').at(-1)),
        q = copy.nodes[id],
        geo = { longitude: a.longitude + ((b.longitude - a.longitude) * step) / 20, latitude: a.latitude },
        expected = projectCoordinate(geo.longitude, geo.latitude, copy.extensions.planet);
      assert.ok(Math.hypot(q.x - expected.x, q.y - expected.y) < 1e-5, JSON.stringify({ id, q, geo, expected }));
    }
  });

for (const editorProjection of ['north', 'south'])
  test(`polar polygons sample their closing edge ${editorProjection}`, () => {
    const p = createPlanet(),
      lat = editorProjection === 'north' ? 60 : -60;
    const f = addFeature(
      p,
      'water',
      [
        [10, lat],
        [70, lat],
        [70, lat * 1.2],
      ].map(([longitude, latitude]) => projectCoordinate(longitude, latitude, p.extensions.planet)),
    );
    const copy = projectedView(p, { ...p.extensions.planet, editorProjection });
    assert.ok(
      copy.features[0].nodes.some((id) => id.startsWith(f.id + ':polar:2:')),
      'the implicit polygon closing edge also needs geographic samples',
    );
  });

test('repeated projection and JSON round trips retain geographic point identity including polar anchors', () => {
  let p = createPlanet();
  const points = [
    [-179.99, 0],
    [179.99, 80],
    [30, 89.9999],
    [-77, -89.9999],
    [110, 35],
  ].map(([longitude, latitude]) => ({ longitude, latitude }));
  for (const [i, geo] of points.entries()) {
    const q = projectCoordinate(geo.longitude, geo.latitude, p.extensions.planet);
    p.nodes['point-' + i] = { ...q, geographic: { ...geo, ...q } };
    addFeature(p, 'tree', [{ ...q, id: 'point-' + i }]);
  }
  const ids = p.features.map((f) => f.nodes[0]);
  for (let i = 0; i < 30; i++) {
    reprojectProject(p, {
      ...p.extensions.planet,
      editorProjection: ['north', 'south', 'mercator'][i % 3],
      centralMeridian: [-120, 0, 145][i % 3],
    });
    p = JSON.parse(JSON.stringify(p));
    ids.forEach((id, index) => {
      const geo = nodeGeographic(p.nodes[id], p.extensions.planet);
      assert.ok(lonError(geo.longitude, points[index].longitude) < 1e-8);
      assert.ok(Math.abs(geo.latitude - points[index].latitude) < 1e-8);
    });
  }
});

for (const centralMeridian of [-150, 0, 150])
  test(`archiving points keeps them queryable at their coordinates central=${centralMeridian}`, () => {
    const p = createPlanet();
    reprojectProject(p, { ...p.extensions.planet, centralMeridian });
    for (const longitude of [-179, -100, 0, 100, 179]) {
      const geo = { longitude, latitude: 35 },
        q = projectCoordinate(longitude, 35, p.extensions.planet);
      const f = addFeature(p, 'tree', [q], { name: String(longitude) });
      p.nodes[f.nodes[0]].geographic = { ...geo, ...q };
    }
    archivePlanetEdits(p);
    const overview = planetWindow(
      p,
      { x: 0, y: 0, w: p.extent.width, h: p.extent.height },
      { minimumSize: p.extent.width / 2048 },
    );
    assert.equal(
      overview.features.filter((f) => f.geometry === 'point').length,
      5,
      'screen-size point symbols cannot be culled by zero geographic extent',
    );
    for (const longitude of [-179, -100, 0, 100, 179]) {
      const q = projectCoordinate(longitude, 35, p.extensions.planet),
        window = planetWindow(p, { x: q.x - 100, y: q.y - 100, w: 200, h: 200 });
      const f = window.features.find((f) => f.name === String(longitude));
      assert.ok(f, `missing ${longitude} at central ${centralMeridian}`);
      assert.ok(Math.hypot(window.nodes[f.nodes[0]].x - q.x, window.nodes[f.nodes[0]].y - q.y) < 0.002);
    }
  });
