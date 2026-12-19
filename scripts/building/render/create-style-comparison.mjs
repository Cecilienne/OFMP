import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../src/building");
const outputPath = path.join(root, "output", "qa", "comparisons", "style-comparison-special-cases.svg");
const summaryPath = path.join(root, "output", "qa", "comparisons", "style-comparison-special-cases.json");

const styles = [
  { key: "japan", title: "日本住宅", color: "#d97745", count: 3 },
  { key: "europe", title: "欧洲住宅", color: "#4d8cc9", count: 3 },
  { key: "north-america", title: "北美住宅", color: "#3b9a76", count: 3 },
  { key: "china", title: "中国住宅", color: "#b34f8c", count: 3 },
  { key: "global-mixed-residential", title: "全球混合居住", color: "#9a6b42", count: 2 },
  { key: "global-commercial", title: "全球传统商业", color: "#9c5a32", count: 2 },
  { key: "global-office", title: "全球高层办公", color: "#7657a8", count: 2 },
  { key: "global-industrial", title: "全球工业", color: "#b07835", count: 2 },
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

function localProject(center, coordinate) {
  const cosLat = Math.cos(center[1] * Math.PI / 180);
  return { x: (coordinate[0] - center[0]) * 111_320 * cosLat, y: (coordinate[1] - center[1]) * 110_574 };
}

function chooseCases(report, style) {
  const candidates = report.examples.filter((item) => item.generated_buildings > 0 && item.review_boundary_wgs84?.length >= 4).map((item) => ({ ...item, boundary: item.review_boundary_wgs84 }));
  const selected = [];
  const usedAreas = new Set();
  const requireDistinctAreas = style.key === "global-mixed-residential";
  const category = (item) => {
    if (item.review_dead_end_way_ids?.length) return "盲肠道";
    if (item.review_case === "alley") return "巷道";
    if (item.review_case === "irregular") return "奇形边界";
    if (item.review_case === "slender") return "细长地块";
    if (item.review_case?.startsWith("large-")) return "大地块";
    if (item.review_case?.startsWith("small-")) return "小地块";
    if (item.review_alley_way_ids?.length) return "巷道";
    return "普通样本";
  };
  const priority = ["盲肠道", "巷道", "奇形边界", "细长地块", "大地块", "小地块"];
  const score = (item, wanted) => {
    const categoryBonus = category(item) === wanted ? 100 : 0;
    const internalBonus = (item.internal_road_segments ?? 0) > 0 ? 14 : 0;
    const complexity = (item.boundary_complexity_score ?? 0) * 3 + (1 - (item.review_rectangularity ?? 1)) * 15;
    const area = Math.log(Math.max(1, item.block_area_m2 ?? 1));
    return categoryBonus + internalBonus + complexity + (wanted === "大地块" ? area : wanted === "小地块" ? -area : 0);
  };
  for (const wanted of priority) {
    const pool = candidates.filter((item) => !selected.some((picked) => picked.id === item.id) && (!requireDistinctAreas || !usedAreas.has(item.area_id)) && (!usedAreas.has(item.area_id) || selected.length >= style.count - 1));
    const choice = [...pool].sort((a, b) => score(b, wanted) - score(a, wanted))[0];
    if (!choice) continue;
    selected.push({ ...choice, caseLabel: category(choice) });
    usedAreas.add(choice.area_id);
    if (selected.length >= style.count) break;
  }
  for (const item of [...candidates].sort((a, b) => (b.boundary_complexity_score ?? 0) - (a.boundary_complexity_score ?? 0))) {
    if (selected.length >= style.count) break;
    if (!selected.some((picked) => picked.id === item.id)) selected.push({ ...item, caseLabel: category(item) });
  }
  return selected;
}

function drawCase(item, reference, generatedByTarget, x, y, width, height, style) {
  const boundary = item.boundary;
  const center = ringCentroid(boundary);
  const roads = reference.features.filter((feature) => feature.properties?._feature_kind === "context" && feature.properties?.highway && feature.properties?._area_id === item.area_id).flatMap((road) => roadSegmentsNearBlock(road, boundary));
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
  const pad = 22;
  const scale = Math.min((width - pad * 2) / Math.max(1, maxX - minX), (height - pad * 2 - 30) / Math.max(1, maxY - minY));
  const map = (coordinate) => {
    const point = localProject(center, coordinate);
    return { x: x + (width - (maxX - minX) * scale) / 2 + (point.x - minX) * scale, y: y + 28 + (height - 30 - (maxY - minY) * scale) / 2 + (maxY - point.y) * scale };
  };
  const pathFor = (line) => line.map((point, index) => { const mapped = map(point); return `${index ? "L" : "M"}${mapped.x.toFixed(2)} ${mapped.y.toFixed(2)}`; }).join(" ");
  const boundaryMarkup = `<polygon points="${boundary.map((point) => { const mapped = map(point); return `${mapped.x.toFixed(2)},${mapped.y.toFixed(2)}`; }).join(" ")}" fill="#fffefa" stroke="${style.color}" stroke-width="1.6" stroke-dasharray="5 3"/>`;
  const roadMarkup = roads.map((road) => {
    const ids = new Set(item.review_dead_end_way_ids ?? []);
    const alleyIds = new Set(item.review_alley_way_ids ?? []);
    const id = road.properties?._osm_id;
    const stroke = ids.has(id) ? "#2774ae" : alleyIds.has(id) ? "#d4863d" : "#b8b5af";
    const widthPx = ids.has(id) || alleyIds.has(id) ? 5.4 : 3.3;
    return `<path d="${pathFor(road.geometry.coordinates)}" fill="none" stroke="${stroke}" stroke-width="${widthPx}" stroke-linecap="round" stroke-linejoin="round"/>`;
  }).join("");
  const buildingMarkup = generated.flatMap((feature) => polygons(feature).map((ring) => `<polygon points="${ring.map((point) => { const mapped = map(point); return `${mapped.x.toFixed(2)},${mapped.y.toFixed(2)}`; }).join(" ")}" fill="#c8c5be" stroke="#615b53" stroke-width="0.72"/>`)).join("");
  const title = `${escapeXml(item.caseLabel)} · ${Math.round(item.block_area_m2 ?? 0).toLocaleString()} m² · ${item.generated_buildings} 栋`;
  const method = item.method ?? "未记录";
  return `<g><rect x="${x}" y="${y}" width="${width}" height="${height}" rx="8" fill="#fff" stroke="#ddd7ce"/><text x="${x + 10}" y="${y + 18}" class="caseTitle">${title}</text><text x="${x + width - 10}" y="${y + 18}" text-anchor="end" class="caseMeta">${escapeXml(method)}</text>${boundaryMarkup}${roadMarkup}${buildingMarkup}<text x="${x + 10}" y="${y + height - 7}" class="caseMeta">蓝色=盲肠道　橙色=巷道　${item.internal_road_segments ?? 0} 条内部道路</text></g>`;
}

const models = [];
for (const style of styles) {
  const buildDir = path.join(root, "process/qa/build", style.key);
  const report = JSON.parse(await fs.readFile(path.join(buildDir, "cleanup-report.json"), "utf8"));
  const examples = JSON.parse(gunzipSync(await fs.readFile(path.join(buildDir, "examples-v1.geojson.gz"))).toString("utf8"));
  const reference = JSON.parse(gunzipSync(await fs.readFile(path.join(buildDir, "reference-v1.geojson.gz"))).toString("utf8"));
  const generatedByTarget = new Map();
  for (const feature of examples.features ?? []) {
    const targetId = feature.properties?._target_block_id;
    if (!targetId) continue;
    if (!generatedByTarget.has(targetId)) generatedByTarget.set(targetId, []);
    generatedByTarget.get(targetId).push(feature);
  }
  models.push({ style, cases: chooseCases(report, style), reference, generatedByTarget });
}

const cardWidth = 710;
const cardHeight = 565;
const caseWidth = cardWidth - 24;
const caseHeight = 230;
const gap = 24;
const margin = 20;
const columns = 2;
const rows = Math.ceil(models.length / columns);
const width = margin * 2 + columns * cardWidth + (columns - 1) * gap;
const height = 64 + margin + rows * cardHeight + (rows - 1) * gap + 42;
const markup = models.map((model, index) => {
  const cardX = margin + (index % columns) * (cardWidth + gap);
  const cardY = 64 + margin + Math.floor(index / columns) * (cardHeight + gap);
  const cases = model.cases.map((item, caseIndex) => drawCase(item, model.reference, model.generatedByTarget, cardX + 12, cardY + 40 + caseIndex * (caseHeight + 8), caseWidth, caseHeight, model.style)).join("");
  return `<g><rect x="${cardX}" y="${cardY}" width="${cardWidth}" height="${cardHeight}" rx="12" fill="#fdfbf7" stroke="#d9d3ca"/><text x="${cardX + 14}" y="${cardY + 26}" class="styleTitle" fill="${model.style.color}">${escapeXml(model.style.title)}</text><text x="${cardX + cardWidth - 14}" y="${cardY + 25}" text-anchor="end" class="styleMeta">${model.cases.length} 个特殊案例</text>${cases}</g>`;
}).join("");
const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
<style>
  .title{font:700 24px "Segoe UI",Arial,sans-serif;fill:#302c29}
  .note{font:13px "Segoe UI",Arial,sans-serif;fill:#625b54}
  .styleTitle{font:700 20px "Segoe UI",Arial,sans-serif}
  .styleMeta{font:12px "Segoe UI",Arial,sans-serif;fill:#756d65}
  .caseTitle{font:700 12px "Segoe UI",Arial,sans-serif;fill:#3f3934}
  .caseMeta{font:10px "Segoe UI",Arial,sans-serif;fill:#766e66}
</style>
<rect width="100%" height="100%" fill="#f4f1eb"/>
<text x="20" y="29" class="title">各风格特殊街区生成对比</text>
<text x="20" y="50" class="note">目标地块保持为空白，只绘制生成建筑和道路上下文。红色虚线是目标边界；蓝色是盲肠道，橙色是巷道。重点检查边界贴合、内部覆盖、道路附近退让和特殊轮廓。</text>
${markup}
<text x="20" y="${height - 14}" class="note">© OpenStreetMap contributors · ODbL　案例选择优先覆盖盲肠道、巷道、奇形边界、细长、大型和小型地块。</text>
</svg>`;
await fs.mkdir(path.dirname(outputPath), { recursive: true });
await fs.writeFile(outputPath, svg);
const summary = { outputPath, styles: models.map((model) => ({ style: model.style.key, cases: model.cases.map((item) => ({ id: item.id, areaId: item.area_id, caseLabel: item.caseLabel, method: item.method, blockAreaM2: item.block_area_m2, generatedBuildings: item.generated_buildings, internalRoadSegments: item.internal_road_segments ?? 0 })) })) };
await fs.writeFile(summaryPath, `${JSON.stringify(summary, null, 2)}\n`);
console.log(JSON.stringify(summary, null, 2));

