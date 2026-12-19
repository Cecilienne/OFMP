import fs from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

// Re-index downloaded OSM extracts into the existing Japan, Europe and North
// America residential packs. Japan and North America remain high-precision
// explicit-residential profiles. Europe intentionally has higher recall: its
// ordinary blocks may contain generic building=yes footprints and low-rise
// non-office commercial buildings, provided the window is not office- or
// industrial-dominated and still has credible residential/urban coverage.
const gunzip = promisify(zlib.gunzip);
const gzip = promisify(zlib.gzip);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../src/building");
const sourceDir = path.join(root, "process", "source");
const catalogPath = path.join(root, "process", "catalog", "growth-areas.json");
const prefix = "derived-residential-";
const latStep = 0.004;
const lonStep = 0.005;
const tileMargin = 0.0012;

const detached = new Set(["house", "detached", "bungalow", "cabin", "farm"]);
const attached = new Set(["semidetached_house", "terrace", "terraced_house", "townhouse"]);
const apartments = new Set(["apartments", "residential", "dormitory"]);
const explicitResidential = new Set([...detached, ...attached, ...apartments]);
const employment = new Set(["office", "commercial", "retail", "industrial", "warehouse", "factory", "manufacture", "works", "storage_tank", "silo", "hangar", "depot", "utility", "power", "plant"]);
const lowRiseCommercial = new Set(["commercial", "retail", "shop", "supermarket", "department_store", "mall", "store", "hotel", "restaurant", "cafe", "pub"]);
const officeValues = new Set(["office", "government", "civic", "bank", "data_center"]);
const industrialValues = new Set(["industrial", "warehouse", "factory", "manufacture", "works", "storage_tank", "silo", "hangar", "depot", "utility", "power", "plant", "workshop"]);
const europeCityTokens = ["amsterdam", "antwerp", "barcelona", "berlin", "birmingham", "brussels", "copenhagen", "dublin", "duisburg", "genoa", "hamburg", "istanbul", "lisbon", "london", "lyon", "madrid", "marseille", "milan", "munich", "oslo", "paris", "prague", "rotterdam", "stockholm", "turin", "utrecht", "vienna", "warsaw", "zurich", "bristol", "aarhus", "bordeaux", "manchester", "porto", "helsinki", "frankfurt", "cologne", "valencia", "naples", "kiev", "kyiv", "bucharest", "sofia", "zagreb", "belgrade", "riga", "tallinn", "vilnius", "ljubljana", "bratislava", "reykjavik", "edinburgh", "glasgow"];

function elementBox(element) {
  if (!Array.isArray(element.geometry) || element.geometry.length < 2) return null;
  let south = Infinity; let west = Infinity; let north = -Infinity; let east = -Infinity;
  for (const p of element.geometry) {
    if (!Number.isFinite(p.lat) || !Number.isFinite(p.lon)) return null;
    south = Math.min(south, p.lat); north = Math.max(north, p.lat);
    west = Math.min(west, p.lon); east = Math.max(east, p.lon);
  }
  return [south, west, north, east];
}

function intersects(a, b) { return a[2] >= b[0] && a[0] <= b[2] && a[3] >= b[1] && a[1] <= b[3]; }
function ringArea(geometry) {
  if (!Array.isArray(geometry) || geometry.length < 4) return 0;
  const mx = 111320 * Math.cos(geometry[0].lat * Math.PI / 180);
  let area = 0;
  for (let i = 0; i < geometry.length; i += 1) {
    const a = geometry[i]; const b = geometry[(i + 1) % geometry.length];
    area += (a.lon * mx) * (b.lat * 111320) - (b.lon * mx) * (a.lat * 111320);
  }
  return Math.abs(area) / 2;
}
function boxArea(box) {
  const lat = (box[0] + box[2]) / 2;
  return Math.max(1, (box[2] - box[0]) * 111320 * (box[3] - box[1]) * 111320 * Math.cos(lat * Math.PI / 180));
}
function value(element) { return String(element.tags?.building ?? "").toLowerCase(); }
function numericTag(element, key) {
  const value = Number.parseFloat(String(element.tags?.[key] ?? "").replace(",", "."));
  return Number.isFinite(value) ? value : null;
}
function isLowRise(element) {
  const levels = numericTag(element, "building:levels");
  const height = numericTag(element, "height");
  if (levels !== null) return levels <= 5;
  if (height !== null) return height <= 22;
  return ringArea(element.geometry) <= 12_000;
}
function profile(buildings, tile, elements = []) {
  let total = 0; let residentialArea = 0; let detachedArea = 0; let attachedArea = 0; let apartmentArea = 0; let employmentArea = 0; let officeArea = 0; let industrialArea = 0; let lowRiseCommercialArea = 0; let unknownArea = 0; let industrialContextArea = 0; let commercialContextArea = 0;
  let residentialCount = 0; let detachedCount = 0; let attachedCount = 0; let apartmentCount = 0; let employmentCount = 0; let officeCount = 0; let industrialCount = 0; let lowRiseCommercialCount = 0;
  for (const b of buildings) {
    const v = value(b); const area = ringArea(b.geometry); total += area;
    if (explicitResidential.has(v)) { residentialArea += area; residentialCount += 1; }
    if (detached.has(v)) { detachedArea += area; detachedCount += 1; }
    if (attached.has(v)) { attachedArea += area; attachedCount += 1; }
    if (apartments.has(v)) { apartmentArea += area; apartmentCount += 1; }
    if (employment.has(v)) { employmentArea += area; employmentCount += 1; }
    if (officeValues.has(v) || b.tags?.office) { officeArea += area; officeCount += 1; }
    if (industrialValues.has(v) || b.tags?.industrial) { industrialArea += area; industrialCount += 1; }
    if (lowRiseCommercial.has(v) && !officeValues.has(v) && !industrialValues.has(v) && isLowRise(b)) { lowRiseCommercialArea += area; lowRiseCommercialCount += 1; }
    if (!explicitResidential.has(v) && !officeValues.has(v) && !industrialValues.has(v) && !lowRiseCommercial.has(v)) unknownArea += area;
  }
  for (const element of elements) {
    if (element.tags?.building || !element._box || !intersects(tile, element._box)) continue;
    const landuse = String(element.tags?.landuse ?? "").toLowerCase();
    if (landuse === "industrial" || landuse === "quarry" || landuse === "extraction") industrialContextArea += ringArea(element.geometry);
    if (landuse === "commercial" || landuse === "retail") commercialContextArea += ringArea(element.geometry);
  }
  const count = Math.max(1, buildings.length);
  const residentialRatio = residentialArea / Math.max(1, total);
  return {
    count: buildings.length, total, coverage: total / boxArea(tile), residentialRatio,
    detachedRatio: detachedCount / count, attachedRatio: attachedCount / count, apartmentRatio: apartmentCount / count,
    detachedAreaRatio: detachedArea / Math.max(1, total), attachedAreaRatio: attachedArea / Math.max(1, total), apartmentAreaRatio: apartmentArea / Math.max(1, total),
    employmentRatio: employmentCount / count, officeCount, industrialCount, officeAreaRatio: officeArea / Math.max(1, total), industrialAreaRatio: industrialArea / Math.max(1, total), industrialContextRatio: industrialContextArea / boxArea(tile), commercialContextRatio: commercialContextArea / boxArea(tile), lowRiseCommercialCount, lowRiseCommercialAreaRatio: lowRiseCommercialArea / Math.max(1, total), unknownAreaRatio: unknownArea / Math.max(1, total), meanArea: total / count, landPerBuilding: boxArea(tile) / count,
  };
}

function classify(p) {
  const out = [];
  // High-density small-footprint detached/attached morphology.
  if (p.count >= 12 && p.coverage >= 0.10 && p.residentialRatio >= 0.72 && p.employmentRatio <= 0.12
      && p.meanArea <= 260 && p.detachedAreaRatio + p.attachedAreaRatio >= 0.62) out.push("japan");
  // European blocks have much broader OSM tagging: residential streets often
  // use building=yes, while corner shops, hotels and low-rise retail coexist
  // with homes. Keep those windows when they are not office/industrial-led.
  if (p.count >= 6 && p.coverage >= 0.035 && p.coverage <= 0.85
      && p.officeAreaRatio <= 0.35 && p.industrialAreaRatio <= 0.25 && p.industrialContextRatio <= 0.45
      && (p.attachedAreaRatio + p.apartmentAreaRatio >= 0.22 || p.attachedRatio + p.apartmentRatio >= 0.28)
      && p.detachedAreaRatio <= 0.68
      && (p.residentialRatio >= 0.28 || (p.lowRiseCommercialAreaRatio >= 0.12 && p.residentialRatio + p.lowRiseCommercialAreaRatio >= 0.36))
      && p.residentialRatio + p.lowRiseCommercialAreaRatio + p.unknownAreaRatio >= 0.55) out.push("europe");
  // North American low-density detached lots: larger land per building and a
  // clear detached footprint majority. This excludes the dense global mix.
  if (p.count >= 4 && p.coverage >= 0.025 && p.coverage <= 0.38 && p.residentialRatio >= 0.68
      && p.employmentRatio <= 0.15 && p.detachedAreaRatio >= 0.45 && p.landPerBuilding >= 250 && p.meanArea >= 100) out.push("north-america");
  return out;
}

const catalog = JSON.parse(await fs.readFile(catalogPath, "utf8"));
const catalogById = new Map(catalog.map((area) => [area.id, area]));
const baseCatalog = catalog.filter((area) => !area.id.startsWith(prefix));
for (const file of await fs.readdir(sourceDir)) if (file.startsWith(prefix) && file.endsWith(".json.gz")) await fs.rm(path.join(sourceDir, file));
function sourceCity(file) {
  const id = file.replace(/\.json\.gz$/i, "");
  const row = catalogById.get(id);
  return String(row?.city ?? id).toLowerCase();
}
function isEuropeanSource(file) {
  const city = sourceCity(file);
  return europeCityTokens.some((token) => city.includes(token)) || /^growth-eu-/i.test(file);
}
const files = (await fs.readdir(sourceDir)).filter((file) => /^(?:growth-global-|growth-eu-|europe-).*\.json\.gz$/i.test(file));
const candidates = { japan: [], europe: [], "north-america": [] };
for (const file of files) {
  let payload;
  try { payload = JSON.parse((await gunzip(await fs.readFile(path.join(sourceDir, file)))).toString("utf8")); } catch { continue; }
  const elements = (payload.elements ?? []).map((element) => ({ ...element, _box: elementBox(element) })).filter((element) => element._box);
  const europeSource = isEuropeanSource(file);
  const buildings = elements.filter((element) => {
    if (element.geometry?.length < 4 || !element.tags?.building) return false;
    if (europeSource) return true;
    return explicitResidential.has(value(element));
  });
  if (buildings.length < 4) continue;
  const south = Math.min(...buildings.map((e) => e._box[0])); const north = Math.max(...buildings.map((e) => e._box[2]));
  const west = Math.min(...buildings.map((e) => e._box[1])); const east = Math.max(...buildings.map((e) => e._box[3]));
  for (let lat = Math.floor(south / latStep) * latStep; lat < north - 1e-8; lat += latStep) {
    for (let lon = Math.floor(west / lonStep) * lonStep; lon < east - 1e-8; lon += lonStep) {
      const tile = [lat, lon, lat + latStep, lon + lonStep];
      const tileBuildings = buildings.filter((e) => intersects(tile, e._box));
      if (tileBuildings.length < 4 || tileBuildings.length > 350) continue;
      const p = profile(tileBuildings, tile, elements); const styles = classify(p).filter((style) => style !== "europe" || europeSource);
      for (const style of styles) candidates[style].push({ file, tile, profile: p });
    }
  }
}

const generated = []; let sequence = 1;
for (const style of ["japan", "europe", "north-america"]) {
  const seen = new Set(); const perOrigin = new Map();
  const ranked = candidates[style].sort((a, b) => b.profile.coverage - a.profile.coverage || a.file.localeCompare(b.file));
  for (const candidate of ranked) {
    const key = `${candidate.file}:${candidate.tile.join(",")}`;
    if (seen.has(key)) continue;
    const used = perOrigin.get(candidate.file) ?? 0;
    if (used >= 80) continue;
    seen.add(key); perOrigin.set(candidate.file, used + 1);
    const payload = JSON.parse((await gunzip(await fs.readFile(path.join(sourceDir, candidate.file)))).toString("utf8"));
    const elements = (payload.elements ?? []).map((element) => ({ ...element, _box: elementBox(element) })).filter((element) => element._box);
    const contextBox = [candidate.tile[0] - tileMargin, candidate.tile[1] - tileMargin, candidate.tile[2] + tileMargin, candidate.tile[3] + tileMargin];
    const kept = elements.filter((element) => (element.tags?.building && intersects(candidate.tile, element._box))
      || (!element.tags?.building && intersects(contextBox, element._box)));
    const clean = kept.map(({ _box, ...element }) => element);
    const id = `${prefix}${style}-${String(sequence).padStart(4, "0")}`; sequence += 1;
    await fs.writeFile(path.join(sourceDir, `${id}.json.gz`), await gzip(JSON.stringify({ version: payload.version ?? "0.6", generator: "OFMP-derived-from-downloaded-OSM", osm3s: payload.osm3s ?? { timestamp_osm_base: "unknown" }, elements: clean, sourceTimestamps: payload.osm3s?.timestamp_osm_base ? [payload.osm3s.timestamp_osm_base] : [] }), { level: 9 }));
    generated.push({ id, styleFamily: style, morphologyGroup: `global-${style}-residential`, city: candidate.file.replace(/^growth-global-/, "").replace(/\.json\.gz$/, "").replaceAll("-", " "), district: `residential window from ${candidate.file.replace(/\.json\.gz$/, "")}`, role: "train", bbox: candidate.tile, sourceOrigin: candidate.file, sourceDerivation: "downloaded-osm-residential-window", sourceEvidenceVersion: "global-residential-profile-v1", residentialProfile: Object.fromEntries(Object.entries(candidate.profile).map(([k, v]) => [k, Number(v.toFixed ? v.toFixed(4) : v)])) });
  }
}
await fs.writeFile(catalogPath, JSON.stringify([...baseCatalog, ...generated], null, 2) + "\n");
await fs.writeFile(path.join(root, "process/catalog/global-residential-derived-index.json"), JSON.stringify({ generatedAt: new Date().toISOString(), sourceFiles: files.length, candidates: Object.fromEntries(Object.entries(candidates).map(([style, values]) => [style, values.length])), generated: Object.fromEntries(["japan", "europe", "north-america"].map((style) => [style, generated.filter((area) => area.styleFamily === style).length])) }, null, 2) + "\n");
console.log(JSON.stringify({ sourceFiles: files.length, candidates: Object.fromEntries(Object.entries(candidates).map(([style, values]) => [style, values.length])), generated: Object.fromEntries(["japan", "europe", "north-america"].map((style) => [style, generated.filter((area) => area.styleFamily === style).length])) }, null, 2));

