import fs from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { decodeBlockPack, encodeBlockPack } from "../../../src/building/src/binary-pack.mjs";
import {
  EUROPE_HOUSE_DOMINANCE_RATIO,
  EUROPE_HOUSE_DOMINANT_MINIMUM_MEDIAN_FOOTPRINT_M2,
  EUROPE_MAXIMUM_INDUSTRIAL_FOOTPRINT_SHARE,
  EUROPE_MINIMUM_MEDIAN_FOOTPRINT_M2,
  EUROPE_INDUSTRIAL_SOURCE_MINIMUM_URBAN_FOOTPRINT_SHARE,
  europeanBlockSizeProfile,
  isEuropeanBlockSizeEligible,
} from "../../../src/building/src/europe-style-filter.mjs";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(scriptDir, "../../../src/building");
const workspace = path.resolve(root, "../..");
const argument = (name, fallback) => process.argv.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const input = path.resolve(argument("input", path.join(workspace, "../OFMP-archive-2026-11-06/deprecated/experiments/building_generater-workbench/process/qa/build/europe/templates-v1.json.gz")));
const output = path.resolve(argument("output", path.join(root, "data/europe/templates-v1.ogb.br")));
const auditDir = path.resolve(argument("audit-dir", path.join(workspace, "../OFMP-archive-2026-11-06/deprecated/experiments/building_generater-workbench/realness-20261025/europe-large-block-filter")));
const minimumMedianBuildingArea = Number(argument("minimum-median-building-area", String(EUROPE_MINIMUM_MEDIAN_FOOTPRINT_M2)));
if (minimumMedianBuildingArea !== EUROPE_MINIMUM_MEDIAN_FOOTPRINT_M2) throw new Error("The Europe pack filter threshold is shared with the source builder and cannot be overridden per run");

const payload = JSON.parse(zlib.gunzipSync(await fs.readFile(input)).toString("utf8"));
if (payload.styleFamily !== "europe") throw new Error(`Expected Europe templates, received ${payload.styleFamily}`);
const areasById = new Map((payload.trainingAreas ?? []).map((area) => [area.id, area]));
const eligible = (template) => isEuropeanBlockSizeEligible(template.buildings ?? [], { ...areasById.get(template.area_id), ...template });
const templates = payload.templates.filter(eligible);
const removed = payload.templates.filter((template) => !templates.includes(template));
const retainedCities = new Set(templates.map((template) => template.city).filter(Boolean));
const frontageSegments = (payload.frontageSegments ?? []).filter(eligible);
const pack = {
  styleFamily: "europe",
  attribution: payload.attribution,
  license: payload.license,
  licenseUrl: payload.licenseUrl,
  templates,
  frontageSegments,
};
const encoded = encodeBlockPack(pack);
const decoded = decodeBlockPack(encoded.compressed);
if (decoded.templates.length !== templates.length || decoded.frontageSegments.length !== frontageSegments.length) {
  throw new Error("Binary pack round-trip changed template or frontage counts");
}
for (let index = 0; index < templates.length; index += 1) {
  const source = templates[index];
  const packed = decoded.templates[index];
  const [anchorX, anchorY] = source.ring_dm[0];
  const relative = (ring) => ring.map(([x, y]) => [x - anchorX, y - anchorY]);
  assert.deepEqual(packed.ring_dm, relative(source.ring_dm), `Template ${source.id} boundary changed during packing`);
  assert.equal(packed.buildings.length, source.buildings.length, `Template ${source.id} lost source buildings`);
  for (let buildingIndex = 0; buildingIndex < source.buildings.length; buildingIndex += 1) {
    assert.deepEqual(packed.buildings[buildingIndex].ring_dm, relative(source.buildings[buildingIndex].ring_dm), `Template ${source.id} building ${buildingIndex} changed during packing`);
  }
}
const audit = {
  generatedAt: new Date().toISOString(),
  input,
  output,
  rule: `retain whole source blocks with median footprint >=${minimumMedianBuildingArea} m²; when explicitly tagged house-like buildings reach ${EUROPE_HOUSE_DOMINANCE_RATIO * 100}% of count, require median >=${EUROPE_HOUSE_DOMINANT_MINIMUM_MEDIAN_FOOTPRINT_M2} m²; explicit industrial footprint share must be <=${EUROPE_MAXIMUM_INDUSTRIAL_FOOTPRINT_SHARE * 100}%; blocks from industrial source windows need >=${EUROPE_INDUSTRIAL_SOURCE_MINIMUM_URBAN_FOOTPRINT_SHARE * 100}% explicitly urban/residential/retail/office footprint evidence; office buildings are allowed; no buildings are removed from retained blocks`,
  before: {
    templates: payload.templates.length,
    buildings: payload.templates.reduce((sum, template) => sum + template.buildings.length, 0),
    frontageSegments: payload.frontageSegments?.length ?? 0,
  },
  after: {
    templates: templates.length,
    buildings: templates.reduce((sum, template) => sum + template.buildings.length, 0),
    frontageSegments: frontageSegments.length,
    cities: retainedCities.size,
    binaryBytes: encoded.compressed.length,
  },
  retainedMorphology: {
    medianBuildingFootprintM2: europeanBlockSizeProfile(templates.flatMap((template) => template.buildings)).medianFootprintM2,
    templateMedianFootprintRangeM2: templates.length ? {
      min: Math.min(...templates.map((template) => europeanBlockSizeProfile(template.buildings).medianFootprintM2)),
      max: Math.max(...templates.map((template) => europeanBlockSizeProfile(template.buildings).medianFootprintM2)),
    } : null,
  },
  retainedSamples: [...templates]
    .sort((a, b) => europeanBlockSizeProfile(b.buildings).medianFootprintM2 - europeanBlockSizeProfile(a.buildings).medianFootprintM2)
    .filter((template, index, all) => index === 0 || index === all.length - 1 || index % Math.max(1, Math.floor(all.length / 20)) === 0)
    .slice(0, 24)
    .map((template) => ({ id: template.id, city: template.city, buildings: template.buildings.length, blockAreaM2: Number((template.area_dm2 / 100).toFixed(1)), ...Object.fromEntries(Object.entries(europeanBlockSizeProfile(template.buildings)).map(([key, value]) => [key, Number(value.toFixed(3))])), buildingTypes: [...new Set(template.buildings.map((building) => building.tags?.building ?? "yes"))] })),
  rejectedSamples: [...removed]
    .sort((a, b) => europeanBlockSizeProfile(a.buildings).medianFootprintM2 - europeanBlockSizeProfile(b.buildings).medianFootprintM2)
    .filter((template, index, all) => index === 0 || index === all.length - 1 || index % Math.max(1, Math.floor(all.length / 20)) === 0)
    .slice(0, 24)
    .map((template) => ({ id: template.id, city: template.city, buildings: template.buildings.length, blockAreaM2: Number((template.area_dm2 / 100).toFixed(1)), ...Object.fromEntries(Object.entries(europeanBlockSizeProfile(template.buildings)).map(([key, value]) => [key, Number(value.toFixed(3))])), buildingTypes: [...new Set(template.buildings.map((building) => building.tags?.building ?? "yes"))] })),
};

await fs.mkdir(path.dirname(output), { recursive: true });
await fs.writeFile(output, encoded.compressed);
await fs.mkdir(auditDir, { recursive: true });
await fs.writeFile(path.join(auditDir, "europe-large-block-filter.json"), `${JSON.stringify(audit, null, 2)}\n`);

if (argument("update-manifest", "true") === "true" && output === path.join(root, "data/europe/templates-v1.ogb.br")) {
  const manifestPath = path.join(root, "manifest.json");
  const manifest = JSON.parse(await fs.readFile(manifestPath, "utf8"));
  manifest.styles.europe.templateCount = templates.length;
  manifest.styles.europe.templateBuildings = templates.reduce((sum, template) => sum + template.buildings.length, 0);
  manifest.styles.europe.binaryBytes = encoded.compressed.length;
  manifest.styles.europe.minimumMedianBuildingFootprintM2 = minimumMedianBuildingArea;
  manifest.styles.europe.houseDominanceRatio = EUROPE_HOUSE_DOMINANCE_RATIO;
  manifest.styles.europe.houseDominantMinimumMedianBuildingFootprintM2 = EUROPE_HOUSE_DOMINANT_MINIMUM_MEDIAN_FOOTPRINT_M2;
  manifest.styles.europe.maximumIndustrialFootprintShare = EUROPE_MAXIMUM_INDUSTRIAL_FOOTPRINT_SHARE;
  manifest.styles.europe.industrialSourceMinimumUrbanFootprintShare = EUROPE_INDUSTRIAL_SOURCE_MINIMUM_URBAN_FOOTPRINT_SHARE;
  delete manifest.styles.europe.maximumOfficeFootprintShare;
  manifest.styles.europe.boundaryRoadPolicy = "all";
  manifest.styles.europe.sourceStatus = `${templates.length} complete source blocks retained from the existing Europe-focused OSM collection; each has median building footprint >=${minimumMedianBuildingArea} m², blocks with >=${EUROPE_HOUSE_DOMINANCE_RATIO * 100}% explicitly house-like buildings require >=${EUROPE_HOUSE_DOMINANT_MINIMUM_MEDIAN_FOOTPRINT_M2} m², industrial footprint share <=${EUROPE_MAXIMUM_INDUSTRIAL_FOOTPRINT_SHARE * 100}%; industrial-source windows additionally need >=${EUROPE_INDUSTRIAL_SOURCE_MINIMUM_URBAN_FOOTPRINT_SHARE * 100}% explicit urban/residential/retail/office footprint evidence; office buildings are allowed, and every building in each retained source block is preserved.`;
  manifest.styles["global-commercial"].boundaryRoadPolicy = "all";
  await fs.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
}

console.log(JSON.stringify(audit, null, 2));
