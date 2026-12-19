import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../src/building");
const areas = JSON.parse(await fs.readFile(path.join(root, "process/catalog/areas.json"), "utf8"));
const sourceDir = path.join(root, "process/source");
const endpoints = [
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
  "https://overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
];
const onlyArg = process.argv.find((arg) => arg.startsWith("--only="));
const only = onlyArg ? new Set(onlyArg.slice("--only=".length).split(",")) : null;

await fs.mkdir(sourceDir, { recursive: true });

function queryFor([south, west, north, east]) {
  const box = `${south},${west},${north},${east}`;
  return `[out:json][timeout:120];(way["building"](${box});way["highway"](${box});way["railway"](${box});way["waterway"](${box});way["natural"="water"](${box});way["landuse"="reservoir"](${box});way["landuse"="basin"](${box}););out body geom;`;
}

function insideBox(element, [south, west, north, east]) {
  const points = element.geometry ?? [];
  return points.some((point) => point.lat >= south && point.lat <= north && point.lon >= west && point.lon <= east);
}

function validate(payload, area) {
  if (!Array.isArray(payload.elements) || !payload.osm3s?.timestamp_osm_base) {
    throw new Error("Response is not a complete Overpass JSON extract");
  }
  const relevant = payload.elements.filter((element) => insideBox(element, area.bbox));
  const buildings = relevant.filter((element) => element.tags?.building && element.geometry?.length >= 4);
  const roads = relevant.filter((element) => element.tags?.highway && element.geometry?.length >= 2);
  if (buildings.length < 50 || roads.length < 20) {
    throw new Error(`Extract is too sparse (${buildings.length} buildings, ${roads.length} roads in bbox)`);
  }
  return { elementCount: payload.elements.length, buildingCount: buildings.length, roadCount: roads.length };
}

const manifest = {};
for (const [index, area] of areas.entries()) {
  if (only && !only.has(area.id)) continue;
  if (!only && area.enabled === false) continue;
  const outputFile = path.join(sourceDir, `${area.id}.json.gz`);
  try {
    const existing = JSON.parse((await import("node:zlib")).gunzipSync(await fs.readFile(outputFile)).toString("utf8"));
    const counts = validate(existing, area);
    manifest[area.id] = { ...area, ...counts, timestamp: existing.osm3s.timestamp_osm_base, file: path.basename(outputFile) };
    console.log(`${area.id}: already present (${counts.buildingCount} buildings)`);
    continue;
  } catch {
    // Fetch a missing or invalid cache entry below.
  }

  let lastError;
  for (let attempt = 0; attempt < endpoints.length; attempt += 1) {
    const endpoint = endpoints[(index + attempt) % endpoints.length];
    try {
      const url = `${endpoint}?data=${encodeURIComponent(queryFor(area.bbox))}`;
      const response = await fetch(url, {
        headers: { "user-agent": "OFMP Japanese detached house prototype/0.1", accept: "application/json" },
        signal: AbortSignal.timeout(160_000),
      });
      const text = await response.text();
      if (!response.ok) throw new Error(`${response.status} ${response.statusText}: ${text.slice(0, 160)}`);
      let payload;
      try {
        payload = JSON.parse(text);
      } catch {
        throw new Error(`Overpass returned an error document: ${text.slice(0, 200).replaceAll("\n", " ")}`);
      }
      const counts = validate(payload, area);
      await fs.writeFile(outputFile, gzipSync(Buffer.from(text), { level: 9 }));
      manifest[area.id] = { ...area, ...counts, timestamp: payload.osm3s.timestamp_osm_base, file: path.basename(outputFile), endpoint };
      console.log(`${area.id}: saved ${counts.buildingCount} buildings, ${counts.roadCount} roads from ${endpoint}`);
      lastError = null;
      break;
    } catch (error) {
      lastError = error;
      console.warn(`${area.id}: ${endpoint} failed (${error.message})`);
      const backoff = /\b(?:429|406)\b/.test(error.message) ? 30_000 : 8_000;
      await new Promise((resolve) => setTimeout(resolve, backoff));
    }
  }
  if (lastError) throw new Error(`Failed to download ${area.id}: ${lastError.message}`);
  await new Promise((resolve) => setTimeout(resolve, 3_000));
}

const manifestPath = path.join(sourceDir, "manifest.json");
let oldManifest = {};
try { oldManifest = JSON.parse(await fs.readFile(manifestPath, "utf8")); } catch {}
await fs.writeFile(manifestPath, `${JSON.stringify({ attribution: "© OpenStreetMap contributors", license: "ODbL-1.0", licenseUrl: "https://www.openstreetmap.org/copyright", areas: { ...oldManifest.areas, ...manifest } }, null, 2)}\n`);

