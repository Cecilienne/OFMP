import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../src/building");
const outputPath = path.join(root, "output", "qa", "galleries", "style-gallery-10.svg");
const summaryPath = path.join(root, "output", "qa", "galleries", "style-gallery-10.json");
// Keep every card on one metric scale. The value is chosen from the largest
// selected industrial/office extents so those cases still fit inside a card;
// small parcels remain visibly small instead of being enlarged independently.
const GALLERY_PIXELS_PER_METER = 0.56;

const styles = [
  { key: "japan", title: "Japan residential", color: "#d97745" },
  { key: "europe", title: "Europe residential", color: "#4d8cc9" },
  { key: "north-america", title: "North America residential", color: "#3b9a76" },
  { key: "china", title: "China residential", color: "#b34f8c" },
  { key: "global-mixed-residential", title: "Global mixed residential", color: "#9a6b42" },
  { key: "global-commercial", title: "Global traditional commercial", color: "#9c5a32" },
  { key: "global-office", title: "Global high-rise office", color: "#7657a8" },
  { key: "global-industrial", title: "Global industrial", color: "#b07835" },
];

function escapeXml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[character]));
}

function ringCentroid(ring) {
  const points = ring.length > 1 && ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1] ? ring.slice(0, -1) : ring;
  return [points.reduce((sum, point) => sum + point[0], 0) / Math.max(1, points.length), points.reduce((sum, point) => sum + point[1], 0) / Math.max(1, points.length)];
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
  const fraction = lengthSquared ? Math.max(0, Math.min(1, ((point[0] - start[0]) * dx + (point[1] - start[1]) * dy) / lengthSquared)) : 0;
  return Math.hypot(point[0] - (start[0] + dx * fraction), point[1] - (start[1] + dy * fraction));
}

function polygons(feature) {
  if (feature.geometry?.type === "Polygon") return feature.geometry.coordinates;
  if (feature.geometry?.type === "MultiPolygon") return feature.geometry.coordinates.flatMap((polygon) => polygon);
  return [];
}

function roadSegmentsNearBlock(road, boundary) {
  if (road.geometry?.type !== "LineString") return [];
  const center = ringCentroid(boundary);
  const cosLat = Math.cos(center[1] * Math.PI / 180);
  const toLocal = ([lon, lat]) => [(lon - center[0]) * 111_320 * cosLat, (lat - center[1]) * 110_574];
  const localBoundary = boundary.map(toLocal);
  const localRoad = road.geometry.coordinates.map(toLocal);
  const pieces = [];
  for (let index = 0; index < localRoad.length - 1; index += 1) {
    const start = localRoad[index];
    const end = localRoad[index + 1];
    const midpoint = [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2];
    const closeToBlock = inRing(midpoint, localBoundary) || localBoundary.slice(0, -1).some((point, edgeIndex) => distanceToSegment(midpoint, point, localBoundary[edgeIndex + 1]) <= 24);
    if (!closeToBlock) continue;
    const length = Math.hypot(end[0] - start[0], end[1] - start[1]);
    const halfFraction = length > 44 ? 22 / length : 0.5;
    const t0 = length > 44 ? 0.5 - halfFraction : 0;
    const t1 = length > 44 ? 0.5 + halfFraction : 1;
    const originalStart = road.geometry.coordinates[index];
    const originalEnd = road.geometry.coordinates[index + 1];
    const interpolate = (fraction) => [originalStart[0] + (originalEnd[0] - originalStart[0]) * fraction, originalStart[1] + (originalEnd[1] - originalStart[1]) * fraction];
    pieces.push({ ...road, geometry: { type: "LineString", coordinates: [interpolate(t0), interpolate(t1)] } });
  }
  return pieces;
}

const majorBoundaryStyles = new Set(["china", "global-office", "global-industrial"]);
const majorHighways = new Set([
  "tertiary", "tertiary_link", "secondary", "secondary_link",
  "primary", "primary_link", "trunk", "trunk_link", "motorway", "motorway_link",
]);

// Keep the gallery faithful to the generator's collision/boundary inputs. A
// mapped line on another level, in a tunnel, or under a covered structure is
// useful OSM context but cannot change the placement of an above-ground
// footprint, so it is intentionally omitted from the presentation layer.
function affectsBuildingDistribution(styleKey, road) {
  const tags = road.properties ?? {};
  const layer = Number.parseFloat(String(tags.layer ?? "0"));
  if ((Number.isFinite(layer) && layer !== 0)
    || ["yes", "true"].includes(String(tags.tunnel))
    || ["yes", "true"].includes(String(tags.covered))) return false;
  if (majorBoundaryStyles.has(styleKey)) return majorHighways.has(tags.highway) && !["yes", "true"].includes(String(tags.area));
  return Boolean(tags.highway);
}

function roadStyle(road) {
  const tags = road.properties ?? {};
  const highway = tags.highway;
  if (highway === "footway" || highway === "path" || highway === "cycleway" || highway === "steps" || highway === "pedestrian") {
    return { color: "#9da9b5", width: 1.45, dash: " stroke-dasharray=\"3 2\"" };
  }
  if (highway === "service") return { color: "#c88b4c", width: 2.1, dash: "" };
  return { color: "#aaa7a1", width: 2.55, dash: "" };
}

function category(item) {
  if (item.review_case === "cul-de-sac" || item.review_dead_end_way_ids?.length) return "盲肠道";
  if (item.review_case === "alley" || item.review_alley_way_ids?.length) return "巷道";
  if (item.review_case === "irregular") return "奇形边界";
  if (item.review_case === "slender") return "细长地块";
  if (item.review_case?.startsWith("large-")) return "大地块";
  if (item.review_case?.startsWith("small-")) return "小地块";
  return "普通样本";
}

function categoryLabel(item) {
  const value = category(item);
  return ({ "盲肠道": "cul-de-sac", "巷道": "alley", "奇形边界": "irregular", "细长地块": "slender", "大地块": "large", "小地块": "small", "普通样本": "sample" }[value] ?? "sample");
}

function methodLabel(method) {
  return String(method ?? "unknown")
    .replace("matched-block+source-balance", "matched+balance")
    .replace("no-boundary-frontage-fallback+interior-coverage-rejected", "unresolved")
    .replace("no-boundary-frontage-fallback", "unresolved")
    .replace("matched-block", "matched")
    .replace("composite-block", "composite");
}

function caseScore(item, selected, categoryWanted) {
  const categoryBonus = category(item) === categoryWanted ? 100 : 0;
  const unusedAreaBonus = selected.some((picked) => picked.area_id === item.area_id) ? 0 : 18;
  const complexity = (item.boundary_complexity_score ?? 0) * 2 + (1 - (item.review_rectangularity ?? 1)) * 15;
  const generated = Math.min(30, item.generated_buildings ?? 0);
  return categoryBonus + unusedAreaBonus + complexity + generated * 0.05;
}

function chooseCases(report, count = 10) {
  const candidates = (report.examples ?? []).filter((item) => {
    if (item.generated_buildings <= 0 || item.review_boundary_wgs84?.length < 4) return false;
    // A gallery is a visual QA set, not a dump of every fallback outcome.
    // Empty/no-boundary targets and large faces represented by only one or two
    // buildings are retained in reports for debugging, but are not presented
    // as valid street-block examples.
    if (String(item.method ?? "").startsWith("no-boundary-frontage-fallback")) return false;
    if ((item.review_aspect ?? 0) > 10 || (item.review_rectangularity ?? 1) < 0.10) return false;
    if ((item.block_area_m2 ?? 0) >= 10_000 && (item.generated_buildings ?? 0) < 3) return false;
    if ((item.block_area_m2 ?? 0) >= 5_000 && (item.generated_buildings ?? 0) < 2) return false;
    return true;
  });
  const selected = [];
  const wanted = ["盲肠道", "巷道", "奇形边界", "细长地块", "大地块", "小地块"];
  for (const categoryWanted of wanted) {
    const pool = candidates.filter((item) => !selected.some((picked) => picked.id === item.id));
    const choice = [...pool].sort((a, b) => caseScore(b, selected, categoryWanted) - caseScore(a, selected, categoryWanted))[0];
    if (choice) selected.push({ ...choice, caseLabel: category(choice) });
  }
  const remaining = candidates.filter((item) => !selected.some((picked) => picked.id === item.id));
  remaining.sort((a, b) => {
    const areaDifference = Math.abs(Math.log(Math.max(1, a.block_area_m2)) - Math.log(Math.max(1, b.block_area_m2)));
    return (b.boundary_complexity_score ?? 0) - (a.boundary_complexity_score ?? 0) || areaDifference;
  });
  for (const item of remaining) {
    if (selected.length >= count) break;
    selected.push({ ...item, caseLabel: category(item) });
  }
  return selected.slice(0, count);
}

function localProject(center, coordinate) {
  const cosLat = Math.cos(center[1] * Math.PI / 180);
  return { x: (coordinate[0] - center[0]) * 111_320 * cosLat, y: (coordinate[1] - center[1]) * 110_574 };
}

function drawCase(item, reference, generatedByTarget, x, y, width, height, style, index = 0) {
  const boundary = item.review_boundary_wgs84;
  const center = ringCentroid(boundary);
  const roads = reference.features
    .filter((feature) => feature.properties?._feature_kind === "context" && feature.properties?._area_id === item.area_id && feature.properties?.highway)
    .filter((road) => affectsBuildingDistribution(style.key, road))
    .flatMap((road) => roadSegmentsNearBlock(road, boundary));
  const generated = generatedByTarget.get(item.id) ?? [];
  const points = [];
  const addPoints = (line) => line.forEach((point) => points.push(localProject(center, point)));
  addPoints(boundary);
  for (const road of roads) addPoints(road.geometry.coordinates);
  for (const feature of generated) for (const ring of polygons(feature)) addPoints(ring);
  const minX = Math.min(...points.map((point) => point.x));
  const maxX = Math.max(...points.map((point) => point.x));
  const minY = Math.min(...points.map((point) => point.y));
  const maxY = Math.max(...points.map((point) => point.y));
  const pad = 14;
  const top = 28;
  const bottom = 25;
  const scale = GALLERY_PIXELS_PER_METER;
  const map = (coordinate) => {
    const point = localProject(center, coordinate);
    return { x: x + (width - (maxX - minX) * scale) / 2 + (point.x - minX) * scale, y: y + top + (height - top - bottom - (maxY - minY) * scale) / 2 + (maxY - point.y) * scale };
  };
  const pathFor = (line) => line.map((point, index) => { const mapped = map(point); return `${index ? "L" : "M"}${mapped.x.toFixed(2)} ${mapped.y.toFixed(2)}`; }).join(" ");
  const boundaryMarkup = `<polygon points="${boundary.map((point) => { const mapped = map(point); return `${mapped.x.toFixed(2)},${mapped.y.toFixed(2)}`; }).join(" ")}" fill="#fffefa" stroke="${style.color}" stroke-width="1.5" stroke-dasharray="4 2"/>`;
  const roadMarkup = roads.map((road) => {
    const styleForRoad = roadStyle(road);
    return `<path d="${pathFor(road.geometry.coordinates)}" fill="none" stroke="${styleForRoad.color}" stroke-width="${styleForRoad.width}"${styleForRoad.dash} stroke-linecap="round" stroke-linejoin="round"/>`;
  }).join("");
  const buildingMarkup = generated.flatMap((feature) => polygons(feature).map((ring) => `<polygon points="${ring.map((point) => { const mapped = map(point); return `${mapped.x.toFixed(2)},${mapped.y.toFixed(2)}`; }).join(" ")}" fill="#c8c5be" stroke="#615b53" stroke-width="0.55"/>`)).join("");
  const title = `#${String(index + 1).padStart(2, "0")} ${escapeXml(item.city ?? "source")} · ${categoryLabel(item)}`;
  const method = methodLabel(item.method);
  const footer = `${Math.round(item.block_area_m2 ?? 0).toLocaleString()} m2 · ${item.generated_buildings} buildings · ${method}`;
  return `<g><rect x="${x}" y="${y}" width="${width}" height="${height}" rx="7" fill="#fff" stroke="#ddd7ce"/><text x="${x + 8}" y="${y + 16}" class="caseTitle">${title}</text>${boundaryMarkup}${roadMarkup}${buildingMarkup}<text x="${x + 8}" y="${y + height - 8}" class="caseMeta">${escapeXml(footer)}</text></g>`;
}

const models = [];
for (const style of styles) {
  const buildDir = path.join(root, "process/qa/build", style.key);
  const report = JSON.parse(await fs.readFile(path.join(buildDir, "cleanup-report.json"), "utf8"));
  const examples = JSON.parse(gunzipSync(await fs.readFile(path.join(buildDir, "examples-v1.geojson.gz"))).toString("utf8"));
  const reference = JSON.parse(gunzipSync(await fs.readFile(path.join(buildDir, "reference-v1.geojson.gz"))).toString("utf8"));
  const generatedByTarget = new Map();
  for (const feature of examples.features ?? []) {
    if (feature.properties?._feature_kind !== "building") continue;
    const targetId = feature.properties?._target_block_id;
    if (!targetId) continue;
    if (!generatedByTarget.has(targetId)) generatedByTarget.set(targetId, []);
    generatedByTarget.get(targetId).push(feature);
  }
  models.push({ style, cases: chooseCases(report, 10), reference, generatedByTarget });
}

const cardWidth = 300;
const cardHeight = 300;
const cardGap = 12;
const columns = 5;
const sectionHeader = 32;
const sectionGap = 22;
const margin = 18;
const sectionHeight = sectionHeader + cardHeight * 2 + cardGap + 12;
const width = margin * 2 + columns * cardWidth + (columns - 1) * cardGap;
const height = margin * 2 + models.length * sectionHeight + (models.length - 1) * sectionGap + 34;
const markup = models.map((model, styleIndex) => {
  const sectionY = margin + 34 + styleIndex * (sectionHeight + sectionGap);
  const cards = model.cases.map((item, caseIndex) => {
    const column = caseIndex % columns;
    const row = Math.floor(caseIndex / columns);
    return drawCase(item, model.reference, model.generatedByTarget, margin + column * (cardWidth + cardGap), sectionY + sectionHeader + row * (cardHeight + cardGap), cardWidth, cardHeight, model.style, caseIndex);
  }).join("");
  return `<g><text x="${margin}" y="${sectionY + 20}" class="styleTitle" fill="${model.style.color}">${escapeXml(model.style.title)}</text><text x="${width - margin}" y="${sectionY + 20}" text-anchor="end" class="styleMeta">10 results</text>${cards}</g>`;
}).join("");

const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
<style>
  .title{font:700 23px "Segoe UI",Arial,sans-serif;fill:#302c29}
  .note{font:12px "Segoe UI",Arial,sans-serif;fill:#625b54}
  .styleTitle{font:700 19px "Segoe UI",Arial,sans-serif}
  .styleMeta{font:12px "Segoe UI",Arial,sans-serif;fill:#756d65}
  .caseTitle{font:700 10px "Segoe UI",Arial,sans-serif;fill:#3f3934}
  .caseMeta{font:8px "Segoe UI",Arial,sans-serif;fill:#766e66}
</style>
<rect width="100%" height="100%" fill="#f4f1eb"/>
<text x="${margin}" y="25" class="title">当前七种风格 · 每种 10 results</text>
<text x="${margin}" y="44" class="note">Fixed scale: ${GALLERY_PIXELS_PER_METER.toFixed(2)} px/m (1 px ≈ ${(1 / GALLERY_PIXELS_PER_METER).toFixed(2)} m). Dashed colored line = target boundary; gray = roads, ochre = service lanes, blue-gray dashed = above-ground foot/cycle/step ways.</text>
${markup}
<text x="${margin}" y="${height - 12}" class="note">© OpenStreetMap contributors · ODbL · Target buildings are not provided to the generator.</text>
</svg>`;

await fs.mkdir(path.dirname(outputPath), { recursive: true });
await fs.writeFile(outputPath, svg);
const individualDirectory = path.join(root, "output", "qa", "galleries", "style-gallery-10");
await fs.mkdir(individualDirectory, { recursive: true });
const individual = [];
for (const model of models) {
  const individualCardWidth = 400;
  const individualCardHeight = 286;
  const individualGap = 14;
  const individualColumns = 3;
  const individualRows = Math.ceil(model.cases.length / individualColumns);
  const individualMargin = 22;
  const individualHeader = 62;
  const individualWidth = individualMargin * 2 + individualColumns * individualCardWidth + (individualColumns - 1) * individualGap;
  const individualHeight = individualHeader + individualMargin + individualRows * individualCardHeight + (individualRows - 1) * individualGap + 30;
  const individualCards = model.cases.map((item, caseIndex) => {
    const column = caseIndex % individualColumns;
    const row = Math.floor(caseIndex / individualColumns);
    return drawCase(item, model.reference, model.generatedByTarget, individualMargin + column * (individualCardWidth + individualGap), individualHeader + row * (individualCardHeight + individualGap), individualCardWidth, individualCardHeight, model.style, caseIndex);
  }).join("");
  const individualSvg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${individualWidth}" height="${individualHeight}" viewBox="0 0 ${individualWidth} ${individualHeight}">
<style>
  .title{font:700 24px "Segoe UI",Arial,sans-serif;fill:#302c29}
  .note{font:12px "Segoe UI",Arial,sans-serif;fill:#625b54}
  .caseTitle{font:700 13px "Segoe UI",Arial,sans-serif;fill:#3f3934}
  .caseMeta{font:10px "Segoe UI",Arial,sans-serif;fill:#766e66}
</style>
<rect width="100%" height="100%" fill="#f4f1eb"/>
<text x="${individualMargin}" y="29" class="title">${escapeXml(model.style.title)} · 10 generated results</text>
<text x="${individualMargin}" y="48" class="note">Fixed scale: ${GALLERY_PIXELS_PER_METER.toFixed(2)} px/m (1 px ≈ ${(1 / GALLERY_PIXELS_PER_METER).toFixed(2)} m). Dashed colored line = target boundary; gray = roads, ochre = service lanes, blue-gray dashed = pedestrian/cycle/step ways.</text>
${individualCards}
<text x="${individualMargin}" y="${individualHeight - 10}" class="note">© OpenStreetMap contributors · ODbL</text>
</svg>`;
  const individualSvgPath = path.join(individualDirectory, `${model.style.key}.svg`);
  await fs.writeFile(individualSvgPath, individualSvg);
  individual.push({ style: model.style.key, svg: individualSvgPath });
}
const summary = { outputPath, pixelsPerMeter: GALLERY_PIXELS_PER_METER, styles: models.map((model) => ({ style: model.style.key, count: model.cases.length, cases: model.cases.map((item) => ({ id: item.id, areaId: item.area_id, city: item.city, caseLabel: item.caseLabel, method: item.method, blockAreaM2: item.block_area_m2, generatedBuildings: item.generated_buildings })) })) };
summary.individual = individual;
await fs.writeFile(summaryPath, `${JSON.stringify(summary, null, 2)}\n`);
console.log(JSON.stringify(summary, null, 2));


