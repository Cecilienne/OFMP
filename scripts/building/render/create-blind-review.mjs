import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { randomBytes } from "node:crypto";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../src/building");
const styleArg = process.argv.find((arg) => arg.startsWith("--style="));
const styleFamily = styleArg?.slice("--style=".length) || "japan";
const dataDir = path.join(root, "process/qa/build", styleFamily);
const previewDir = path.join(root, "process/qa");
// Include empty and sparse outputs in blind review. Filtering these cases
// made the visual evaluation systematically miss the generator's clearest
// failures and biased the gallery toward successful-looking blocks.
const minimumGeneratedBuildings = 0;
const report = JSON.parse(await fs.readFile(path.join(dataDir, "cleanup-report.json"), "utf8"));
const examples = JSON.parse(gunzipSync(await fs.readFile(path.join(dataDir, "examples-v1.geojson.gz"))).toString("utf8"));
const reference = JSON.parse(gunzipSync(await fs.readFile(path.join(dataDir, "reference-v1.geojson.gz"))).toString("utf8"));
const width = 520;
const height = 310;
const pairedWidth = width * 2;
const seed = randomBytes(16).toString("hex");

function rngFor(text) {
  let state = 2166136261;
  for (const character of text) state = Math.imul(state ^ character.charCodeAt(0), 16777619);
  return () => {
    state = (state + 0x6D2B79F5) | 0;
    let value = Math.imul(state ^ state >>> 15, 1 | state);
    value ^= value + Math.imul(value ^ value >>> 7, 61 | value);
    return ((value ^ value >>> 14) >>> 0) / 4294967296;
  };
}

function ringCentroid(ring) {
  const points = ring.length > 1 && ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1] ? ring.slice(0, -1) : ring;
  return [points.reduce((sum, point) => sum + point[0], 0) / points.length, points.reduce((sum, point) => sum + point[1], 0) / points.length];
}

function inRing(point, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > point[1]) !== (yj > point[1]) && point[0] < ((xj - xi) * (point[1] - yi)) / ((yj - yi) || 1e-12) + xi) inside = !inside;
  }
  return inside;
}

function distanceToSegment(point, start, end) {
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared > 0 ? Math.max(0, Math.min(1, ((point[0] - start[0]) * dx + (point[1] - start[1]) * dy) / lengthSquared)) : 0;
  return Math.hypot(point[0] - start[0] - dx * t, point[1] - start[1] - dy * t);
}

function roadSegmentsNearBlock(road, boundary) {
  const center = ringCentroid(boundary);
  const cosLat = Math.cos(center[1] * Math.PI / 180);
  const toLocal = ([lon, lat]) => [(lon - center[0]) * 111_320 * cosLat, (lat - center[1]) * 111_320];
  const ring = boundary.map(toLocal);
  const lines = road.geometry.coordinates.map(toLocal);
  const pieces = [];
  for (let lineIndex = 0; lineIndex < lines.length - 1; lineIndex += 1) {
    const start = lines[lineIndex];
    const end = lines[lineIndex + 1];
    const midpoint = [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2];
    const closeToBlock = inRing(midpoint, ring) || ring.slice(0, -1).some((point, index) => distanceToSegment(midpoint, point, ring[index + 1]) <= 18);
    if (!closeToBlock) continue;
    const length = Math.hypot(end[0] - start[0], end[1] - start[1]);
    const halfFraction = length > 36 ? 18 / length : 0.5;
    const t0 = length > 36 ? 0.5 - halfFraction : 0;
    const t1 = length > 36 ? 0.5 + halfFraction : 1;
    const originalStart = road.geometry.coordinates[lineIndex];
    const originalEnd = road.geometry.coordinates[lineIndex + 1];
    const interpolate = (t) => [originalStart[0] + (originalEnd[0] - originalStart[0]) * t, originalStart[1] + (originalEnd[1] - originalStart[1]) * t];
    pieces.push({ ...road, geometry: { type: "LineString", coordinates: [interpolate(t0), interpolate(t1)] } });
  }
  return pieces;
}

function polygons(feature) {
  if (feature.geometry?.type === "Polygon") return feature.geometry.coordinates;
  if (feature.geometry?.type === "MultiPolygon") return feature.geometry.coordinates.flatMap((polygon) => polygon);
  return [];
}

const referenceBuildings = reference.features.filter((feature) => feature.properties?._feature_kind === "building");
const hasReferenceBuilding = (item) => referenceBuildings.some((feature) => {
  if (feature.properties?._area_id !== item.area_id) return false;
  const ring = polygons(feature)[0];
  return ring?.length >= 4 && inRing(ringCentroid(ring), item.review_boundary_wgs84);
});
const candidates = report.examples
  .filter((item) => item.review_boundary_wgs84?.length >= 4 && item.generated_buildings >= minimumGeneratedBuildings && hasReferenceBuilding(item))
  .map((item) => ({ ...item, boundary: item.review_boundary_wgs84 }));
const selected = [];
const select = (pool) => {
  if (selected.length >= 10) return;
  const choice = pool.find((item) => !selected.some((picked) => picked.id === item.id));
  if (choice) { selected.push(choice); return choice; }
  return null;
};
const areaIds = [...new Set(candidates.map((item) => item.area_id))].sort();
const deadEnd = select(candidates.filter((item) => item.review_dead_end_way_ids?.length).sort((a, b) => b.generated_buildings - a.generated_buildings));
const alleyPool = candidates.filter((item) => item.review_case === "alley" || item.review_alley_way_ids?.length).sort((a, b) => b.generated_buildings - a.generated_buildings);
select(alleyPool.filter((item) => item.area_id !== deadEnd?.area_id));
if (!selected.some((item) => item.review_case === "alley" || item.review_alley_way_ids?.length)) select(alleyPool);
for (const areaId of areaIds) {
  if (selected.filter((item) => item.review_case?.startsWith("large-")).length >= 2) break;
  const areaItems = candidates.filter((item) => item.area_id === areaId);
  select(areaItems.filter((item) => item.review_case?.startsWith("large-")).sort((a, b) => b.block_area_m2 - a.block_area_m2));
}
for (const areaId of areaIds) {
  if (selected.filter((item) => item.review_case?.startsWith("small-")).length >= 2) break;
  const areaItems = candidates.filter((item) => item.area_id === areaId);
  select(areaItems.filter((item) => item.review_case?.startsWith("small-")).sort((a, b) => a.block_area_m2 - b.block_area_m2));
}
select(candidates.filter((item) => item.review_case === "slender").sort((a, b) => b.review_aspect - a.review_aspect));
select(candidates.filter((item) => item.review_case === "irregular").sort((a, b) => a.review_rectangularity - b.review_rectangularity));
select(alleyPool.filter((item) => !selected.some((picked) => picked.area_id === item.area_id)));
for (const item of candidates.sort((a, b) => b.block_area_m2 - a.block_area_m2)) {
  if (selected.length >= 10) break;
  if (!selected.some((picked) => picked.id === item.id)) selected.push(item);
}
const minimumHeldoutAreas = styleFamily.startsWith("global-") || styleFamily === "europe" ? 1 : 2;
const minimumCases = styleFamily.startsWith("global-") ? 1 : 5;
if (new Set(selected.map((item) => item.area_id)).size < minimumHeldoutAreas) throw new Error(`Blind review selection did not cover at least ${minimumHeldoutAreas} held-out areas.`);
if (selected.length < minimumCases) throw new Error(`Only ${selected.length} suitable blind cases; expected at least ${minimumCases}.`);

const referenceRoads = reference.features.filter((feature) => feature.properties?._feature_kind === "context" && feature.properties?.highway && feature.geometry?.type === "LineString");
const generatedByTarget = new Map();
for (const feature of examples.features) {
  const targetId = feature.properties?._target_block_id;
  if (!targetId) continue;
  if (!generatedByTarget.has(targetId)) generatedByTarget.set(targetId, []);
  generatedByTarget.get(targetId).push(feature);
}

function coordinatesFor(features) {
  const output = [];
  for (const feature of features) for (const ring of polygons(feature)) for (const point of ring) output.push(point);
  return output;
}

function renderPanel(caseItem, side, featureList, roadList) {
  const boundary = caseItem.boundary;
  const all = [...boundary, ...coordinatesFor(featureList), ...roadList.flatMap((road) => road.geometry.coordinates)];
  const center = ringCentroid(boundary);
  const cosLat = Math.cos(center[1] * Math.PI / 180);
  const toLocal = ([lon, lat]) => ({ x: (lon - center[0]) * 111_320 * cosLat, y: (lat - center[1]) * 111_320 });
  const projected = all.map(toLocal);
  const minX = Math.min(...projected.map((point) => point.x));
  const maxX = Math.max(...projected.map((point) => point.x));
  const minY = Math.min(...projected.map((point) => point.y));
  const maxY = Math.max(...projected.map((point) => point.y));
  const scale = Math.min(4.4, (width - 46) / Math.max(1, maxX - minX), (height - 54) / Math.max(1, maxY - minY));
  const map = (coordinate) => {
    const point = toLocal(coordinate);
    return { x: (width - (maxX - minX) * scale) / 2 + (point.x - minX) * scale, y: 35 + (maxY - point.y) * scale };
  };
  const pathFor = (points) => points.map((point, index) => {
    const mapped = map(point);
    return `${index ? "L" : "M"}${mapped.x.toFixed(2)} ${mapped.y.toFixed(2)}`;
  }).join(" ");
  const buildingMarkup = featureList.flatMap((feature) => polygons(feature).map((ring) => `<polygon points="${ring.map((point) => { const mapped = map(point); return `${mapped.x.toFixed(2)},${mapped.y.toFixed(2)}`; }).join(" ")}" fill="#c9c6bf" stroke="#706a60" stroke-width="0.75"/>`)).join("");
  const roadMarkup = roadList.map((road) => `<path d="${pathFor(road.geometry.coordinates)}" fill="none" stroke="#bdbab3" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/><path d="${pathFor(road.geometry.coordinates)}" fill="none" stroke="#f5f3ee" stroke-width="6.2" stroke-linecap="round" stroke-linejoin="round"/>`).join("");
  const outline = `<polygon points="${boundary.map((point) => { const mapped = map(point); return `${mapped.x.toFixed(2)},${mapped.y.toFixed(2)}`; }).join(" ")}" fill="#fbfaf7" stroke="#9a8f7e" stroke-width="1.15"/>`;
  return `<g transform="translate(${side * width},0)"><rect x="6" y="6" width="${width - 12}" height="${height - 12}" rx="4" fill="#fff" stroke="#ddd8ce"/><text x="${width / 2}" y="25" text-anchor="middle" font-family="Arial,sans-serif" font-size="13" fill="#393631">${side === 0 ? "A" : "B"}</text>${outline}${roadMarkup}${buildingMarkup}</g>`;
}

const random = rngFor(seed);
for (let index = selected.length - 1; index > 0; index -= 1) {
  const swapIndex = Math.floor(random() * (index + 1));
  [selected[index], selected[swapIndex]] = [selected[swapIndex], selected[index]];
}

const answerKey = [];
const rows = selected.map((item, index) => {
  const truth = referenceBuildings.filter((feature) => {
    if (feature.properties?._area_id !== item.area_id) return false;
    const ring = polygons(feature)[0];
    return ring?.length >= 4 && inRing(ringCentroid(ring), item.boundary);
  });
  const generated = generatedByTarget.get(item.id) ?? [];
  const roads = referenceRoads.filter((feature) => feature.properties?._area_id === item.area_id).flatMap((feature) => roadSegmentsNearBlock(feature, item.boundary));
  if (!truth.length || generated.length < minimumGeneratedBuildings) throw new Error(`${item.id}: missing valid real or generated building footprints.`);
  const generatedFirst = random() < 0.5;
  const aFeatures = generatedFirst ? generated : truth;
  const bFeatures = generatedFirst ? truth : generated;
  const deadEndIds = new Set(item.review_dead_end_way_ids ?? []);
  const alleyIds = new Set(item.review_alley_way_ids ?? []);
  answerKey.push({ pair: String(index + 1).padStart(2, "0"), targetId: item.id, areaId: item.area_id, caseType: item.review_case, generatedSide: generatedFirst ? "A" : "B", truthBuildings: truth.length, generatedBuildings: generated.length, deadEndRoads: roads.filter((road) => deadEndIds.has(road.properties?._osm_id)).length, alleyRoads: roads.filter((road) => alleyIds.has(road.properties?._osm_id)).length });
  return `<text x="12" y="${index * height + 20}" font-family="Arial,sans-serif" font-size="12" fill="#393631">${String(index + 1).padStart(2, "0")}</text><g transform="translate(0,${index * height + 24})">${renderPanel(item, 0, aFeatures, roads)}${renderPanel(item, 1, bFeatures, roads)}</g>`;
});

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${pairedWidth}" height="${selected.length * height + 68}" viewBox="0 0 ${pairedWidth} ${selected.length * height + 68}"><rect width="100%" height="100%" fill="#f5f3ee"/><style>text{font-family:Arial,sans-serif}</style>${rows.join("")}<text x="12" y="${selected.length * height + 48}" font-size="10" fill="#655e54">For each pair, mark A or B as the generated side.  © OpenStreetMap contributors · ODbL.</text></svg>`;
await fs.mkdir(previewDir, { recursive: true });
const suffix = styleFamily === "japan" ? "" : `-${styleFamily}`;
const previewPath = path.join(previewDir, `blind-test${suffix}.svg`);
await fs.writeFile(previewPath, svg);
const keyOut = process.argv.find((arg) => arg.startsWith("--key-out="))?.slice("--key-out=".length);
if (keyOut) await fs.writeFile(path.resolve(keyOut), `${JSON.stringify({ seed, cases: answerKey }, null, 2)}\n`);
console.log(JSON.stringify({ image: previewPath, styleFamily, cases: selected.length, holdoutAreas: new Set(selected.map((item) => item.area_id)).size, casesWithDeadEndRoads: answerKey.filter((item) => item.deadEndRoads).length, casesWithAlleys: answerKey.filter((item) => item.alleyRoads).length }));

