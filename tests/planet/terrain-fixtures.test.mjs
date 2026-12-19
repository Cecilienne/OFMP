import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { fromFile } from 'geotiff';
import { addFeature, createProject } from '../../src/editor/model/model.js';
import { createPlanet } from '../../src/planet/project.js';
import { planetAtlas, planetWindow, replacePlanetArea } from '../../src/planet/atlas.js';
import { projectCoordinate } from '../../src/planet/coordinates.js';
import { importContours, prepareTerrainImport } from '../../src/planet/terrain-import.js';
import { terrainContours } from '../../src/planet/terrain.js';
import { mosaicTerrainContours } from '../../src/planet/terrain-mosaic.js';

globalThis.crypto ??= webcrypto;

async function decode(source) {
  const tiff = await fromFile(fileURLToPath(new URL(source, import.meta.url)));
  try {
    const image = await tiff.getImage();
    return {
      geo: { size: [image.getWidth(), image.getHeight()], origin: image.getOrigin(),
        resolution: image.getResolution(), keys: image.getGeoKeys() },
      noData: image.getGDALNoData(),
      values: await image.readRasters({ interleave: true }),
    };
  } finally {
    await tiff.close();
  }
}

const fixture = (name, part) => `../../test-fixtures/${name}-${part}.tif`;
const options = interval => ({ interval, majorEvery: 5, elevationScale: 1 });
const segmentKeys = paths => paths.flatMap(({ elevation, major, points }) =>
  points.slice(1).map((b, i) => {
    const a = points[i];
    const ends = [a, b].map(({ x, y }) => `${x},${y}`).sort().join(':');
    return `${elevation}:${major}:${ends}`;
  })).sort();

function cropRightHalf(dem) {
  const { geo, values, noData } = dem, [w, h] = geo.size, half = w / 2;
  const cropped = new Float32Array(half * h);
  for (let y = 0; y < h; y++) cropped.set(values.subarray(y * w + half, (y + 1) * w), y * half);
  return { geo: { ...geo, size: [half, h], origin: [
    geo.origin[0] + half * geo.resolution[0], geo.origin[1], geo.origin[2],
  ] }, values: cropped, noData };
}

function contiguousDEM(left, right) {
  const [w, h] = left.geo.size, [extra] = right.geo.size, width = w + extra;
  const values = new Float32Array(width * h);
  for (let y = 0; y < h; y++) {
    values.set(left.values.subarray(y * w, (y + 1) * w), y * width);
    values.set(right.values.subarray(y * extra, (y + 1) * extra), y * width + w);
  }
  return { ...left, geo: { ...left.geo, size: [width, h] }, values };
}

const assertSameContours = (paths, expected, expectedKeys = segmentKeys(expected)) => {
  assert.equal(paths.length, expected.length, 'No broken contour fragments or duplicate contour objects');
  const actual = segmentKeys(paths);
  assert.equal(actual.length, expectedKeys.length, 'No duplicated or skipped contour segments');
  assert.ok(actual.every((key, i) => key === expectedKeys[i]), 'Every contour segment agrees with the contiguous DEM');
  assert.ok(!actual.some((key, i) => i > 0 && key === actual[i - 1]), 'Each segment occurs exactly once');
};

for (const [name, interval] of [['queenstown', 10], ['rainier', 25]]) {
  test(`${name} GeoTIFF overlap and edge-only imports agree with one contiguous DEM`, async () => {
    const a = fixture(name, 'a'), b = fixture(name, 'b');
    const [left, fullRight] = await Promise.all([decode(a), decode(b)]);
    const right = cropRightHalf(fullRight);
    const expected = terrainContours(contiguousDEM(left, right), interval);
    const keys = segmentKeys(expected);
    assert.ok(keys.length > 1000);
    const inputs = new Map([[a, left], [b, fullRight], ['adjacent', right]]);
    const read = source => inputs.get(source);
    const load = (sources, source) => prepareTerrainImport(sources, { name, source, options: options(interval) },
      read, mosaicTerrainContours);
    const first = await load([], a);
    const overlap = await load(first.catalog, b);
    const adjacent = await load(first.catalog, 'adjacent');
    assertSameContours(overlap.paths, expected, keys);
    assertSameContours(adjacent.paths, expected, keys);
    const duplicate = await load(overlap.catalog, b);
    assert.equal(duplicate.catalog.length, 2);
    assertSameContours(duplicate.paths, expected, keys);

    const project = createProject();
    const handDrawn = addFeature(project, 'contour', [{ x: 10, y: 10 }, { x: 15, y: 15 }]);
    const view = { x: 0, y: 0, w: 300, h: 200 };
    const commit = (plan, p = project) => importContours(p, plan.tiles, plan.paths, view, change => change());
    commit(first);
    assert.equal(project.features.length, first.paths.length + 1);
    commit(overlap);
    assert.equal(project.features.length, expected.length + 1);
    assert.ok(project.features.includes(handDrawn));
    assert.equal(Object.keys(project.nodes).length, expected.reduce((n, path) => n + path.points.length, 2));
  });
}

test('planet terrain writeback replaces old mosaic contours beyond the local editing window', async () => {
  const a = fixture('queenstown', 'a'), b = fixture('queenstown', 'b');
  const records = new Map([[a, await decode(a)], [b, await decode(b)]]);
  const project = createPlanet();
  const body = project.extensions.planet;
  const select = (west, north, east, south) => {
    const start = projectCoordinate(west, north, body), end = projectCoordinate(east, south, body);
    return { x: start.x, y: start.y, w: end.x - start.x, h: end.y - start.y };
  };
  const edit = change => change();
  const load = (p, source) => prepareTerrainImport(p.extensions.terrainSources || [],
    { name: source, source, options: options(10) }, key => records.get(key), mosaicTerrainContours);
  const apply = (p, plan) => importContours(p, plan.tiles, plan.paths, {}, change => edit(() => {
    change();
    p.extensions.terrainSources = plan.catalog;
  }));
  apply(project, await load(project, a));
  const atlas = planetAtlas(project);
  const before = Object.keys(atlas.features);
  const box = select(168.635, -45.02, 168.665, -45.06);
  const window = planetWindow(project, box, { local: true, detached: true });
  window.extensions.planetOrigin = { planet: body, box, editMode: 'full-geometry', atlasProjectId: project.id };
  assert.ok(before.some(id => !window.features.some(f => f.id === id)));
  const next = await load(window, b);
  const direct = createPlanet();
  apply(direct, next);
  apply(window, next);
  replacePlanetArea(project, window, box);
  const geometry = atlas => Object.values(atlas.features).map(f => ({ elevation: +f.tags.ele,
    major: f.category === 'contour_major', points: f.nodes.map(id => {
      const [x, y] = atlas.nodes[id];
      return { x, y };
    }) }));
  assertSameContours(geometry(atlas), geometry(planetAtlas(direct)));
});
