import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../src/building");
const catalogDir = path.join(root, "process/catalog");
const sourceDir = path.join(root, "process/source");
const cacheDir = path.join(sourceDir, ".growth-tile-cache");
const baseAreas = JSON.parse(await fs.readFile(path.join(catalogDir, "areas.json"), "utf8"));
const growthAreas = JSON.parse(await fs.readFile(path.join(catalogDir, "growth-areas.json"), "utf8"));
const partialIndexPath = path.join(sourceDir, "partial-area-index.json");
const outputIndex = [];
const cacheNames = new Set(await fs.readdir(cacheDir));
const sourceNames = new Set(await fs.readdir(sourceDir));
const written = [];

function cacheName(label) {
  return `${label.replace(/[^A-Za-z0-9._-]/g, "_")}.json.gz`;
}

function splitBbox([south, west, north, east]) {
  const middleLat = (south + north) / 2;
  const middleLon = (west + east) / 2;
  return [
    [south, west, middleLat, middleLon],
    [south, middleLon, middleLat, east],
    [middleLat, west, north, middleLon],
    [middleLat, middleLon, north, east],
  ];
}

function legacyPartBoxes([south, west, north, east]) {
  const boxes = [];
  for (let s = south; s < north - 1e-9; s += 0.004) {
    for (let w = west; w < east - 1e-9; w += 0.005) {
      boxes.push([s, w, Math.min(north, s + 0.004), Math.min(east, w + 0.005)]);
    }
  }
  return boxes;
}

function parsePayload(bytes) {
  try {
    const payload = JSON.parse(gunzipSync(bytes).toString("utf8"));
    if (payload?.remark || !payload?.osm3s?.timestamp_osm_base || !Array.isArray(payload?.elements)) return null;
    return payload;
  } catch {
    return null;
  }
}

async function collectMaximalCompleteTiles(area, bbox = area.bbox, label = area.id, depth = 0) {
  const filename = cacheName(label);
  if (cacheNames.has(filename)) {
    const payload = parsePayload(await fs.readFile(path.join(cacheDir, filename)));
    if (payload) return [{ bbox, label, payload }];
  }
  if (depth >= 5) return [];
  const parts = splitBbox(bbox);
  const tiles = [];
  for (let index = 0; index < parts.length; index += 1) {
    tiles.push(...await collectMaximalCompleteTiles(area, parts[index], `${label}.q${depth}p${index + 1}`, depth + 1));
  }
  return tiles;
}

function buildingCenter(element) {
  const geometry = element.geometry;
  if (!Array.isArray(geometry) || geometry.length < 4) return null;
  const points = geometry[0].lat === geometry.at(-1).lat && geometry[0].lon === geometry.at(-1).lon
    ? geometry.slice(0, -1)
    : geometry;
  if (!points.length) return null;
  return {
    lat: points.reduce((sum, point) => sum + point.lat, 0) / points.length,
    lon: points.reduce((sum, point) => sum + point.lon, 0) / points.length,
  };
}

function tileOwnsPoint([south, west, north, east], [parentSouth, parentWest, parentNorth, parentEast], point) {
  const latInside = point.lat >= south && (point.lat < north || (north === parentNorth && point.lat <= north));
  const lonInside = point.lon >= west && (point.lon < east || (east === parentEast && point.lon <= east));
  return latInside && lonInside;
}

async function writeGzipJson(filename, value) {
  await fs.writeFile(filename, gzipSync(Buffer.from(`${JSON.stringify(value)}\n`), { level: 9 }));
}

async function addPartialTile(area, tile, sequence) {
  const elements = tile.payload.elements.filter((element) => {
    if (!element.tags?.building) return true;
    const center = buildingCenter(element);
    return center && tileOwnsPoint(tile.bbox, area.bbox, center);
  });
  if (!elements.some((element) => element.tags?.building)) return;
  const id = `${area.id}.partial-${String(sequence).padStart(3, "0")}`;
  const outputPath = path.join(sourceDir, `${id}.json.gz`);
  const payload = {
    ...tile.payload,
    elements,
    sourceCoverageStatus: "partial",
    sourceParentId: area.id,
    sourceTileLabel: tile.label,
    sourceTileBbox: tile.bbox,
  };
  await writeGzipJson(outputPath, payload);
  outputIndex.push({
    ...area,
    id,
    enabled: true,
    bbox: tile.bbox,
    coverageMode: "partial-tile",
    sourceParentId: area.id,
    sourceTileLabel: tile.label,
    sourceElementCount: elements.length,
    sourceTimestamps: tile.payload.sourceTimestamps ?? [tile.payload.osm3s.timestamp_osm_base],
  });
  written.push({ parent: area.id, id, elements: elements.length, buildings: elements.filter((element) => element.tags?.building).length, bbox: tile.bbox });
}

for (const area of [...baseAreas, ...growthAreas]) {
  const fullPath = path.join(sourceDir, `${area.id}.json.gz`);
  try {
    await fs.access(fullPath);
    continue;
  } catch {}

  const tiles = [];
  const expectedLegacyBoxes = legacyPartBoxes(area.bbox);
  for (let index = 0; index < expectedLegacyBoxes.length; index += 1) {
    const filename = `${area.id}.part-${String(index + 1).padStart(2, "0")}.json.gz`;
    if (!sourceNames.has(filename)) continue;
    const payload = parsePayload(await fs.readFile(path.join(sourceDir, filename)));
    if (payload) tiles.push({ bbox: expectedLegacyBoxes[index], label: filename.replace(/\.json\.gz$/, ""), payload });
  }
  if (tiles.length === expectedLegacyBoxes.length && tiles.length > 0) continue;

  const growthTiles = await collectMaximalCompleteTiles(area);
  const bboxKeys = new Set(tiles.map((tile) => tile.bbox.join(",")));
  for (const tile of growthTiles) {
    if (!bboxKeys.has(tile.bbox.join(","))) tiles.push(tile);
  }
  let sequence = 0;
  for (const tile of tiles) {
    sequence += 1;
    await addPartialTile(area, tile, sequence);
  }
}

await fs.writeFile(partialIndexPath, `${JSON.stringify(outputIndex, null, 2)}\n`);
const summary = {
  partialParentCount: new Set(outputIndex.map((area) => area.sourceParentId)).size,
  partialTileCount: outputIndex.length,
  partialElementCount: written.reduce((sum, tile) => sum + tile.elements, 0),
  partialBuildingWayCount: written.reduce((sum, tile) => sum + tile.buildings, 0),
  tiles: written,
};
process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);

