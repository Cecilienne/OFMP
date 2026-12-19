import fs from "node:fs/promises";
import { scatterFacilities } from "../../src/editor/scatter/generator.js";
import { pathToFileURL } from "node:url";
import path from "node:path";
if (!process.argv[2])
  throw Error("请提供改动前版本的 resources/app 路径或验收基线目录");
const { scatterFacilities: previousScatter } = await import(
  pathToFileURL(
    path.resolve(process.argv[2], "src/editor/scatter/generator.js"),
  )
);
const D = ".desktop-test/scatter-city-2026-10-31";
const snapshot = JSON.parse(await fs.readFile(D + "/snapshot.json", "utf8")),
  accepted = JSON.parse(
    await fs.readFile(D + "/city-validation-accepted.json", "utf8"),
  );
const previous = {
  ...snapshot,
  features: snapshot.features.map((f) => ({
    ...f,
    hostUse:
      {
        mall: "retail",
        department_store: "retail",
        hotel: "generic",
        supermarket: "retail",
      }[f.hostUse] || f.hostUse,
  })),
};
const results = [], occupied = [];
for (const category of ["restaurant", "cafe", "fast_food", "clothes"]) {
  const seed = "detail-comparison-" + category,
    after = scatterFacilities({
      snapshot,
      parts: accepted.region.parts,
      rings: accepted.region.rings,
      category,
      seed,
      layoutSeed: "city-common-layout",
      occupied,
    });
  let oldPoints = [];
  for (const rings of accepted.region.parts)
    oldPoints.push(
      ...previousScatter({ snapshot: previous, rings, category, seed }).points,
    );
  results.push({ category, before: oldPoints, after });
  occupied.push(...after.points.map((point, i) => ({
    category,
    point,
    host: after.diagnostics.placements[i]?.host,
    layoutSource: after.diagnostics.placements[i]?.layoutSource,
    sourceUnit: after.diagnostics.placements[i]?.sourceUnit,
  })));
  console.log(category, oldPoints.length, after.points.length);
}
await fs.writeFile(
  D + "/host-city-comparison.json",
  JSON.stringify({ sourceSHA256: accepted.sourceSHA256, results }, null, 2),
);
