import fs from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { classifyBuilding, classifierVersion } from "../../../src/building/src/global-style-classifier.mjs";

const gunzip = (value) => zlib.gunzipSync(value);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../src/building");
const styleArg = process.argv.find((arg) => arg.startsWith("--style="));
const style = styleArg?.slice("--style=".length) || "both";
const buildRootArg = process.argv.find((arg) => arg.startsWith("--build-root="));
const buildRoot = buildRootArg ? path.resolve(root, buildRootArg.slice("--build-root=".length)) : path.join(root, "process/qa/build");
const outputArg = process.argv.find((arg) => arg.startsWith("--output="));
const outputPath = outputArg ? path.resolve(root, outputArg.slice("--output=".length)) : path.join(root, "process/qa/global/global-template-purity.json");

const catalogRows = new Map();
for (const catalogFile of ["areas.json", "growth-areas.json"]) {
  try {
    const rows = JSON.parse(await fs.readFile(path.join(root, "process/catalog", catalogFile), "utf8"));
    for (const row of rows) catalogRows.set(row.id, row);
  } catch {}
}
const sourceCache = new Map();
async function sourceSummary(areaId, styleFamily) {
  if (sourceCache.has(areaId)) return sourceCache.get(areaId);
  const file = path.join(root, "process/source", `${areaId}.json.gz`);
  let payload;
  try { payload = JSON.parse(gunzip(await fs.readFile(file)).toString("utf8")); } catch {
    const summary = null; sourceCache.set(areaId, summary); return summary;
  }
  const elements = payload.elements ?? [];
  let typed = 0; let residential = 0; let typedFootprint = 0; let residentialFootprint = 0; let allFootprint = 0; let contextCount = 0; let contextArea = 0;
  const ringArea = (geometry) => {
    if (!Array.isArray(geometry) || geometry.length < 4) return 0;
    const lat = Number(geometry[0].lat) * Math.PI / 180; const mx = 111320 * Math.cos(lat);
    let sum = 0;
    for (let i = 0; i < geometry.length; i += 1) {
      const a = geometry[i]; const b = geometry[(i + 1) % geometry.length];
      sum += (a.lon * mx) * (b.lat * 111320) - (b.lon * mx) * (a.lat * 111320);
    }
    return Math.abs(sum) / 2;
  };
  for (const element of elements) {
    const tags = element.tags ?? {};
    const classification = classifyBuilding(tags, styleFamily);
    if (classification.context) contextCount += 1;
    if (tags.building && element.geometry?.length >= 4) {
      const footprint = ringArea(element.geometry); allFootprint += footprint;
      if (classification.typed) { typed += 1; typedFootprint += footprint; }
      if (classification.residential) { residential += 1; residentialFootprint += footprint; }
    } else if (classification.context && element.geometry?.length >= 4) contextArea += ringArea(element.geometry);
  }
  const summary = { sourceFile: `${areaId}.json.gz`, sourceTypedBuildingCount: typed, sourceResidentialBuildingCount: residential, sourceTypedFootprintRatio: typedFootprint / Math.max(1, allFootprint), sourceResidentialFootprintRatio: residentialFootprint / Math.max(1, allFootprint), sourceContextCount: contextCount, sourceContextArea: contextArea };
  sourceCache.set(areaId, summary); return summary;
}

function templateAudit(template, row, source) {
  const buildings = template.buildings ?? [];
  let typedCount = 0; let residentialCount = 0; let typedArea = 0; let residentialArea = 0; let allArea = 0;
  for (const building of buildings) {
    const tags = building.tags ?? {};
    const classification = classifyBuilding(tags, row.styleFamily);
    const area = Number(building.area_dm2 ?? 0) / 100;
    allArea += area;
    if (classification.typed) { typedCount += 1; typedArea += area; }
    if (classification.residential) { residentialCount += 1; residentialArea += area; }
  }
  const typedRatio = typedCount / Math.max(1, buildings.length);
  const residentialRatio = residentialCount / Math.max(1, buildings.length);
  const typedFootprintRatio = typedArea / Math.max(1, allArea);
  const residentialFootprintRatio = residentialArea / Math.max(1, allArea);
  const metrics = template.style_metrics ?? null;
  const effectiveTypedRatio = Number(metrics?.typedBuildingRatio ?? typedRatio);
  const effectiveTypedCoverage = Number(metrics?.typedCoverage ?? typedArea / Math.max(1, Number(template.area_dm2 ?? 0) / 100));
  const effectiveResidentialCoverage = Number(metrics?.residentialCoverage ?? residentialArea / Math.max(1, Number(template.area_dm2 ?? 0) / 100));
  const evidence = template.source_evidence ?? (row.typedFootprintRatio !== undefined ? {
    typedBuildingCount: row.typedBuildingCount,
    typedBuildingRatio: row.typedBuildingRatio,
    typedFootprintRatio: row.typedFootprintRatio,
    residentialBuildingRatio: row.residentialBuildingRatio,
    residentialFootprintRatio: row.residentialFootprintRatio,
    styleContextCount: row.styleContextCount,
    styleContextAreaRatio: row.styleContextAreaRatio,
    evidenceVersion: row.sourceEvidenceVersion,
  } : source);
  const contextRatio = Number(evidence?.styleContextAreaRatio ?? evidence?.contextAreaRatio ?? 0);
  const sourceContextCount = Number(evidence?.styleContextCount ?? evidence?.contextCount ?? evidence?.sourceContextCount ?? 0);
  const sourceTypedRatio = Number(evidence?.typedFootprintRatio ?? 0);
  const sourceResidentialRatio = Number(evidence?.residentialFootprintRatio ?? 0);
  const sourceContext = sourceContextCount >= 2
    && (contextRatio >= 0.12 || Number(evidence?.sourceContextArea ?? 0) > 0)
    && sourceResidentialRatio < (row.styleFamily === "global-office" ? 0.30 : row.styleFamily === "global-commercial" ? 0.45 : 0.45);
  const sourceStrong = sourceContext || (sourceTypedRatio >= (row.styleFamily === "global-office" ? 0.20 : row.styleFamily === "global-commercial" ? 0.22 : 0.25) && sourceResidentialRatio < (row.styleFamily === "global-office" ? 0.30 : row.styleFamily === "global-commercial" ? 0.45 : 0.45));
  const minimumTypedRatio = row.styleFamily === "global-office" ? 0.25 : row.styleFamily === "global-commercial" ? 0.22 : 0.30;
  const minimumTypedCoverage = row.styleFamily === "global-office" ? 0.05 : row.styleFamily === "global-commercial" ? 0.08 : 0.025;
  const clean = effectiveTypedRatio >= minimumTypedRatio
    && effectiveTypedCoverage >= minimumTypedCoverage
    && effectiveResidentialCoverage <= (row.styleFamily === "global-commercial" ? 0.35 : 0.30);
  const reasons = [];
  if (effectiveResidentialCoverage > (row.styleFamily === "global-commercial" ? 0.35 : 0.30)) reasons.push("residential-coverage-too-high");
  if (effectiveTypedRatio < minimumTypedRatio) reasons.push("typed-building-ratio-too-low");
  if (effectiveTypedCoverage < minimumTypedCoverage) reasons.push("typed-coverage-too-low");
  return {
    id: template.id, area_id: template.area_id, city: template.city, morphology_group: template.morphology_group,
    sourceOrigin: row.sourceOrigin ?? null, buildings: buildings.length, typedCount, residentialCount,
    typedRatio: Number(typedRatio.toFixed(4)), residentialRatio: Number(residentialRatio.toFixed(4)),
    typedFootprintRatio: Number(typedFootprintRatio.toFixed(4)), residentialFootprintRatio: Number(residentialFootprintRatio.toFixed(4)),
    effectiveTypedRatio: Number(effectiveTypedRatio.toFixed(4)), effectiveTypedCoverage: Number(effectiveTypedCoverage.toFixed(4)), effectiveResidentialCoverage: Number(effectiveResidentialCoverage.toFixed(4)),
    sourceEvidence: evidence ?? null, clean, reasons,
  };
}

async function auditOne(styleFamily) {
  const file = path.join(buildRoot, styleFamily, "templates-v1.json.gz");
  const payload = JSON.parse(gunzip(await fs.readFile(file)).toString("utf8"));
  const rows = [];
  for (const template of payload.templates ?? []) {
    const areaId = template.area_id;
    const row = catalogRows.get(areaId) ?? { id: areaId, styleFamily, city: template.city };
    const source = row.typedFootprintRatio === undefined ? await sourceSummary(areaId, styleFamily) : null;
    rows.push(templateAudit(template, row, source));
  }
  const count = rows.length;
  const clean = rows.filter((row) => row.clean);
  const suspect = rows.filter((row) => !row.clean);
  const weighted = (key, subset = rows) => {
    const total = subset.reduce((sum, row) => sum + row.buildings, 0);
    return subset.reduce((sum, row) => sum + row[key] * row.buildings, 0) / Math.max(1, total);
  };
  const byCity = {};
  for (const row of suspect) byCity[row.city ?? "unknown"] = (byCity[row.city ?? "unknown"] ?? 0) + 1;
  return { styleFamily, classifierVersion, thresholds: payload.stylePurity ?? { typedBuildingRatio: styleFamily === "global-office" ? 0.25 : styleFamily === "global-commercial" ? 0.22 : 0.30, typedCoverage: styleFamily === "global-office" ? 0.05 : styleFamily === "global-commercial" ? 0.08 : 0.025, residentialCoverageMax: styleFamily === "global-commercial" ? 0.35 : 0.30 }, packageTemplates: count, cleanTemplates: clean.length, suspectTemplates: suspect.length, cleanFraction: clean.length / Math.max(1, count), weightedTypedFootprintRatio: weighted("typedFootprintRatio"), weightedResidentialFootprintRatio: weighted("residentialFootprintRatio"), weightedTypedRatio: weighted("typedRatio"), weightedResidentialRatio: weighted("residentialRatio"), weightedEffectiveTypedRatio: weighted("effectiveTypedRatio"), weightedEffectiveTypedCoverage: weighted("effectiveTypedCoverage"), weightedEffectiveResidentialCoverage: weighted("effectiveResidentialCoverage"), suspectCities: Object.fromEntries(Object.entries(byCity).sort((a, b) => b[1] - a[1])), suspectExamples: suspect.slice(0, 40), rows };
}

const styles = style === "both" ? ["global-office", "global-commercial", "global-industrial"] : [style];
const report = { generatedAt: new Date().toISOString(), classifierVersion, buildRoot, styles: {} };
for (const styleFamily of styles) report.styles[styleFamily] = await auditOne(styleFamily);
await fs.mkdir(path.dirname(outputPath), { recursive: true });
await fs.writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ outputPath, styles: Object.fromEntries(Object.entries(report.styles).map(([key, value]) => [key, { packageTemplates: value.packageTemplates, cleanTemplates: value.cleanTemplates, suspectTemplates: value.suspectTemplates, cleanFraction: Number(value.cleanFraction.toFixed(4)), weightedEffectiveTypedRatio: Number(value.weightedEffectiveTypedRatio.toFixed(4)), weightedEffectiveTypedCoverage: Number(value.weightedEffectiveTypedCoverage.toFixed(4)), weightedEffectiveResidentialCoverage: Number(value.weightedEffectiveResidentialCoverage.toFixed(4)), weightedTypedFootprintRatio: Number(value.weightedTypedFootprintRatio.toFixed(4)), weightedResidentialFootprintRatio: Number(value.weightedResidentialFootprintRatio.toFixed(4)) }])) }, null, 2));


