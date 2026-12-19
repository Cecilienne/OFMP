import fs from "node:fs/promises";
import path from "node:path";
import { performance } from "node:perf_hooks";
import {
  placeTemplate,
  readPack,
  rectangleRing,
  insetRing,
} from "../../../../src/building/src/ofmp-generator.mjs";

const root = path.resolve(process.cwd());
const styles = [
  "japan",
  "europe",
  "north-america",
  "china",
  "global-mixed-residential",
  "global-commercial",
  "global-office",
  "global-industrial",
];
const outputPath = path.resolve(process.env.OFMP_BENCHMARK_OUTPUT ?? "../OFMP-archive-2026-11-06/deprecated/tools-building_generater/process/qa/ofmp-render/performance-latest.json");
const lRing = [
  { x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 80 },
  { x: 60, y: 80 }, { x: 60, y: 50 }, { x: 0, y: 50 }, { x: 0, y: 0 },
];
const rectangle = insetRing(rectangleRing(120, 80), [8, 8, 8, 8], 0).ring;

function seededRandom(seed) {
  let state = (0x9e3779b9 + seed * 1013903) >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function planKey(placed) {
  const indexes = placed.sourceTemplateIndexes ?? [placed.index];
  const unique = [...new Set(indexes.filter((value) => value != null))].join(",");
  const split = placed.splitPartCount ? `${placed.splitPartCount}:${Number(placed.splitFraction ?? 0).toFixed(3)}:${Number(placed.splitAxis ?? 0).toFixed(3)}` : "direct";
  return `${unique}|${split}`;
}

async function measure(pack, target, targetName, style) {
  // Warm the module and JIT once; this is not included in the reported time.
  placeTemplate(pack, target, { random: () => 0.5 });
  const samples = [];
  const keys = new Set();
  for (let run = 0; run < 3; run += 1) {
    const started = performance.now();
    const placed = placeTemplate(pack, target, { random: seededRandom(run + targetName.length * 17) });
    const elapsedMs = performance.now() - started;
    samples.push({
      elapsedMs: Number(elapsedMs.toFixed(2)),
      boundaryPenalty: Number(placed.boundaryPenalty.toFixed(5)),
      buildings: placed.buildings.length,
      splitParts: placed.splitPartCount ?? 1,
      planKey: planKey(placed),
    });
    keys.add(planKey(placed));
  }
  return {
    style,
    target: targetName,
    samples,
    averageMs: Number((samples.reduce((sum, sample) => sum + sample.elapsedMs, 0) / samples.length).toFixed(2)),
    maxMs: Number(Math.max(...samples.map((sample) => sample.elapsedMs)).toFixed(2)),
    distinctPlans: keys.size,
  };
}

const results = [];
for (const style of styles) {
  const packPath = path.join(root, "tools", "building_generater", "data", style, "templates-v1.ogb.br");
  const pack = await readPack(packPath);
  results.push(await measure(pack, rectangle, "rectangle", style));
  results.push(await measure(pack, lRing, "concave-l", style));
}
const summary = {
  generatedAt: new Date().toISOString(),
  algorithmRevision: "asymmetric-boundary-v56-ranked-cache-quality-weighted",
  targetAverageMs: 500,
  targetExtremeMs: [2000, 4000],
  results,
  overallAverageMs: Number((results.reduce((sum, result) => sum + result.averageMs, 0) / results.length).toFixed(2)),
  overallMaxMs: Number(Math.max(...results.map((result) => result.maxMs)).toFixed(2)),
};
await fs.mkdir(path.dirname(outputPath), { recursive: true });
await fs.writeFile(outputPath, `${JSON.stringify(summary, null, 2)}\n`, "utf8");
console.log(JSON.stringify(summary, null, 2));
