import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { createProject, addFeature, validateProject } from '../../src/editor/model/model.js';
import { importMap, cropMap, placementBox } from '../../src/planet/transfer.js';
import { createPlanet } from '../../src/planet/project.js';
import { archivePlanetEdits, planetWindow, replacePlanetArea } from '../../src/planet/atlas.js';
import { projectCoordinate, geographicCoordinate } from '../../src/planet/coordinates.js';

function fixture() {
  const p = createProject();
  p.extent = { width: 1000, height: 800 };
  const f = addFeature(p, 'street', [
    { x: 100, y: 200 },
    { x: 600, y: 200 },
  ]);
  p.extensions.engineeringGuides = {
    road: [
      {
        id: 'line',
        type: 'line',
        a: { x: 100, y: 200 },
        b: { x: 600, y: 200 },
        supportOriginal: { a: { x: 100, y: 200 }, b: { x: 600, y: 200 } },
      },
      { id: 'circle', type: 'circle', center: { x: 600, y: 400 }, radius: 100 },
      {
        id: 'spiral',
        type: 'spiral',
        from: 'line',
        to: 'circle',
        points: [
          { x: 500, y: 200 },
          { x: 550, y: 250 },
        ],
        pieces: [{ length: 80, k0: 0, k1: 0.01 }],
        contacts: [{ point: { x: 500, y: 200 }, parameter: 400 }],
        sourcePath: f.id,
      },
    ],
    rail: [{ id: 'rail', type: 'line', a: { x: 200, y: 500 }, b: { x: 700, y: 500 } }],
  };
  f.extensions = { engineeringGuideIds: ['line', 'spiral'] };
  p.extensions.engineeringRouteIndex = { road: { line: [f.id], spiral: [f.id] }, rail: {} };
  return { p, f };
}
test('merging projects retains guide geometry and remaps dependencies without UUID collisions', () => {
  const { p: source } = fixture(),
    target = createProject();
  for (let i = 0; i < 2; i++)
    importMap(target, source, { x: 10 + i * 2000, y: 20, w: 2000, h: 1600, scale: 2 }, false);
  assert.equal(target.extensions.engineeringGuides?.road.length, 6);
  const guides = target.extensions.engineeringGuides.road;
  assert.equal(new Set(guides.map((g) => g.id)).size, 6);
  for (let i = 0; i < 2; i++) {
    const [line, circle, spiral] = guides.slice(i * 3, i * 3 + 3),
      f = target.features[i];
    assert.deepEqual(line.a, { x: 210 + i * 2000, y: 420 });
    assert.equal(circle.radius, 200);
    assert.equal(spiral.from, line.id);
    assert.equal(spiral.to, circle.id);
    assert.equal(spiral.sourcePath, f.id);
    assert.equal(spiral.pieces[0].length, 160);
    assert.equal(spiral.pieces[0].k1, 0.005);
    assert.deepEqual(f.extensions.engineeringGuideIds, [line.id, spiral.id]);
    assert.deepEqual(target.extensions.engineeringRouteIndex.road[line.id], [f.id]);
  }
  validateProject(JSON.parse(JSON.stringify(target)));
});
test('a crop retains complete engineering dependencies, translated once, and route ownership', () => {
  const { p } = fixture(),
    cropped = cropMap(p, { x: 50, y: 100, w: 650, h: 500 });
  assert.equal(cropped.extensions.engineeringGuides?.road.length, 3);
  assert.deepEqual(cropped.extensions.engineeringGuides.road[0].a, { x: 50, y: 100 });
  assert.deepEqual(cropped.extensions.engineeringGuides.road[2].points[0], { x: 450, y: 100 });
  const f = cropped.features[0];
  assert.deepEqual(cropped.extensions.engineeringRouteIndex.road.line, [f.id]);
  assert.deepEqual(f.extensions.engineeringGuideIds, ['line', 'spiral']);
});
test('planet import, archive, local editing and writeback preserve engineering data', () => {
  const { p } = fixture(),
    planet = createPlanet(),
    box = placementBox(p, planet.extensions.planet, { longitude: 30, latitude: 20 });
  importMap(planet, p, box);
  archivePlanetEdits(planet);
  const before = structuredClone(planet.extensions.engineeringGuides);
  const local = planetWindow(planet, box, { local: true });
  assert.equal(local.extensions.engineeringGuides?.road.length, 3);
  assert.ok(Math.abs(local.extensions.engineeringGuides.road[0].a.x - 100 * box.scale) < 1e-6);
  local.extensions.planetOrigin = { editMode: 'full-geometry', box };
  replacePlanetArea(planet, local, box);
  const spiralId = before.road[2].id;
  before.road[2].sourcePath = planet.extensions.engineeringRouteIndex.road[spiralId][0];
  assert.deepEqual(
    planet.extensions.engineeringGuides,
    before,
    'an unchanged edit must not perturb existing guide geometry or IDs',
  );
  const liveIds = new Set([
    ...planet.features.map((f) => f.id),
    ...Object.keys(planet.extensions.planetAtlas.features),
  ]);
  for (const owners of Object.values(planet.extensions.engineeringRouteIndex.road))
    for (const id of owners)
      assert.ok(liveIds.has(id), 'route ownership must not retain deleted feature IDs');
});

test('planet guide materializations follow the selected projection while preserving their original data', () => {
  const { p } = fixture(),
    planet = createPlanet(),
    box = placementBox(p, planet.extensions.planet, { longitude: 30, latitude: 65 });
  importMap(planet, p, box);
  archivePlanetEdits(planet);
  const canonical = structuredClone(planet.extensions.engineeringGuides),
    original = canonical.road[0].a;
  for (const editorProjection of ['north', 'south']) {
    const projection = { ...planet.extensions.planet, editorProjection },
      geo = geographicCoordinate(original, planet.extensions.planet),
      expected = projectCoordinate(geo.longitude, geo.latitude, projection);
    const view = planetWindow(
      planet,
      { x: expected.x - 500, y: expected.y - 500, w: 1000, h: 1000 },
      { local: true, projection },
    );
    const actual = view.extensions.engineeringGuides.road[0].a;
    assert.ok(
      Math.hypot(actual.x - 500, actual.y - 500) < 1e-6,
      'guide coordinates must use the view projection',
    );
  }
  assert.deepEqual(
    planet.extensions.engineeringGuides,
    canonical,
    'materialization cannot mutate source guides',
  );
});
