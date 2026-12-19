import fs from "node:fs";
import { webcrypto } from "node:crypto";
globalThis.crypto ??= webcrypto;
import assert from "node:assert/strict";
import { validateProject } from "../../src/editor/model/model.js";
import { fillSnapshot } from "../../src/editor/fill/snapshot.js";
import { builtUpArea } from "../../src/editor/scatter/built-up.js";
import { scatterFacilities } from "../../src/editor/scatter/generator.js";
import { polygonCentroid } from "../../src/building/src/geometry.mjs";
import { ringCrossesRoad } from "../../src/building/src/ofmp-generator.mjs";
import {
  nativePrepareRoads,
  nativeRoadCollision,
  nativeDisposeRoads,
  nativeGeometryStats,
} from "../../src/geometry-native/index.mjs";
const base = ".desktop-test/bus-clearance-2026-11-02",
  p = validateProject(JSON.parse(fs.readFileSync(base + "/source.ofmp"))),
  snapshot = fillSnapshot(p, 1, 1),
  buildings = snapshot.features.filter((f) => f.role === "building"),
  roads = snapshot.features
    .filter((f) => f.role === "road")
    .map((f) => ({ points: f.rings[0], widthM: f.widthM }));
const queries = buildings.filter((_, i) => i % 32 === 0).map((f) => f.rings[0]);
let t = performance.now();
const index = nativePrepareRoads(roads),
  buildMs = performance.now() - t;
assert.ok(index);
for (const ring of queries)
  assert.equal(
    nativeRoadCollision(index, ring, 2.5),
    ringCrossesRoad([ring], roads, 2.5),
  );
const measure = (fn) => {
  const values = [];
  for (let i = 0; i < 5; i++) {
    const start = performance.now();
    for (const ring of queries) fn(ring);
    values.push(performance.now() - start);
  }
  return values.sort((a, b) => a - b)[2];
};
const collision = {
  queries: queries.length,
  buildMs,
  jsMs: measure((r) => ringCrossesRoad([r], roads, 2.5)),
  cppMs: measure((r) => nativeRoadCollision(index, r, 2.5)),
};
nativeDisposeRoads(index);
console.log("Collision benchmark:", JSON.stringify(collision));
t = performance.now();
const city = builtUpArea(
    snapshot,
    polygonCentroid(
      buildings.find((f) => f.id === "5fdc70a7-e24e-437f-bc2d-9bc10c7fe449")
        .rings[0],
    ),
  ),
  builtUpMs = performance.now() - t;
console.log("Built-up:", builtUpMs, city?.area);
assert.ok(city);
const areas = city.parts,
  results = [];
for (const category of ["bus_stop", "traffic_signals"]) {
  t = performance.now();
  const result = scatterFacilities({
    snapshot,
    rings: areas[0],
    parts: areas,
    category,
    seed: "bus-road-width-2026-11-02",
  });
  results.push({
    category,
    ms: performance.now() - t,
    count: result.points.length,
    diagnostics: result.diagnostics,
    points: result.points,
  });
}
const output = {
  features: snapshot.features.length,
  collision,
  builtUpMs,
  cityArea: city.area,
  parts: areas.length,
  results,
  nativeStats: nativeGeometryStats,
};
fs.writeFileSync(
  base + "/bus-performance.json",
  JSON.stringify(output, null, 2),
);
console.log(
  JSON.stringify(
    { ...output, results: results.map(({ points, ...rest }) => rest) },
    null,
    2,
  ),
);
