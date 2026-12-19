import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
globalThis.crypto ??= webcrypto;
import { createPlanet } from "../../src/planet/project.js";
import { addFeature, validateProject } from "../../src/editor/model/model.js";
import {
  archivePlanetEdits,
  planetWindow,
  replacePlanetArea,
} from "../../src/planet/atlas.js";
import {
  projectCoordinate,
  geographicCoordinate,
} from "../../src/planet/coordinates.js";
import { cropMap } from "../../src/planet/transfer.js";
import { selectionBox } from "../../src/planet/transfer.js";
import { mercatorSelection } from "../../src/planet/edit-window.js";
import { terrainContours } from "../../src/planet/terrain.js";
import { mosaicTerrainContours } from "../../src/planet/terrain-mosaic.js";

test('terrain tiles join at matching elevations while retaining no-data gaps', () => {
  const tile = left => {
    const geo = { size: [4, 4], origin: [left, 4], resolution: [1, -1], keys: { GeographicTypeGeoKey: 4326 } };
    const values = Float32Array.from({ length: 16 }, (_, i) => 5 + 10 * Math.floor(i / 4));
    return { dem: { geo, values }, options: { interval: 10, majorEvery: 2, elevationScale: 1 } };
  };
  const joined = mosaicTerrainContours([tile(0), tile(4)]);
  assert.deepEqual(joined.map(path => [path.elevation, path.major]), [[10, false], [20, true], [30, false]]);
  for (const path of joined) {
    assert.equal(Math.min(...path.points.map(point => point.x)), .5);
    assert.equal(Math.max(...path.points.map(point => point.x)), 7.5);
    assert.ok(path.points.every(point => point.y === path.points[0].y));
  }
  const values = Float32Array.from([0,0,0,0,-9999,10,10,10,10,10,10,10]);
  const paths = terrainContours({ geo: { size: [6,2] }, values, noData: -9999 }, 5);
  assert.ok(paths.every(path => path.elevation >= 0));
  assert.ok(paths.every(path => path.points.every(point => point.x < 4.5)));
  const hole = tile(4);
  hole.dem.noData = -9999;
  for (let i = 0; i < 16; i += 4) hole.dem.values[i] = -9999;
  assert.equal(mosaicTerrainContours([tile(0), hole]).length, 6);
});

for (const view of ["north", "south"])
  test(
    "a polar geographic selection becomes a rectangular Mercator workspace: " +
      view,
    () => {
      const p = createPlanet({ editorProjection: view }),
        lat = view === "north" ? 30 : -30,
        corners = [
          { longitude: 119.9, latitude: lat + 0.1 },
          { longitude: 120.1, latitude: lat - 0.1 },
        ],
        selected = selectionBox(...corners, p.extensions.planet),
        before = structuredClone(p.extensions.planet),
        result = mercatorSelection(p.extensions.planet, {
          ...selected,
          selectionCorners: corners,
        });
      assert.equal(result.projection.editorProjection, "mercator");
      assert.ok(!result.box.polarPolygon);
      assert.deepEqual(p.extensions.planet, before);
      const expected = projectCoordinate(
        corners[0].longitude,
        corners[0].latitude,
        result.projection,
      );
      assert.ok(
        Math.abs(result.box.x - expected.x) < 1e-6 &&
          Math.abs(result.box.y - expected.y) < 1e-6,
      );
    },
  );
test("a Mercator workspace never silently drops a polar cap outside its valid latitude", () => {
  const p = createPlanet(),
    corners = [
      { longitude: 10, latitude: 89 },
      { longitude: 11, latitude: 80 },
    ];
  const selected = selectionBox(...corners, p.extensions.planet);
  assert.throws(
    () =>
      mercatorSelection(p.extensions.planet, {
        ...selected,
        selectionCorners: corners,
      }),
    /有效纬度/,
  );
});

for (const view of ["north", "south"])
  for (const mode of ["full-geometry", "cropped-file"])
    for (const longitude of [120, 180])
      test(
        "Mercator planar edits write back into " +
          view +
          " without changing camera: " +
          mode +
          " longitude=" +
          longitude,
        () => {
          const p = createPlanet({ editorProjection: view }),
            lat = view === "north" ? 30 : -30;
          p.extensions.planet.view = view;
          p.extensions.planet.viewport = {
            x: 100,
            y: 200,
            w: 3000,
            h: 2000,
            projection: view,
          };
          addFeature(
            p,
            "custom_point",
            [projectCoordinate(longitude, lat, p.extensions.planet)],
            { name: "control" },
          );
          archivePlanetEdits(p);
          const projection = {
              ...p.extensions.planet,
              editorProjection: "mercator",
            },
            center = projectCoordinate(longitude, lat, projection),
            box = { x: center.x - 1000, y: center.y - 1000, w: 2000, h: 2000 },
            camera = structuredClone(p.extensions.planet),
            old = planetWindow(p, box, { projection });
          let edited;
          if (mode === "full-geometry") {
            edited = planetWindow(p, box, {
              projection,
              local: true,
              detached: true,
            });
            edited.extensions.planetOrigin = {
              planet: projection,
              box,
              atlasProjectId: p.id,
              editMode: mode,
            };
          } else edited = cropMap(old, box);
          const point = edited.nodes[edited.features[0].nodes[0]];
          point.x += 10;
          const expected = geographicCoordinate(
            { x: point.x + box.x, y: point.y + box.y },
            projection,
          );
          replacePlanetArea(p, edited, box, old);
          validateProject(JSON.parse(JSON.stringify(p)));
          assert.deepEqual(
            p.extensions.planet,
            camera,
            "writeback changed the outer projection/camera",
          );
          const feature = Object.values(p.extensions.planetAtlas.features).find(
            (f) => f.name === "control",
          );
          assert.ok(
            feature,
            "cross-projection writeback discarded the edited object",
          );
          const actual = p.extensions.planetAtlas.nodes[feature.nodes[0]];
          assert.ok(
            Math.abs(
              ((actual[0] / 1e8 - expected.longitude + 540) % 360) - 180,
            ) < 2e-8 && Math.abs(actual[1] / 1e8 - expected.latitude) < 2e-8,
            JSON.stringify({ actual, expected }),
          );
        },
      );
