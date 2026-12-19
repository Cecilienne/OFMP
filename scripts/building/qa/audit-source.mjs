import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../src/building");
const sourceDir = path.join(root, "process/source");
const catalogDir = path.join(root, "process/catalog");
const baseAreas = JSON.parse(await fs.readFile(path.join(catalogDir, "areas.json"), "utf8"));
const growthAreas = JSON.parse(await fs.readFile(path.join(catalogDir, "growth-areas.json"), "utf8"));
let partialAreas = [];
try { partialAreas = JSON.parse(await fs.readFile(path.join(sourceDir, "partial-area-index.json"), "utf8")); }
catch (error) { if (error.code !== "ENOENT") throw error; }
const areas = [...baseAreas, ...growthAreas, ...partialAreas];
const manifest = {
  attribution: "© OpenStreetMap contributors",
  license: "ODbL-1.0",
  licenseUrl: "https://www.openstreetmap.org/copyright",
  generatedAt: new Date().toISOString(),
  areas: {},
};

function expectedParts(area) {
  const rows = Math.ceil((area.bbox[2] - area.bbox[0]) / 0.004 - 1e-8);
  const columns = Math.ceil((area.bbox[3] - area.bbox[1]) / 0.005 - 1e-8);
  return rows * columns;
}

function footprintAreaM2(geometry) {
  if (!geometry || geometry.length < 4) return 0;
  const centerLat = geometry.reduce((sum, point) => sum + point.lat, 0) / geometry.length * Math.PI / 180;
  const metersPerLon = 111_320 * Math.cos(centerLat);
  const metersPerLat = 111_320;
  const origin = geometry[0];
  let twiceArea = 0;
  for (let index = 0; index < geometry.length; index += 1) {
    const next = geometry[(index + 1) % geometry.length];
    const x = (geometry[index].lon - origin.lon) * metersPerLon;
    const y = (geometry[index].lat - origin.lat) * metersPerLat;
    const nextX = (next.lon - origin.lon) * metersPerLon;
    const nextY = (next.lat - origin.lat) * metersPerLat;
    twiceArea += x * nextY - nextX * y;
  }
  return Math.abs(twiceArea) / 2;
}

function buildingCoverage(elements, bbox) {
  const centerLat = (bbox[0] + bbox[2]) / 2 * Math.PI / 180;
  const boxArea = Math.abs((bbox[3] - bbox[1]) * 111_320 * Math.cos(centerLat) * (bbox[2] - bbox[0]) * 111_320);
  if (!boxArea) return 0;
  const footprintArea = elements.reduce((sum, element) => {
    if (!element.tags?.building || !element.geometry) return sum;
    const area = footprintAreaM2(element.geometry);
    return area >= 2 && area <= 5_000 ? sum + area : sum;
  }, 0);
  return footprintArea / boxArea;
}

async function readGzip(filename) {
  return JSON.parse(gunzipSync(await fs.readFile(path.join(sourceDir, filename))).toString("utf8"));
}

for (const area of areas) {
  const entries = await fs.readdir(sourceDir);
  const partNames = entries.filter((name) => name.startsWith(`${area.id}.part-`) && name.endsWith(".json.gz")).sort();
  const directName = `${area.id}.json.gz`;
  const expected = expectedParts(area);
  const files = partNames.length ? partNames : entries.includes(directName) ? [directName] : [];
  const elements = new Map();
  const timestamps = new Set();
  const invalidFiles = [];
  let inputElements = 0;

  for (const filename of files) {
    try {
      const extract = await readGzip(filename);
      timestamps.add(extract.osm3s?.timestamp_osm_base ?? "unknown");
      inputElements += extract.elements?.length ?? 0;
      for (const element of extract.elements ?? []) elements.set(`${element.type}/${element.id}`, element);
    } catch (error) {
      invalidFiles.push({ file: filename, error: error.message });
    }
  }

  const buildingTypes = {};
  let buildingWays = 0;
  let closedBuildingWays = 0;
  let openBuildingWays = 0;
  let missingBuildingGeometry = 0;
  let boundaries = 0;
  const supplementalContextFeatures = { barrier: {}, landuse: {}, amenity: {}, office: {}, man_made: {} };
  for (const element of elements.values()) {
    const tags = element.tags ?? {};
    if (tags.building) {
      if (element.type === "way") {
        buildingWays += 1;
        if (!element.geometry?.length || !element.nodes?.length) missingBuildingGeometry += 1;
        else if (element.nodes[0] === element.nodes.at(-1)) closedBuildingWays += 1;
        else openBuildingWays += 1;
      }
      buildingTypes[tags.building] = (buildingTypes[tags.building] ?? 0) + 1;
    }
    if (tags.highway || tags.railway || tags.waterway || tags.natural === "water" || tags.landuse === "reservoir" || tags.landuse === "basin") boundaries += 1;
    for (const key of Object.keys(supplementalContextFeatures)) {
      const value = key === "amenity" ? (tags.amenity === "parking" ? "parking" : null) : tags[key];
      if (value) supplementalContextFeatures[key][value] = (supplementalContextFeatures[key][value] ?? 0) + 1;
    }
  }
  const sourceBuildingCoverage = buildingCoverage([...elements.values()], area.bbox);

  const downloadedParts = partNames.map((name) => Number(name.match(/\.part-(\d+)\.json\.gz$/)?.[1])).filter(Number.isFinite);
  const complete = area.coverageMode !== "partial-tile" && (partNames.length ? partNames.length === expected : entries.includes(directName)) && invalidFiles.length === 0 && elements.size > 0;
  manifest.areas[area.id] = {
    styleFamily: area.styleFamily ?? "japan",
    morphologyGroup: area.morphologyGroup ?? null,
    city: area.city,
    district: area.district,
    role: area.role,
    enabled: area.enabled !== false,
    downloadStatus: area.downloadStatus ?? (area.coverageMode === "partial-tile" ? "partial" : complete ? "complete" : "missing"),
    bbox: area.bbox,
    bboxSizeMetersApprox: [Math.round((area.bbox[2] - area.bbox[0]) * 111_320), Math.round((area.bbox[3] - area.bbox[1]) * 111_320 * Math.cos(((area.bbox[0] + area.bbox[2]) / 2) * Math.PI / 180))],
    complete,
    coverageMode: area.coverageMode ?? (partNames.length ? "tiled" : files.length ? "direct" : "none"),
    sourceParentId: area.sourceParentId ?? null,
    sourceTileLabel: area.sourceTileLabel ?? null,
    partCoverage: { downloaded: downloadedParts.sort((a, b) => a - b), expected: partNames.length ? expected : null },
    files,
    inputElements,
    uniqueElements: elements.size,
    duplicateElementsAcrossParts: inputElements - elements.size,
    boundaryWays: boundaries,
    supplementalContextFeatures,
    buildingWays,
    buildingCoverage: Number(sourceBuildingCoverage.toFixed(6)),
    closedBuildingWays,
    openBuildingWays,
    missingBuildingGeometry,
    buildingTypes,
    osmTimestamps: [...timestamps].sort(),
    invalidFiles,
  };
}

await fs.writeFile(path.join(sourceDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(JSON.stringify({ areas: Object.fromEntries(Object.entries(manifest.areas).map(([id, item]) => [id, { styleFamily: item.styleFamily, role: item.role, enabled: item.enabled, complete: item.complete, coverageMode: item.coverageMode, parts: item.partCoverage.expected === null ? "direct extract" : `${item.partCoverage.downloaded.length}/${item.partCoverage.expected}`, uniqueElements: item.uniqueElements, buildingWays: item.buildingWays, buildingCoverage: item.buildingCoverage, buildingTypes: item.buildingTypes, supplementalContextFeatures: item.supplementalContextFeatures, invalidFiles: item.invalidFiles.length }])), manifest: path.join(sourceDir, "manifest.json") }, null, 2));

