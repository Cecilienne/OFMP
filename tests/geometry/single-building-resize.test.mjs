import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import { generateSingleBuilding } from "../../src/building/src/individual-buildings.mjs";
import { createSeededRandom } from "../../src/building/src/ofmp-generator.mjs";
import { polygonArea } from "../../src/building/src/geometry.mjs";
import { polygon } from "../../src/editor/fill/geometry.js";
test("explicit smaller/larger searches respect the requested footprint area even in a fitted gap", async () => {
  const pack = JSON.parse(
      gunzipSync(
        await fs.readFile("src/building/runtime-data/japan/templates-v1.json.gz"),
      ),
    ),
    point = { x: 50, y: 50 },
    available = [
      polygon([
        [
          { x: 30, y: 30 },
          { x: 70, y: 30 },
          { x: 70, y: 70 },
          { x: 30, y: 70 },
        ],
      ]),
    ];
  for (const [target, min, max] of [
    [100, 80, 120],
    [300, 250, 350],
  ]) {
    const made = generateSingleBuilding(pack, {
      point,
      available,
      averageArea: target,
      areaBounds: { min, max },
      random: createSeededRandom("resize-" + target),
      sizeRandomness: 0,
    });
    assert.ok(made);
    const area = polygonArea(made.ring);
    assert.ok(
      area >= min && area <= max,
      "requested " + target + " but produced " + area,
    );
  }
});
