import fs from "node:fs/promises";
import assert from "node:assert/strict";
import { fillSnapshot } from "../../src/editor/fill/snapshot.js";
import { fillOptions } from "../../src/editor/fill/options.js";
import { regionalIndex } from "../../src/editor/fill/regional-index.js";
import {
  parcelAt,
  excludePhysicalRoads,
} from "../../src/editor/fill/parcels.js";
import {
  contains,
  polygon,
  clip,
  area,
  points,
} from "../../src/editor/fill/geometry.js";
import { selfIntersects } from "../../src/building/src/geometry.mjs";
const out = ".desktop-test/refinements-2026-10-28",
  p = JSON.parse(await fs.readFile(out + "/source.ofmp")),
  snapshot = fillSnapshot(p),
  rows = [],
  gallery = [];
const queries = [
  { x: 14380, y: 10860 },
  { x: 14190, y: 10460 },
  { x: 14525, y: 11386 },
  { x: 13965, y: 11566 },
  { x: 15050, y: 9500 },
  { x: 14950, y: 9800 },
];
for (const ignoreLowRoads of [true, false])
  for (const excludeBuildings of [false, true]) {
    const options = fillOptions({
        ignoreLowRoads,
        excludeBuildings,
        excludeLand: false,
        randomness: 0,
        setback: 1,
      }),
      cache = new Map(),
      graphCache = new Map();
    let checked = 0,
      failed = 0;
    for (const center of queries) {
      const index = regionalIndex(snapshot, options, "land", center, {
        cache,
        cacheKey: JSON.stringify(options),
        graphCache,
      });
      for (let dx = -12; dx <= 12; dx += 12)
        for (let dy = -12; dy <= 12; dy += 12) {
          const q = { x: center.x + dx, y: center.y + dy },
            face = index.faces
              .filter((f) => contains([f.ring], q))
              .sort((a, b) => a.centerlineAreaM2 - b.centerlineAreaM2)[0];
          if (!face) continue;
          const raw = [polygon([face.ring])],
            usable = excludePhysicalRoads(index, raw, {
              land: true,
              boundary: face.ring,
            });
          if (
            !points(usable).some((g) => contains(g, q)) ||
            points(index.wet).some((g) => contains(g, q)) ||
            points(index.groups).some((g) => contains(g, q))
          )
            continue;
          const start = performance.now(),
            target = parcelAt(index, q),
            row = {
              q,
              ignoreLowRoads,
              excludeBuildings,
              ms: performance.now() - start,
              area: target?.area || 0,
            };
          checked++;
          if (!target) {
            row.failure = "eligible point has no parcel";
            failed++;
          } else {
            if (
              !contains(target.rings, q) ||
              target.parts.some((poly) => poly.some((r) => selfIntersects(r)))
            ) {
              row.failure = "invalid selected geometry";
              failed++;
            }
            const outside = area(clip.difference(target.geometry, raw));
            if (outside > 0.01) {
              row.failure = "parcel leaves its true face";
              failed++;
            }
            if (dx === 0 && dy === 0)
              gallery.push({
                q,
                ignoreLowRoads,
                excludeBuildings,
                rings: target.rings,
                area: target.area,
              });
            if (!excludeBuildings) {
              const again = parcelAt(index, q);
              assert.deepEqual(
                again.rings,
                target.rings,
                "cache changes parcel",
              );
            }
          }
          rows.push(row);
        }
    }
    console.log(
      JSON.stringify({ ignoreLowRoads, excludeBuildings, checked, failed }),
    );
  }
await fs.writeFile(
  out + "/parcel-grid.json",
  JSON.stringify(
    {
      features: p.features.length,
      nodes: Object.keys(p.nodes).length,
      rows,
      gallery,
    },
    null,
    2,
  ),
);
const failures = rows.filter((r) => r.failure);
console.log(JSON.stringify({ checked: rows.length, failures }));
if (failures.length) process.exitCode = 1;
