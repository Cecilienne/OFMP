import fs from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { classifyBuilding, classifierVersion } from "../../../src/building/src/global-style-classifier.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../src/building");
const outputPath = path.join(root, "process/qa/global/global-residential-morphology-audit.json");
const styles = ["global-mixed-residential", "japan", "europe", "north-america"];
const gunzipJson = async (file) => JSON.parse(zlib.gunzipSync(await fs.readFile(file)).toString("utf8"));
const round = (value) => Number((Number.isFinite(value) ? value : 0).toFixed(4));
const catalog = JSON.parse(await fs.readFile(path.join(root, "process/catalog/growth-areas.json"), "utf8"));

function summarizeTemplate(template, style) {
  const buildings = template.buildings ?? [];
  let totalArea = 0; let typed = 0; let typedArea = 0; let residential = 0; let residentialArea = 0; let detached = 0; let attached = 0; let apartments = 0;
  for (const building of buildings) {
    const tags = building.tags ?? {};
    const c = classifyBuilding(tags, style);
    const area = Number(building.area_dm2 ?? 0) / 100;
    totalArea += area;
    if (c.typed) { typed += 1; typedArea += area; }
    if (c.residential) { residential += 1; residentialArea += area; }
    if (c.detached) detached += 1;
    if (c.mixedResidential) attached += 1;
    if (["apartments", "residential", "dormitory"].includes(String(tags.building ?? "").toLowerCase())) apartments += 1;
  }
  const blockArea = Number(template.area_dm2 ?? 0) / 100;
  return {
    id: template.id,
    areaId: template.area_id,
    city: template.city ?? null,
    buildings: buildings.length,
    blockAreaM2: round(blockArea),
    buildingCoverage: round(totalArea / Math.max(1, blockArea)),
    typedRatio: round(typed / Math.max(1, buildings.length)),
    typedFootprintRatio: round(typedArea / Math.max(1, totalArea)),
    residentialRatio: round(residential / Math.max(1, buildings.length)),
    residentialFootprintRatio: round(residentialArea / Math.max(1, totalArea)),
    detachedBuildings: detached,
    attachedOrMultifamilyBuildings: attached,
    apartmentLikeBuildings: apartments,
  };
}

const report = { generatedAt: new Date().toISOString(), classifierVersion, styles: {} };
for (const style of styles) {
  const file = path.join(root, "process/qa/build", style, "templates-v1.json.gz");
  const payload = await gunzipJson(file);
  const rows = (payload.templates ?? []).map((template) => summarizeTemplate(template, style));
  const totalBuildings = rows.reduce((sum, row) => sum + row.buildings, 0);
  const weighted = (key) => rows.reduce((sum, row) => sum + row[key] * row.buildings, 0) / Math.max(1, totalBuildings);
  const sourceOrigins = new Map();
  for (const template of payload.templates ?? []) {
    const origin = template.source_evidence?.sourceOrigin ?? template.area_id ?? "unknown";
    sourceOrigins.set(origin, (sourceOrigins.get(origin) ?? 0) + 1);
  }
  const sorted = [...sourceOrigins.entries()].sort((a, b) => b[1] - a[1]);
  // Deterministic manual-review sample: largest, smallest, and morphology
  // outliers from different source areas.
  const samples = [...rows].sort((a, b) => b.buildings - a.buildings).slice(0, 6)
    .concat([...rows].sort((a, b) => a.buildings - b.buildings).slice(0, 6))
    .concat([...rows].sort((a, b) => b.buildingCoverage - a.buildingCoverage).slice(0, 6))
    .concat([...rows].sort((a, b) => a.buildingCoverage - b.buildingCoverage).slice(0, 6));
  report.styles[style] = {
    packageTemplates: rows.length,
    packageBuildings: totalBuildings,
    weightedBuildingCoverage: round(weighted("buildingCoverage")),
    weightedTypedRatio: round(weighted("typedRatio")),
    weightedTypedFootprintRatio: round(weighted("typedFootprintRatio")),
    weightedResidentialRatio: round(weighted("residentialRatio")),
    weightedResidentialFootprintRatio: round(weighted("residentialFootprintRatio")),
    weightedAttachedOrMultifamilyRatio: round(rows.reduce((sum, row) => sum + row.attachedOrMultifamilyBuildings, 0) / Math.max(1, totalBuildings)),
    weightedDetachedRatio: round(rows.reduce((sum, row) => sum + row.detachedBuildings, 0) / Math.max(1, totalBuildings)),
    sourceOriginCount: sourceOrigins.size,
    topSourceOrigins: sorted.slice(0, 20).map(([source, count]) => ({ source, count })),
    manualReviewSamples: samples.filter((row, index, all) => all.findIndex((other) => other.id === row.id) === index).slice(0, 24),
  };
  if (style === "europe") {
    const profiles = catalog.filter((row) => row.styleFamily === "europe" && row.residentialProfile).map((row) => row.residentialProfile);
    const median = (key) => {
      const values = profiles.map((profile) => Number(profile[key])).filter(Number.isFinite).sort((a, b) => a - b);
      return values.length ? round(values[Math.floor(values.length / 2)]) : 0;
    };
    report.styles[style].sourceWindowProfile = {
      generatedWindows: profiles.length,
      medianCoverage: median("coverage"),
      medianResidentialAreaRatio: median("residentialRatio"),
      medianLowRiseCommercialAreaRatio: median("lowRiseCommercialAreaRatio"),
      maximumOfficeAreaRatio: profiles.reduce((max, profile) => Math.max(max, Number(profile.officeAreaRatio) || 0), 0),
      maximumIndustrialAreaRatio: profiles.reduce((max, profile) => Math.max(max, Number(profile.industrialAreaRatio) || 0), 0),
      maximumIndustrialContextRatio: profiles.reduce((max, profile) => Math.max(max, Number(profile.industrialContextRatio) || 0), 0),
      sourceWindowPolicy: "residential-or-low-rise-non-office-commercial; office <= 0.35 area; industrial <= 0.25 area",
    };
  }
}

await fs.mkdir(path.dirname(outputPath), { recursive: true });
await fs.writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ outputPath, styles: Object.fromEntries(Object.entries(report.styles).map(([style, value]) => [style, { packageTemplates: value.packageTemplates, packageBuildings: value.packageBuildings, weightedBuildingCoverage: value.weightedBuildingCoverage, weightedTypedFootprintRatio: value.weightedTypedFootprintRatio, weightedResidentialFootprintRatio: value.weightedResidentialFootprintRatio, weightedAttachedOrMultifamilyRatio: value.weightedAttachedOrMultifamilyRatio, weightedDetachedRatio: value.weightedDetachedRatio, sourceOriginCount: value.sourceOriginCount }])) }, null, 2));

