import fs from "node:fs/promises";
import path from "node:path";
import { performance } from "node:perf_hooks";
import {
  insetRing,
  placeTemplate,
  readPack,
  rectangleRing,
} from "../../../../src/building/src/ofmp-generator.mjs";

const root = path.resolve(process.cwd());
const runs = Math.max(12, Number(process.env.OFMP_DIVERSITY_RUNS ?? 30));
const outputPath = path.resolve(process.env.OFMP_DIVERSITY_OUTPUT ?? "../OFMP-archive-2026-11-06/deprecated/experiments/building_generater-workbench/diversity-latest.json");
const styles = process.env.OFMP_DIVERSITY_STYLES?.split(",") ?? [
  "japan",
  "europe",
  "north-america",
  "china",
  "global-mixed-residential",
  "global-commercial",
  "global-office",
  "global-industrial",
];
const rectangle = insetRing(rectangleRing(120, 80), [8, 8, 8, 8], 0).ring;

function planKey(placed) {
  const indexes = placed.sourceTemplateIndexes ?? [placed.index];
  // The same set of source blocks remains the same scheme even when its
  // angle, scale, cut position or sub-metre jitter differs.
  return [...new Set(indexes.filter((value) => value != null))].sort((a,b)=>a-b).join(",");
}

const results = [];
for (const style of styles) {
  const packPath = path.join(root, "tools", "building_generater", "data", style, "templates-v1.ogb.br");
  const pack = await readPack(packPath);
  const keys = new Set();
  const elapsed = [];
  const penalties = [];
  // Warm ranking/cache once; the reported samples are the actual repeated
  // generation path users exercise.
  placeTemplate(pack, rectangle, { random: () => 0.5, qualityFirst: false });
  for (let run = 0; run < runs; run += 1) {
    const started = performance.now();
    const placed = placeTemplate(pack, rectangle, { qualityFirst: false });
    elapsed.push(performance.now() - started);
    keys.add(planKey(placed));
    penalties.push(placed.boundaryPenalty);
  }
  elapsed.sort((a, b) => a - b);
  results.push({
    style,
    runs,
    distinctPlans: keys.size,
    planKeys: [...keys],
    averageMs: elapsed.reduce((sum, value) => sum + value, 0) / elapsed.length,
    p95Ms: elapsed[Math.min(elapsed.length - 1, Math.floor(elapsed.length * 0.95))],
    maxMs: elapsed.at(-1),
    minBoundaryPenalty: Math.min(...penalties),
    maxBoundaryPenalty: Math.max(...penalties),
  });
}

const report = {
  generatedAt: new Date().toISOString(),
  algorithmRevision: "asymmetric-boundary-v56-ranked-cache-quality-weighted",
  target: "120x80m rectangle, 8m boundary roads (half-width inset), no extra setback",
  mode: "qualityFirst=false, warmed shared pack; excludes cold load and complex targets",
  requiredDistinctPlans: 12,
  results,
};
await fs.mkdir(path.dirname(outputPath), { recursive: true });
await fs.writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
console.log(JSON.stringify(report, null, 2));
