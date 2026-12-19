import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../src/building");
const outputDir = path.join(root, "process/qa/stats");
const styles = ["japan", "europe", "north-america", "china", "global-mixed-residential", "global-commercial", "global-office", "global-industrial"];
const iterations = 20_000;

function rngFor(text) {
  let state = 2166136261;
  for (const character of text) state = Math.imul(state ^ character.charCodeAt(0), 16777619);
  return () => {
    state = (state + 0x6D2B79F5) | 0;
    let value = Math.imul(state ^ state >>> 15, 1 | state);
    value ^= value + Math.imul(value ^ value >>> 7, 61 | value);
    return ((value ^ value >>> 14) >>> 0) / 4294967296;
  };
}

function mean(values) { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null; }
function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}
function quantile(values, fraction) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * fraction)))];
}
function round(value, digits = 4) {
  return value === null || value === undefined || !Number.isFinite(value) ? null : Number(value.toFixed(digits));
}

function permutationPValue(differences, label) {
  const observed = Math.abs(mean(differences));
  if (!differences.length || observed === 0) return { observed: round(observed), p: 1 };
  const random = rngFor(`paired-permutation|${label}`);
  let extreme = 0;
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    let total = 0;
    for (const difference of differences) total += (random() < 0.5 ? -1 : 1) * difference;
    if (Math.abs(total / differences.length) >= observed - 1e-12) extreme += 1;
  }
  return { observed: round(observed), p: round((extreme + 1) / (iterations + 1), 6) };
}

function bootstrapMeanInterval(differences, label) {
  if (!differences.length) return [null, null];
  const random = rngFor(`paired-bootstrap|${label}`);
  const means = [];
  for (let iteration = 0; iteration < 10_000; iteration += 1) {
    let total = 0;
    for (let index = 0; index < differences.length; index += 1) total += differences[Math.floor(random() * differences.length)];
    means.push(total / differences.length);
  }
  return [round(quantile(means, 0.025)), round(quantile(means, 0.975))];
}

function signTestPValue(differences) {
  const nonzero = differences.filter((difference) => difference !== 0);
  if (!nonzero.length) return 1;
  const positives = nonzero.filter((difference) => difference > 0).length;
  const n = nonzero.length;
  let probability = 0;
  for (let k = 0; k <= n; k += 1) {
    if (Math.min(k, n - k) <= Math.min(positives, n - positives)) {
      let coefficient = 1;
      for (let i = 1; i <= k; i += 1) coefficient = coefficient * (n - i + 1) / i;
      probability += coefficient / (2 ** n);
    }
  }
  return round(Math.min(1, probability), 6);
}

async function readStyle(style) {
  const buildDir = path.join(root, "process/qa/build", style);
  const report = JSON.parse(await fs.readFile(path.join(buildDir, "cleanup-report.json"), "utf8"));
  const templates = JSON.parse(gunzipSync(await fs.readFile(path.join(buildDir, "templates-v1.json.gz"))).toString("utf8"));
  const templateById = new Map(templates.templates.map((template) => [template.id, template]));
  const rows = report.examples.map((target) => {
    const blockArea = Math.max(1, target.block_area_m2);
    const osmDensity = target.osm_footprint_area_m2 / blockArea;
    const generatedDensity = target.generated_footprint_area_m2 / blockArea;
    const osmCountDensity = target.osm_buildings / blockArea;
    const generatedCountDensity = target.generated_buildings / blockArea;
    const sourceIds = target.template_ids ?? [];
    const sourceTemplates = sourceIds.map((id) => templateById.get(id)).filter(Boolean);
    const hasCompositeBaseline = String(target.method ?? "").startsWith("composite-block")
      && Number.isFinite(target.composite_source_baseline_count)
      && Number.isFinite(target.composite_source_baseline_area_m2);
    const sourceBuildings = hasCompositeBaseline
      ? target.composite_source_baseline_count
      : sourceTemplates.reduce((sum, template) => sum + template.buildings.length, 0);
    // Compare output with the selected source buildings after their actual
    // block transform. The target face is the denominator: using source
    // template area here hides losses whenever several smaller source blocks
    // are stitched into one larger target.
    const pieceScales = new Map((target.boundary_fragments ?? [])
      .filter((fragment) => fragment.matched && fragment.templateId)
      .map((fragment) => [fragment.templateId, fragment.source_piece_scale ?? (fragment.sourceLength > 0 ? fragment.targetLength / fragment.sourceLength : 1)]));
    const directScale = Number.isFinite(target.direct_match_scale) ? target.direct_match_scale : 1;
    const mappedSourceAreaFromTemplates = sourceTemplates.reduce((sum, template) => {
      const scale = String(target.method ?? "").startsWith("composite-block")
        ? (pieceScales.get(template.id) ?? 1)
        : directScale;
      return sum + template.buildings.reduce((area, building) => area + (building.area_dm2 ?? 0) / 100, 0) * scale * scale;
    }, 0);
    const mappedSourceBlockArea = sourceTemplates.reduce((sum, template) => {
      const scale = String(target.method ?? "").startsWith("composite-block")
        ? (pieceScales.get(template.id) ?? 1)
        : directScale;
      return sum + (template.area_dm2 ?? 0) / 100 * scale * scale;
    }, 0);
    const mappedSourceArea = hasCompositeBaseline ? target.composite_source_baseline_area_m2 : mappedSourceAreaFromTemplates;
    const sourceCountDensity = (sourceTemplates.length || hasCompositeBaseline) ? sourceBuildings / blockArea : null;
    const generatedCoverage = target.generated_footprint_area_m2 / blockArea;
    const sourceCoverage = (sourceTemplates.length || hasCompositeBaseline) ? mappedSourceArea / blockArea : null;
    return {
      id: target.id,
      method: target.method,
      blockAreaM2: target.block_area_m2,
      osmBuildings: target.osm_buildings,
      generatedBuildings: target.generated_buildings,
      osmDensity,
      generatedDensity,
      osmCountDensity,
      generatedCountDensity,
      sourceCountDensity,
      generatedCoverage,
      sourceCoverage,
      mappedSourceArea,
      mappedSourceBlockArea,
      countDifference: target.generated_buildings - target.osm_buildings,
      densityDifference: generatedDensity - osmDensity,
      countRatio: target.generated_buildings / Math.max(1, target.osm_buildings),
      densityRatio: generatedDensity / Math.max(1e-9, osmDensity),
      sourceBalanceAdded: target.source_balance_added ?? 0,
      sourceBuildings,
      sourceDensity: mappedSourceBlockArea > 0 ? mappedSourceArea / mappedSourceBlockArea : null,
      sourceTemplateCount: sourceTemplates.length,
      compositeSourceBaseline: hasCompositeBaseline,
      directFeasibleSourceBuildings: target.direct_feasible_source_buildings ?? null,
      directFeasibleSourceArea: target.direct_feasible_source_area_m2 ?? null,
      internalRoadSegments: target.internal_road_segments ?? null,
      sourceIntegrityPassed: target.source_integrity?.passed ?? null,
    };
  });
  const countDifferences = rows.map((row) => row.countDifference);
  const densityDifferences = rows.map((row) => row.densityDifference);
  const countDensityDifferences = rows.map((row) => row.generatedCountDensity - row.osmCountDensity);
  const countTest = permutationPValue(countDifferences, `${style}|count`);
  const densityTest = permutationPValue(densityDifferences, `${style}|density`);
  const countDensityTest = permutationPValue(countDensityDifferences, `${style}|count-density`);
  // A target rejected by the interior-coverage guard or a non-North-American
  // target with no boundary route has no generated buildings by design. Keep
  // those rows in the all-target test, but report a second supported-only view
  // so a zero-output failure is not mistaken for a normal density mismatch.
  const supportedRows = rows.filter((row) => row.generatedBuildings > 0 && !String(row.method ?? "").includes("interior-coverage-rejected"));
  const supportedCountDifferences = supportedRows.map((row) => row.countDifference);
  const supportedDensityDifferences = supportedRows.map((row) => row.densityDifference);
  const countMean = mean(countDifferences);
  const densityMean = mean(densityDifferences);
  const directRows = rows.filter((row) => String(row.method ?? "").startsWith("matched-block"));
  const feasibleCountRows = directRows.filter((row) => Number.isFinite(row.directFeasibleSourceBuildings));
  const feasibleCountDifferences = feasibleCountRows.map((row) => row.generatedBuildings - row.directFeasibleSourceBuildings);
  const feasibleCoverageRows = directRows.filter((row) => Number.isFinite(row.directFeasibleSourceArea));
  const feasibleCoverageDifferences = feasibleCoverageRows.map((row) => row.generatedDensity - (row.directFeasibleSourceArea / Math.max(1, row.blockAreaM2)));
  const sourceRows = rows.filter((row) => Number.isFinite(row.sourceCountDensity) && Number.isFinite(row.sourceCoverage));
  return {
    style,
    n: rows.length,
    count: {
      osmMean: round(mean(rows.map((row) => row.osmBuildings)), 3),
      generatedMean: round(mean(rows.map((row) => row.generatedBuildings)), 3),
      osmMedian: round(median(rows.map((row) => row.osmBuildings)), 3),
      generatedMedian: round(median(rows.map((row) => row.generatedBuildings)), 3),
      meanDifference: round(countMean, 3),
      meanDifference95CI: bootstrapMeanInterval(countDifferences, `${style}|count`),
      medianDifference: round(median(countDifferences), 3),
      medianRatio: round(median(rows.map((row) => row.countRatio)), 4),
      pairedPermutationP: countTest.p,
      signTestP: signTestPValue(countDifferences),
      significantAt05: countTest.p < 0.05,
    },
    countDensity: {
      unit: "buildings per square metre",
      osmMean: round(mean(rows.map((row) => row.osmCountDensity)), 7),
      generatedMean: round(mean(rows.map((row) => row.generatedCountDensity)), 7),
      osmMedian: round(median(rows.map((row) => row.osmCountDensity)), 7),
      generatedMedian: round(median(rows.map((row) => row.generatedCountDensity)), 7),
      meanDifference: round(mean(countDensityDifferences), 7),
      meanDifference95CI: bootstrapMeanInterval(countDensityDifferences, `${style}|count-density`),
      medianDifference: round(median(countDensityDifferences), 7),
      medianRatio: round(median(rows.map((row) => row.generatedCountDensity / Math.max(1e-9, row.osmCountDensity))), 4),
      pairedPermutationP: countDensityTest.p,
      signTestP: signTestPValue(countDensityDifferences),
      significantAt05: countDensityTest.p < 0.05,
    },
    coverage: {
      osmMean: round(mean(rows.map((row) => row.osmDensity)), 5),
      generatedMean: round(mean(rows.map((row) => row.generatedDensity)), 5),
      osmMedian: round(median(rows.map((row) => row.osmDensity)), 5),
      generatedMedian: round(median(rows.map((row) => row.generatedDensity)), 5),
      meanDifference: round(densityMean, 5),
      meanDifference95CI: bootstrapMeanInterval(densityDifferences, `${style}|density`),
      medianDifference: round(median(densityDifferences), 5),
      medianRatio: round(median(rows.map((row) => row.densityRatio)), 4),
      pairedPermutationP: densityTest.p,
      signTestP: signTestPValue(densityDifferences),
      significantAt05: densityTest.p < 0.05,
    },
    sourceComparison: {
      rowsWithSource: sourceRows.length,
      medianSourceBuildings: round(median(rows.map((row) => row.sourceBuildings)), 3),
      medianGeneratedToSourceCountRatio: round(median(rows.filter((row) => row.sourceBuildings > 0).map((row) => row.generatedBuildings / row.sourceBuildings)), 4),
      medianSourceDensity: round(median(rows.filter((row) => row.sourceDensity !== null).map((row) => row.sourceDensity)), 5),
      templateBaseline: {
        countDensity: {
          n: sourceRows.length,
          templateMean: round(mean(sourceRows.map((row) => row.sourceCountDensity)), 7),
          generatedMean: round(mean(sourceRows.map((row) => row.generatedCountDensity)), 7),
          generatedToTemplateMeanRatio: round(mean(sourceRows.map((row) => row.generatedCountDensity)) / Math.max(1e-12, mean(sourceRows.map((row) => row.sourceCountDensity))), 4),
          meanDifference: round(mean(sourceRows.map((row) => row.generatedCountDensity - row.sourceCountDensity)), 7),
          meanDifference95CI: bootstrapMeanInterval(sourceRows.map((row) => row.generatedCountDensity - row.sourceCountDensity), `${style}|template-count-density`),
          pairedPermutationP: permutationPValue(sourceRows.map((row) => row.generatedCountDensity - row.sourceCountDensity), `${style}|template-count-density`).p,
        },
        coverage: {
          n: sourceRows.length,
          templateMean: round(mean(sourceRows.map((row) => row.sourceCoverage)), 5),
          generatedMean: round(mean(sourceRows.map((row) => row.generatedCoverage)), 5),
          generatedToTemplateMeanRatio: round(mean(sourceRows.map((row) => row.generatedCoverage)) / Math.max(1e-12, mean(sourceRows.map((row) => row.sourceCoverage))), 4),
          meanDifference: round(mean(sourceRows.map((row) => row.generatedCoverage - row.sourceCoverage)), 5),
          meanDifference95CI: bootstrapMeanInterval(sourceRows.map((row) => row.generatedCoverage - row.sourceCoverage), `${style}|template-coverage`),
          pairedPermutationP: permutationPValue(sourceRows.map((row) => row.generatedCoverage - row.sourceCoverage), `${style}|template-coverage`).p,
        },
        definition: "For each generated block, compare the generated count and footprint area against the selected real source buildings after the actual rigid/uniform block transform, using the blank target block area as denominator. This isolates source-layout loss during boundary placement.",
      },
      directMatchedRows: directRows.length,
      feasibleSourceRows: feasibleCountRows.length,
      feasibleSource: {
        countMeanDifference: round(mean(feasibleCountDifferences), 3),
        countPairedPermutationP: feasibleCountRows.length ? permutationPValue(feasibleCountDifferences, `${style}|feasible-count`).p : null,
        coverageMeanDifference: round(mean(feasibleCoverageDifferences), 5),
        coveragePairedPermutationP: feasibleCoverageRows.length ? permutationPValue(feasibleCoverageDifferences, `${style}|feasible-density`).p : null,
        definition: "Source-only no-jitter capacity after the same allowed bounded fitting, road clearance and non-overlap rules; this is the valid source-only baseline for a blank target.",
      },
    },
    support: {
      supportedRows: supportedRows.length,
      unsupportedRows: rows.length - supportedRows.length,
      unsupportedIds: rows.filter((row) => !supportedRows.includes(row)).map((row) => ({ id: row.id, method: row.method })),
      supportedOnly: {
        countMeanDifference: round(mean(supportedCountDifferences), 3),
        countPairedPermutationP: permutationPValue(supportedCountDifferences, `${style}|supported-count`).p,
        countDensityMeanDifference: round(mean(supportedRows.map((row) => row.generatedCountDensity - row.osmCountDensity)), 7),
        countDensityPairedPermutationP: permutationPValue(supportedRows.map((row) => row.generatedCountDensity - row.osmCountDensity), `${style}|supported-count-density`).p,
        coverageMeanDifference: round(mean(supportedDensityDifferences), 5),
        coveragePairedPermutationP: permutationPValue(supportedDensityDifferences, `${style}|supported-density`).p,
      },
    },
    rows,
  };
}

await fs.mkdir(outputDir, { recursive: true });
const results = [];
for (const style of styles) results.push(await readStyle(style));
await fs.writeFile(path.join(outputDir, "generation-statistics.json"), `${JSON.stringify({ version: 1, iterations, generatedAt: new Date().toISOString(), styles: results }, null, 2)}\n`);
for (const result of results) {
  console.log(`${result.style}: n=${result.n} count-density ${result.countDensity.osmMean}->${result.countDensity.generatedMean}, Δ=${result.countDensity.meanDifference}, p=${result.countDensity.pairedPermutationP}; coverage ${result.coverage.osmMean}->${result.coverage.generatedMean}, Δ=${result.coverage.meanDifference}, p=${result.coverage.pairedPermutationP}`);
}

