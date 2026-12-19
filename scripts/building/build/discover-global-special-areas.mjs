import fs from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { classifyBuilding, classifierVersion, isHighRiseBuilding, isStyleContext } from "../../../src/building/src/global-style-classifier.mjs";

// Re-index already downloaded OSM extracts into office, traditional downtown
// commercial, and industrial windows.
// This is deliberately a source re-indexer: it never invents a footprint and
// never changes a coordinate.  It makes small, independently usable windows
// so every qualifying part of a large downloaded extract can become a template
// source without downloading the same bytes again.

const gunzip = promisify(zlib.gunzip);
const gzip = promisify(zlib.gzip);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../src/building");
const sourceDir = path.join(root, "process", "source");
const catalogPath = path.join(root, "process", "catalog", "growth-areas.json");
// Keep the previous generated snapshots intact while rebuilding the split
// libraries. This makes the re-indexer recoverable if an interrupted run
// occurs; only the v6 files are replaced on a later run.
const officeOverflowOnly = process.argv.includes("--office-overflow");
const generatedPrefix = officeOverflowOnly ? "derived-global-v7-" : "derived-global-v6-";
const generatedFilePrefix = "derived-global-";
// Keep source windows large enough to represent a real block cluster.  Two
// interleaved grids expose faces that would otherwise sit on a coarse-window
// seam; both grids use the same quality gates and source geometry.
const latStep = 0.004;
const lonStep = 0.005;
// Sample several interleaved windows from each downloaded extract.  Every
// window still passes the same density, purity, and closed-face gates; the
// offsets only prevent a road/building face from being lost on an arbitrary
// 0.004 x 0.005 degree seam.  This gives the large source extracts the
// diversity needed by the template library without loosening quality rules.
const gridOffsets = [
  [0, 0], [0.001, 0.0025], [0.002, 0], [0.003, 0.0025],
  [0.0005, 0.00125], [0.0015, 0.00375], [0.0025, 0.00125], [0.0035, 0.00375],
];
const tileMargin = 0.0012;
// Keep a large deterministic candidate ceiling so the global libraries can
// grow into the requested four digit range.  This only increases the number
// of screened source windows; the final face-level purity gate remains the
// same and is applied again by generator.mjs.
const maxCandidates = 3600;
const maxPerOrigin = officeOverflowOnly ? 160 : 96;
const regenerateStyles = officeOverflowOnly ? ["global-office"] : ["global-office", "global-commercial"];
const officeOverflowOrigins = new Set([
  "growth-global-office-tokyo-wide.json.gz",
  "growth-global-office-london-central-wide.json.gz",
  "growth-global-office-manhattan-wide.json.gz",
  "growth-global-commercial-chicago-loop.json.gz",
]);

function elementBox(element) {
  const geometry = element.geometry;
  if (!Array.isArray(geometry) || geometry.length < 2) return null;
  let south = Infinity; let west = Infinity; let north = -Infinity; let east = -Infinity;
  for (const point of geometry) {
    if (!Number.isFinite(point.lat) || !Number.isFinite(point.lon)) return null;
    south = Math.min(south, point.lat); north = Math.max(north, point.lat);
    west = Math.min(west, point.lon); east = Math.max(east, point.lon);
  }
  return [south, west, north, east];
}

function intersects(a, b) {
  return a[2] >= b[0] && a[0] <= b[2] && a[3] >= b[1] && a[1] <= b[3];
}

function areaOfRing(geometry) {
  if (!Array.isArray(geometry) || geometry.length < 4) return 0;
  const lat = geometry[0].lat * Math.PI / 180;
  const mx = 111320 * Math.cos(lat);
  let area = 0;
  for (let i = 0; i < geometry.length; i += 1) {
    const a = geometry[i]; const b = geometry[(i + 1) % geometry.length];
    const ax = a.lon * mx; const ay = a.lat * 111320;
    const bx = b.lon * mx; const by = b.lat * 111320;
    area += ax * by - bx * ay;
  }
  return Math.abs(area) / 2;
}

function originInfo(file) {
  const id = file.replace(/\.json\.gz$/i, "");
  const city = id
    .replace(/^growth-/, "")
    .replace(/^(cn|eu|na|jp|china|europe|northamerica|japan)-/, "")
    .replace(/-large$/, "")
    .replace(/-\d+$/, "");
  return { id, city: city.replaceAll("-", " "), id };
}

function keepContext(element, box, style) {
  const tags = element.tags ?? {};
  const isBuilding = Boolean(tags.building);
  if (isBuilding) return intersects(box, element._box);
  const isRoad = Boolean(tags.highway || tags.railway || tags.waterway)
    || tags.natural === "water" || tags.landuse === "reservoir" || tags.landuse === "basin";
  const isSpecial = style === "global-office"
    ? (tags.office || tags.commercial === "office" || (tags.landuse === "commercial" && isHighRiseBuilding(tags)))
    : style === "global-commercial"
      ? (tags.landuse === "commercial" || tags.landuse === "retail" || tags.shop || tags.amenity === "marketplace")
      : style === "global-industrial"
      ? (tags.landuse === "industrial" || tags.man_made === "works" || tags.man_made === "storage_tank" || tags.man_made === "silo")
      : (tags.landuse === "residential" || tags.landuse === "apartments");
  return (isRoad || isSpecial) && intersects(box, element._box);
}

function candidateKey(style, lat, lon) {
  return `${style}:${lat.toFixed(5)}:${lon.toFixed(5)}`;
}

function boxArea(box, styleLat) {
  if (!box) return 0;
  const height = Math.max(0, box[2] - box[0]) * 111320;
  const width = Math.max(0, box[3] - box[1]) * 111320 * Math.cos(styleLat * Math.PI / 180);
  return height * width;
}

function intersectingBoxArea(a, b, styleLat) {
  const box = [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
  return box[2] > box[0] && box[3] > box[1] ? boxArea(box, styleLat) : 0;
}

function tileEvidence(elements, tile, style) {
  const tileLat = (tile[0] + tile[2]) / 2;
  const tileArea = boxArea(tile, tileLat);
  const buildings = elements.filter((element) => element.tags?.building && element.geometry?.length >= 4 && intersects(tile, element._box));
  let typedCount = 0; let residentialCount = 0; let typedFootprint = 0; let residentialFootprint = 0;
  let officeFootprint = 0; let highRiseFootprint = 0; let commercialFootprint = 0;
  const contextElements = elements.filter((element) => isStyleContext(element.tags, style) && !element.tags?.building && intersects(tile, element._box));
  const contextBoxes = contextElements.map((element) => element._box);
  for (const building of buildings) {
    const classification = classifyBuilding(building.tags, style);
    const footprint = areaOfRing(building.geometry);
    const inStyleContext = style === "global-mixed-residential"
      && contextBoxes.some((box) => intersects(building._box, box));
    if (classification.typed || (inStyleContext && !classification.residential)) { typedCount += 1; typedFootprint += footprint; }
    if (classification.residential) { residentialCount += 1; residentialFootprint += footprint; }
    if (isStyleContext(building.tags, "global-office")) officeFootprint += footprint;
    if (isHighRiseBuilding(building.tags)) highRiseFootprint += footprint;
    if (isStyleContext(building.tags, "global-commercial")) commercialFootprint += footprint;
  }
  const contextArea = contextElements.reduce((sum, element) => sum + intersectingBoxArea(element._box, tile, tileLat), 0);
  const allFootprint = buildings.reduce((sum, element) => sum + areaOfRing(element.geometry), 0);
  const typedRatio = typedCount / Math.max(1, buildings.length);
  const residentialRatio = residentialCount / Math.max(1, buildings.length);
  const typedFootprintRatio = typedFootprint / Math.max(1, allFootprint);
  const residentialFootprintRatio = residentialFootprint / Math.max(1, allFootprint);
  const contextCount = contextElements.length + buildings.filter((element) => isStyleContext(element.tags, style)).length;
  const contextAreaRatio = contextArea / Math.max(1, tileArea);
  const coverage = allFootprint / Math.max(1, tileArea);
  return { typedCount, residentialCount, typedRatio, residentialRatio, typedFootprint, residentialFootprint, typedFootprintRatio, residentialFootprintRatio, officeFootprintRatio: officeFootprint / Math.max(1, allFootprint), highRiseFootprintRatio: highRiseFootprint / Math.max(1, allFootprint), commercialFootprintRatio: commercialFootprint / Math.max(1, allFootprint), contextCount, contextArea, contextAreaRatio, allFootprint, tileArea, coverage };
}

function qualityGate(evidence, style) {
  const { typedCount, typedRatio, typedFootprintRatio, residentialFootprintRatio, contextCount, contextAreaRatio, coverage, officeFootprintRatio, highRiseFootprintRatio, commercialFootprintRatio } = evidence;
  // This is a high-recall source-window gate.  It deliberately admits mixed
  // windows because generator.mjs applies the unchanged, stricter final-face
  // purity gate before anything reaches a package.  Broadening recall here
  // lets already-downloaded OSM files contribute isolated qualifying faces;
  // it does not relax the shipped-template standard.
  if (typedCount < 1 || residentialFootprintRatio > 0.85) return false;
  if (style === "global-mixed-residential") {
    // Dense city/inner-suburb residential windows: apartments, terraces,
    // townhouses and generic footprints inside residential landuse are kept,
    // while a minimum tagged residential footprint rejects employment areas.
    return typedCount >= 2 && typedRatio >= 0.18
      && typedFootprintRatio >= 0.12
      && residentialFootprintRatio >= 0.12;
  }
  const hasStrongContext = contextCount >= 1 && contextAreaRatio >= 0.02;
  if (style === "global-office") {
    // Office means a high-rise office core, not simply any commercial landuse.
    // Generic building=yes towers are admitted only when high-rise footprint
    // and office context are both substantial; mapped apartments are rejected
    // by the residential contamination rule below.
    return residentialFootprintRatio <= 0.35
      && typedCount >= 1
      && typedFootprintRatio >= 0.12
      && highRiseFootprintRatio >= 0.20
      && (officeFootprintRatio >= 0.18 || hasStrongContext)
      && coverage >= 0.015;
  }
  if (style === "global-commercial") {
    // Traditional downtown commercial blocks are dense and broad-fronted. The
    // high coverage floor is intentional: a sparse office campus or a generic
    // residential tile must not enter this library merely because it has one
    // shop tag. Explicit retail/commercial evidence must occupy a meaningful
    // part of the building footprint or be supported by a large retail landuse
    // polygon.
    return residentialFootprintRatio <= 0.45
      && typedCount >= 2
      && typedFootprintRatio >= 0.18
      && commercialFootprintRatio >= 0.12
      && coverage >= 0.06
      && (hasStrongContext || typedRatio >= 0.18);
  }
  // Industrial landuse often maps its sheds as building=yes.  A sizeable
  // industrial context therefore counts as evidence, but a few garages or
  // service buildings can never qualify by themselves.
  return hasStrongContext
    ? typedFootprintRatio >= 0.02 && (typedRatio >= 0.01 || contextAreaRatio >= 0.05)
    : typedRatio >= 0.10 && typedFootprintRatio >= 0.15;
}

const catalog = JSON.parse(await fs.readFile(catalogPath, "utf8"));
// Keep the previously audited industrial/mixed-residential snapshots. This
// pass only rebuilds the newly separated office and commercial families.
const catalogWithoutGenerated = catalog.filter((area) => {
  if (officeOverflowOnly) return !area.id.startsWith("derived-global-v7-") || area.styleFamily !== "global-office";
  return !area.id.startsWith(generatedFilePrefix) || !["global-office", "global-commercial"].includes(area.styleFamily);
});
const existing = new Set(catalogWithoutGenerated.map((area) => area.id));
const files = (await fs.readdir(sourceDir)).filter((file) => file.endsWith(".json.gz")
  // Include the large global source extracts as window sources too.  The
  // original area remains in the catalog, while these smaller windows give
  // the package more independent real block faces.  Final face-level purity
  // checks still decide what is shipped.
  && !file.startsWith(generatedFilePrefix)
  && !file.startsWith("derived-residential-")
  && !file.includes(".partial-") && !file.includes(".part-")
  // Keep this global employment re-index bounded. The all-world residential
  // extracts are already handled by discover-global-residential; feeding every
  // large China/NA file through four employment classifiers makes the process
  // quadratic in both memory and tile count. These source families are the
  // downloaded employment/European urban pools.
  && /^(?:growth-global-(?:office|commercial)-|growth-eu-|europe-)/i.test(file)
  && (!officeOverflowOnly || officeOverflowOrigins.has(file)));
const roles = new Map(catalogWithoutGenerated.map((area) => [area.id, area.role]));
const candidates = { "global-office": new Map(), "global-commercial": new Map() };
const alreadyIndexedOverflowWindows = new Set(officeOverflowOnly
  ? catalog
    .filter((area) => area.styleFamily === "global-office"
      && area.id.startsWith("derived-global-v6-office-")
      && officeOverflowOrigins.has(path.basename(area.sourceOrigin ?? ""))
      && Array.isArray(area.bbox))
    .map((area) => `${path.basename(area.sourceOrigin)}:${candidateKey("global-office", area.bbox[0], area.bbox[1])}`)
  : []);

for (const file of files) {
  const origin = originInfo(file);
  // Known validation extracts stay validation-only. Uncatalogued legacy extracts
  // predate the blind-test split and are treated as training source material.
  if (roles.has(origin.id) && roles.get(origin.id) !== "train") continue;
  let payload;
  try { payload = JSON.parse((await gunzip(await fs.readFile(path.join(sourceDir, file)))).toString("utf8")); } catch { continue; }
  const elements = (payload.elements ?? []).map((element) => ({ ...element, _box: elementBox(element) })).filter((element) => element._box);
  const buildings = elements.filter((element) => element.tags?.building && element.geometry?.length >= 4);
  if (buildings.length < 10) continue;
  const south = Math.min(...buildings.map((element) => element._box[0]));
  const north = Math.max(...buildings.map((element) => element._box[2]));
  const west = Math.min(...buildings.map((element) => element._box[1]));
  const east = Math.max(...buildings.map((element) => element._box[3]));
  for (const [latOffset, lonOffset] of gridOffsets) {
    const startLat = Math.floor((south - latOffset) / latStep) * latStep + latOffset;
    const startLon = Math.floor((west - lonOffset) / lonStep) * lonStep + lonOffset;
    for (let lat = startLat; lat < north - 1e-8; lat += latStep) {
      for (let lon = startLon; lon < east - 1e-8; lon += lonStep) {
        const tile = [lat, lon, lat + latStep, lon + lonStep];
      const tileBuildings = buildings.filter((element) => intersects(tile, element._box));
      // Keep sparse industrial/office windows in the recall pool: a real
      // block can consist of only a few large warehouses or towers.  The
      // final face-level purity and geometry checks still decide whether it
      // becomes a shipped template.
        if (tileBuildings.length < 2 || tileBuildings.length > 800) continue;
        for (const style of regenerateStyles) {
        if (file.startsWith("growth-global-office-") && !["global-office", "global-commercial", "global-mixed-residential"].includes(style)) continue;
        if (file.startsWith("growth-global-industrial-") && !["global-industrial", "global-mixed-residential"].includes(style)) continue;
        const evidence = tileEvidence(elements, tile, style);
        if (!qualityGate(evidence, style)) continue;
        const footprint = tileBuildings.reduce((sum, element) => sum + areaOfRing(element.geometry), 0);
        const coverage = footprint / ((latStep * 111320) * (lonStep * 111320 * Math.cos((lat + latStep / 2) * Math.PI / 180)));
        if (coverage < (style === "global-office" ? 0.015 : style === "global-commercial" ? 0.10 : style === "global-industrial" ? 0.003 : 0.02)) continue;
        const key = candidateKey(style, lat, lon);
        const score = evidence.typedCount * 4 + tileBuildings.length * evidence.typedRatio
          + evidence.typedFootprintRatio * 18 + Math.min(coverage, 1) * 18
          + (style === "global-office" ? evidence.highRiseFootprintRatio * 24 : style === "global-commercial" ? evidence.commercialFootprintRatio * 24 : 0)
          + Math.min(evidence.contextAreaRatio, 1) * 8;
        const previous = candidates[style].get(key);
          if (!previous || score > previous.score) candidates[style].set(key, { style, lat, lon, tile, coverage, score, file, origin, evidence });
        }
      }
    }
  }
}

function select(style) {
  const ranked = [...candidates[style].values()].sort((a, b) => b.score - a.score || a.file.localeCompare(b.file) || a.lat - b.lat || a.lon - b.lon);
  const selected = []; const originCounts = new Map();
  for (const candidate of ranked) {
    if (officeOverflowOnly && style === "global-office"
      && alreadyIndexedOverflowWindows.has(`${candidate.file}:${candidateKey(style, candidate.lat, candidate.lon)}`)) continue;
    const count = originCounts.get(candidate.file) ?? 0;
    if (count >= maxPerOrigin) continue;
    selected.push(candidate); originCounts.set(candidate.file, count + 1);
    if (selected.length >= maxCandidates) break;
  }
  return selected;
}

const selected = { "global-office": select("global-office"), "global-commercial": select("global-commercial") };
// A previous interrupted run can leave files without a catalog entry. Remove
// those temporary outputs before starting a deterministic rewrite.
for (const file of await fs.readdir(sourceDir)) {
  if (file.startsWith(generatedPrefix) && file.endsWith(".json.gz")) await fs.rm(path.join(sourceDir, file));
}
let sequence = 1;
const generatedCatalog = [];
for (const style of regenerateStyles) {
  const grouped = new Map();
  for (const candidate of selected[style]) {
    if (!grouped.has(candidate.file)) grouped.set(candidate.file, []);
    grouped.get(candidate.file).push(candidate);
  }
  for (const [file, fileCandidates] of grouped) {
    let payload;
    try { payload = JSON.parse((await gunzip(await fs.readFile(path.join(sourceDir, file)))).toString("utf8")); } catch { continue; }
    const elements = (payload.elements ?? []).map((element) => ({ ...element, _box: elementBox(element) })).filter((element) => element._box);
    for (const candidate of fileCandidates) {
      const id = `${generatedPrefix}${style === "global-office" ? "office" : style === "global-commercial" ? "commercial" : style === "global-industrial" ? "industrial" : "mixed-residential"}-${String(sequence).padStart(4, "0")}`;
      sequence += 1;
      const contextBox = [candidate.tile[0] - tileMargin, candidate.tile[1] - tileMargin, candidate.tile[2] + tileMargin, candidate.tile[3] + tileMargin];
      const kept = elements.filter((element) => keepContext(element, candidate.tile, style) || (!element.tags?.building && intersects(contextBox, element._box)));
      const clean = kept.map(({ _box, ...element }) => element);
      const derived = { version: payload.version ?? "0.6", generator: "OFMP-derived-from-downloaded-OSM", osm3s: payload.osm3s ?? { timestamp_osm_base: "unknown" }, elements: clean, sourceTimestamps: payload.osm3s?.timestamp_osm_base ? [payload.osm3s.timestamp_osm_base] : [] };
      await fs.writeFile(path.join(sourceDir, `${id}.json.gz`), await gzip(JSON.stringify(derived), { level: 9 }));
      generatedCatalog.push({ id, styleFamily: style, morphologyGroup: style === "global-office" ? "office-high-rise" : style === "global-commercial" ? "downtown-commercial" : style === "global-industrial" ? "industrial-estate" : "global-mixed-residential", city: candidate.origin.city, district: `derived window from ${file.replace(/\.json\.gz$/, "")}`, role: "train", bbox: candidate.tile, sourceOrigin: file, sourceDerivation: "downloaded-osm-window", sourceEvidenceVersion: classifierVersion, typedBuildingCount: candidate.evidence.typedCount, typedBuildingRatio: Number(candidate.evidence.typedRatio.toFixed(4)), typedFootprintRatio: Number(candidate.evidence.typedFootprintRatio.toFixed(4),), residentialBuildingRatio: Number(candidate.evidence.residentialRatio.toFixed(4)), residentialFootprintRatio: Number(candidate.evidence.residentialFootprintRatio.toFixed(4)), styleContextCount: candidate.evidence.contextCount, styleContextAreaRatio: Number(candidate.evidence.contextAreaRatio.toFixed(4)), buildingCoverage: Number(candidate.evidence.coverage.toFixed(4)), highRiseFootprintRatio: Number(candidate.evidence.highRiseFootprintRatio.toFixed(4)), commercialFootprintRatio: Number(candidate.evidence.commercialFootprintRatio.toFixed(4)) });
    }
  }
}

// Remove stale derived packs before writing the new deterministic index.
for (const file of await fs.readdir(sourceDir)) if (file.startsWith(generatedPrefix) && file.endsWith(".json.gz")) {
  if (!generatedCatalog.some((area) => `${area.id}.json.gz` === file)) await fs.rm(path.join(sourceDir, file));
}
await fs.writeFile(catalogPath, JSON.stringify([...catalogWithoutGenerated, ...generatedCatalog], null, 2) + "\n");
const summary = { generatedAt: new Date().toISOString(), candidates: { office: candidates["global-office"].size, commercial: candidates["global-commercial"].size }, selected: { office: selected["global-office"].length, commercial: selected["global-commercial"].length }, preservedStyles: ["global-industrial", "global-mixed-residential"], sourceFiles: files.length, mode: officeOverflowOnly ? "office-overflow-additive" : "full-reindex" };
const indexPath = officeOverflowOnly
  ? path.join(root, "process", "catalog", "global-office-overflow-index.json")
  : path.join(root, "process", "catalog", "global-derived-index.json");
await fs.writeFile(indexPath, JSON.stringify(summary, null, 2) + "\n");
console.log(JSON.stringify({ ...summary, generated: generatedCatalog.length }, null, 2));

