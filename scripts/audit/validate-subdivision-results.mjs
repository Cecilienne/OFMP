import fs from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import { polygon, clip, area } from "../../src/editor/fill/geometry.js";
import { selfIntersects } from "../../src/building/src/geometry.mjs";

const directory = path.resolve(".desktop-test/split-matching-2026-10-28"),
  fixture = JSON.parse(
    await fs.readFile("tests/fixtures/building/diverse-large-block.json"),
  ),
  report = JSON.parse(
    await fs.readFile(path.join(directory, "after/report.json")),
  ),
  sources = new Set();
let buildings = 0,
  maxOutside = 0,
  maxOverlap = 0;
for (const row of report.rows) {
  const result = JSON.parse(
      await fs.readFile(
        path.join(directory, "after/block-" + row.seed + ".json"),
      ),
    ),
    polys = result.buildings.map((r) => [polygon([r])]);
  assert.equal(result.strategy, "full-source");
  for (let i = 0; i < result.buildings.length; i++) {
    const ring = result.buildings[i];
    assert.ok(!selfIntersects(ring));
    const outside = area(clip.difference(polys[i], [polygon(fixture.rings)]));
    maxOutside = Math.max(maxOutside, outside);
    assert.ok(
      outside < 0.02,
      "Building crossed parcel: seed " +
        row.seed +
        " index " +
        i +
        " area " +
        outside,
    );
    sources.add(result.source[i].template);
    for (let j = 0; j < i; j++) {
      const overlap = area(clip.intersection(polys[i], polys[j]));
      maxOverlap = Math.max(maxOverlap, overlap);
      assert.ok(
        overlap < 0.02,
        "Buildings overlap: seed " +
          row.seed +
          " indices " +
          i +
          "," +
          j +
          " area " +
          overlap,
      );
    }
    buildings++;
  }
}
const result = {
  draws: report.rows.length,
  buildings,
  uniqueSources: sources.size,
  uniquePartitions: report.uniquePartitions,
  partCounts: report.partCounts,
  maxOutsideM2: maxOutside,
  maxOverlapM2: maxOverlap,
  fallbacks: 0,
};
await fs.writeFile(
  path.join(directory, "geometry-validation.json"),
  JSON.stringify(result, null, 2),
);
console.log(JSON.stringify(result));
