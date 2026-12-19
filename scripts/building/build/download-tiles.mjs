import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync, gunzipSync } from "node:zlib";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../src/building");
const areas = JSON.parse(await fs.readFile(path.join(root, "process/catalog/areas.json"), "utf8"));
const sourceDir = path.join(root, "process/source");
const endpoints = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
];
const onlyArg = process.argv.find((arg) => arg.startsWith("--only="));
const only = onlyArg ? new Set(onlyArg.slice("--only=".length).split(",")) : null;

await fs.mkdir(sourceDir, { recursive: true });

function tileBoxes([south, west, north, east]) {
  const boxes = [];
  let row = 0;
  for (let s = south; s < north - 1e-9; s += 0.004, row += 1) {
    let column = 0;
    for (let w = west; w < east - 1e-9; w += 0.005, column += 1) {
      boxes.push({
        index: boxes.length + 1,
        row,
        column,
        bbox: [s, w, Math.min(north, s + 0.004), Math.min(east, w + 0.005)],
      });
    }
  }
  return boxes;
}

function queryFor([south, west, north, east]) {
  const box = `${south},${west},${north},${east}`;
  return `[out:json][timeout:120];(way["building"](${box});way["highway"](${box});way["railway"](${box});way["waterway"](${box});way["natural"="water"](${box});way["landuse"="reservoir"](${box});way["landuse"="basin"](${box}););out body geom;`;
}

async function readExisting(filePath) {
  try {
    const payload = JSON.parse(gunzipSync(await fs.readFile(filePath)).toString("utf8"));
    if (payload.osm3s?.timestamp_osm_base && Array.isArray(payload.elements)) return payload;
  } catch {}
  return null;
}

const manifestPath = path.join(sourceDir, "manifest.json");
let manifest = { attribution: "© OpenStreetMap contributors", license: "ODbL-1.0", licenseUrl: "https://www.openstreetmap.org/copyright", areas: {} };
try { manifest = JSON.parse(await fs.readFile(manifestPath, "utf8")); } catch {}

for (let areaIndex = 0; areaIndex < areas.length; areaIndex += 1) {
  const area = areas[areaIndex];
  if (only && !only.has(area.id)) continue;
  if (!only && area.enabled === false) continue;
  const tiles = tileBoxes(area.bbox);
  for (let tileIndex = 0; tileIndex < tiles.length; tileIndex += 1) {
    const tile = tiles[tileIndex];
    const name = `${area.id}.part-${String(tile.index).padStart(2, "0")}.json.gz`;
    const outputFile = path.join(sourceDir, name);
    const existing = await readExisting(outputFile);
    if (existing) {
      console.log(`${name}: already present (${existing.elements.length} ways)`);
      continue;
    }

    let lastError;
    for (let attempt = 0; attempt < endpoints.length; attempt += 1) {
      const endpoint = endpoints[(areaIndex + tileIndex + attempt) % endpoints.length];
      try {
        const url = `${endpoint}?data=${encodeURIComponent(queryFor(tile.bbox))}`;
        const response = await fetch(url, {
          headers: { "user-agent": "OFMP Japanese residential prototype/0.1", accept: "application/json" },
          signal: AbortSignal.timeout(180_000),
        });
        const text = await response.text();
        if (!response.ok) {
          throw new Error(`${response.status} ${response.statusText}: ${text.slice(0, 140)}`);
        }
        const payload = JSON.parse(text);
        if (!payload.osm3s?.timestamp_osm_base || !Array.isArray(payload.elements)) {
          throw new Error(`Invalid extract response: ${text.slice(0, 160).replaceAll("\n", " ")}`);
        }
        await fs.writeFile(outputFile, gzipSync(Buffer.from(text), { level: 9 }));
        const item = { tile: tile.index, bbox: tile.bbox, timestamp: payload.osm3s.timestamp_osm_base, ways: payload.elements.length, file: name, endpoint };
        const saved = manifest.areas[area.id] ?? { ...area, tiles: [] };
        saved.tiles = [...(saved.tiles ?? []).filter((existingTile) => existingTile.tile !== tile.index), item];
        manifest.areas[area.id] = saved;
        await fs.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
        console.log(`${name}: ${payload.elements.length} ways from ${endpoint}; OSM base ${item.timestamp}`);
        lastError = null;
        break;
      } catch (error) {
        lastError = error;
        console.warn(`${name}: ${endpoint} failed (${error.message})`);
        const backoff = /\b(?:429|406)\b/.test(error.message) ? 30_000 : 8_000;
        await new Promise((resolve) => setTimeout(resolve, backoff));
      }
    }
    if (lastError) throw new Error(`Could not download ${name}: ${lastError.message}`);
    await new Promise((resolve) => setTimeout(resolve, 3_000));
  }
}

