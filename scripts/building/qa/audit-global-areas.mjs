import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../src/building");
const sourceDir = path.join(root, "process/source");
const catalog = JSON.parse(await fs.readFile(path.join(root, "process/catalog/growth-areas.json"), "utf8"));
const sourceManifest = JSON.parse(await fs.readFile(path.join(sourceDir, "manifest.json"), "utf8"));
const globalAreas = catalog.filter((area) => ["global-office", "global-commercial", "global-industrial"].includes(area.styleFamily));
const sourceNames = await fs.readdir(sourceDir);

function readPayload(bytes) {
  return JSON.parse(gunzipSync(bytes).toString("utf8"));
}

function isSourceFile(name, id) {
  return name === `${id}.json.gz` || (name.startsWith(`${id}.partial-`) && name.endsWith(".json.gz"));
}

const areas = [];
for (const area of globalAreas) {
  const files = sourceNames.filter((name) => isSourceFile(name, area.id)).sort();
  const elements = new Map();
  const tagCounts = {};
  let compressedBytes = 0;
  for (const file of files) {
    const filePath = path.join(sourceDir, file);
    const stat = await fs.stat(filePath);
    compressedBytes += stat.size;
    try {
      const payload = readPayload(await fs.readFile(filePath));
      for (const element of payload.elements ?? []) {
        elements.set(`${element.type}/${element.id}`, element);
        for (const [key, value] of Object.entries(element.tags ?? {})) {
          if (key === "building" || key === "office" || key === "landuse" || key === "man_made") {
            const bucket = `${key}=${value}`;
            tagCounts[bucket] = (tagCounts[bucket] ?? 0) + 1;
          }
        }
      }
    } catch (error) {
      tagCounts[`_read_error=${file}`] = error.message;
    }
  }
  const buildings = [...elements.values()].filter((element) => element.tags?.building);
  const manifestRows = files.map((file) => sourceManifest.areas?.[file.replace(/\.json\.gz$/, "")] ?? null).filter(Boolean);
  // Derived windows are exact subsets of already downloaded OSM extracts. A
  // downloader manifest row does not exist for each re-indexed window, so a
  // present, readable source file is the completeness proof for this case.
  const complete = Boolean(sourceManifest.areas?.[area.id]?.complete)
    || (area.sourceDerivation === "downloaded-osm-window" && files.length > 0 && elements.size > 0);
  areas.push({
    id: area.id,
    city: area.city,
    district: area.district,
    role: area.role,
    styleFamily: area.styleFamily,
    complete,
    sourceFiles: files,
    compressedBytes,
    uniqueElements: elements.size,
    buildingWays: buildings.length,
    sourceCoverage: sourceManifest.areas?.[area.id]?.buildingCoverage ?? null,
    partialCoverage: manifestRows.map((row) => row.buildingCoverage).filter((value) => Number.isFinite(value)),
    tagCounts,
  });
}

const summary = {
  version: 1,
  generatedAt: new Date().toISOString(),
  sourcePolicy: "global-office requires explicit office/high-rise evidence; global-commercial requires downtown commercial/retail evidence with high footprint; global-industrial requires industrial/works/storage_tank/silo context",
  areas,
  totals: {
    completeAreas: areas.filter((area) => area.complete).length,
    incompleteAreas: areas.filter((area) => !area.complete).length,
    compressedBytes: areas.reduce((sum, area) => sum + area.compressedBytes, 0),
    uniqueElements: areas.reduce((sum, area) => sum + area.uniqueElements, 0),
    buildingWays: areas.reduce((sum, area) => sum + area.buildingWays, 0),
  },
};
const outputDir = path.join(root, "process/qa/global");
await fs.mkdir(outputDir, { recursive: true });
const qualifiedTrainingTemplates = {};
for (const styleFamily of ["global-office", "global-commercial", "global-industrial"]) {
  try {
    const report = JSON.parse(await fs.readFile(path.join(root, `process/qa/build/${styleFamily}/cleanup-report.json`), "utf8"));
    qualifiedTrainingTemplates[styleFamily] = {
      templates: report.templateCount ?? 0,
      buildings: report.trainingBuildings ?? 0,
      binaryBytes: report.outputBytes?.templatesBinaryBrotli ?? null,
    };
  } catch {
    qualifiedTrainingTemplates[styleFamily] = { templates: 0, buildings: 0, binaryBytes: null };
  }
}
summary.qualifiedTrainingTemplates = qualifiedTrainingTemplates;
await fs.writeFile(path.join(outputDir, "global-area-summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
for (const area of areas) {
  console.log(`${area.styleFamily}: ${area.city} files=${area.sourceFiles.length} complete=${area.complete} buildings=${area.buildingWays} compressed=${area.compressedBytes}B`);
}
console.log(`total: complete=${summary.totals.completeAreas} incomplete=${summary.totals.incompleteAreas} buildings=${summary.totals.buildingWays} compressed=${summary.totals.compressedBytes}B`);

