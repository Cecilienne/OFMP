import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../src/building");
const outputPath = path.join(root, "output", "qa", "diagnostics", "stitching-diagram-four-styles.svg");
const summaryPath = path.join(root, "output", "qa", "diagnostics", "stitching-diagram-four-styles.json");

const styles = [
  { key: "japan", title: "日本", color: "#d97745", dir: "process/qa/build/japan", report: "process/qa/build/japan/cleanup-report.json", examples: "process/qa/build/japan/examples-v1.geojson.gz", templates: "process/qa/build/japan/templates-v1.json.gz" },
  { key: "europe", title: "欧洲", color: "#4d8cc9", dir: "process/qa/build/europe", report: "process/qa/build/europe/cleanup-report.json", examples: "process/qa/build/europe/examples-v1.geojson.gz", templates: "process/qa/build/europe/templates-v1.json.gz" },
  { key: "north-america", title: "北美", color: "#3b9a76", dir: "process/qa/build/north-america", report: "process/qa/build/north-america/cleanup-report.json", examples: "process/qa/build/north-america/examples-v1.geojson.gz", templates: "process/qa/build/north-america/templates-v1.json.gz" },
  { key: "china", title: "中国", color: "#b34f8c", dir: "process/qa/build/china", report: "process/qa/build/china/cleanup-report.json", examples: "process/qa/build/china/examples-v1.geojson.gz", templates: "process/qa/build/china/templates-v1.json.gz" },
];

const palettes = ["#df735d", "#4d91c9", "#58a879", "#b86bad", "#d19a3a"];

function escapeXml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[character]));
}

function rings(feature) {
  if (feature.geometry?.type === "Polygon") return feature.geometry.coordinates;
  if (feature.geometry?.type === "MultiPolygon") return feature.geometry.coordinates.flatMap((polygon) => polygon);
  return [];
}

function lines(feature) {
  if (feature.geometry?.type === "LineString") return [feature.geometry.coordinates];
  if (feature.geometry?.type === "MultiLineString") return feature.geometry.coordinates;
  return [];
}

function average(points) {
  return { x: points.reduce((sum, point) => sum + point.x, 0) / Math.max(1, points.length), y: points.reduce((sum, point) => sum + point.y, 0) / Math.max(1, points.length) };
}

function toLocalFactory(boundary) {
  const center = { lon: boundary.reduce((sum, point) => sum + point[0], 0) / boundary.length, lat: boundary.reduce((sum, point) => sum + point[1], 0) / boundary.length };
  const cosLat = Math.cos(center.lat * Math.PI / 180);
  return ([lon, lat]) => ({ x: (lon - center.lon) * 111_320 * cosLat, y: (lat - center.lat) * 111_320 });
}

function principalFrame(points) {
  const center = average(points);
  let xx = 0;
  let yy = 0;
  let xy = 0;
  for (const point of points) {
    const dx = point.x - center.x;
    const dy = point.y - center.y;
    xx += dx * dx;
    yy += dy * dy;
    xy += dx * dy;
  }
  const angle = 0.5 * Math.atan2(2 * xy, xx - yy);
  const axis = { x: Math.cos(angle), y: Math.sin(angle) };
  const cross = { x: -axis.y, y: axis.x };
  const along = points.map((point) => point.x * axis.x + point.y * axis.y);
  const across = points.map((point) => point.x * cross.x + point.y * cross.y);
  return { axis, cross, minAlong: Math.min(...along), maxAlong: Math.max(...along), minAcross: Math.min(...across), maxAcross: Math.max(...across) };
}

function framePoint(frame, along, across) {
  return { x: frame.axis.x * along + frame.cross.x * across, y: frame.axis.y * along + frame.cross.y * across };
}

function chooseCase(report, styleKey) {
  const candidates = report.examples.filter((item) => item.generated_buildings > 0 && item.review_boundary_wgs84?.length >= 4);
  const composite = candidates.filter((item) => item.method?.startsWith("composite-block"));
  const manageable = composite.filter((item) => (item.template_ids?.length ?? 0) >= 2 && (item.template_ids?.length ?? 0) <= 12);
  if (manageable.length) return [...manageable].sort((a, b) => b.generated_buildings - a.generated_buildings)[0];
  if (composite.length) return [...composite].sort((a, b) => b.generated_buildings - a.generated_buildings)[0];
  const matched = candidates.filter((item) => item.method === "matched-block").sort((a, b) => b.generated_buildings - a.generated_buildings);
  return matched[0] ?? candidates.sort((a, b) => b.generated_buildings - a.generated_buildings)[0];
}

async function loadStyle(style) {
  const report = JSON.parse(await fs.readFile(path.join(root, style.report), "utf8"));
  const examples = JSON.parse(gunzipSync(await fs.readFile(path.join(root, style.examples))).toString("utf8"));
  const pack = JSON.parse(gunzipSync(await fs.readFile(path.join(root, style.templates))).toString("utf8"));
  const blockByOsmId = new Map();
  for (const block of pack.templates) for (const building of block.buildings) blockByOsmId.set(String(building.osm_id), block.id);
  const selected = chooseCase(report, style.key);
  const generated = examples.features.filter((feature) => feature.properties?._provenance === "procedural" && feature.properties?._target_block_id === selected.id);
  const local = toLocalFactory(selected.review_boundary_wgs84);
  const boundary = selected.review_boundary_wgs84.map(local);
  const boundaryPoints = boundary.slice(0, -1);
  const minX = Math.min(...boundaryPoints.map((point) => point.x));
  const maxX = Math.max(...boundaryPoints.map((point) => point.x));
  const minY = Math.min(...boundaryPoints.map((point) => point.y));
  const maxY = Math.max(...boundaryPoints.map((point) => point.y));
  const margin = 32;
  const roads = examples.features.filter((feature) => feature.properties?._area_id === selected.area_id && feature.properties?._feature_kind === "context" && feature.properties?.highway)
    .flatMap((feature) => lines(feature).map((line) => line.map(local)))
    .filter((line) => line.some((point) => point.x >= minX - margin && point.x <= maxX + margin && point.y >= minY - margin && point.y <= maxY + margin));
  const boundaryTemplateIds = selected.template_ids?.length ? selected.template_ids : [];
  const templateIds = [...boundaryTemplateIds];
  // Internal-lane frontage can legitimately introduce an additional source
  // template that is not one of the boundary fragments. Include it in the
  // legend and palette instead of silently assigning it the first color.
  for (const feature of generated) {
    const boundaryTemplate = feature.properties?._boundary_fragment?.templateId;
    const sourceTemplate = blockByOsmId.get(String(feature.properties?._template_osm_id));
    const actualTemplate = boundaryTemplate ?? sourceTemplate;
    if (actualTemplate && !templateIds.includes(actualTemplate)) templateIds.push(actualTemplate);
  }
  const templateIndex = new Map(templateIds.map((id, index) => [id, index]));
  const frame = principalFrame(boundaryPoints);
  const compositeParts = boundaryTemplateIds.length >= 2 && selected.method?.startsWith("composite-block") ? boundaryTemplateIds.length : 1;
  const parts = Math.min(5, Math.max(compositeParts, templateIds.length));
  const classified = generated.map((feature) => {
    const polygon = rings(feature)[0]?.map(local) ?? [];
    const center = average(polygon.slice(0, -1));
    const sourceTemplate = blockByOsmId.get(String(feature.properties?._template_osm_id));
    const boundaryTemplate = feature.properties?._boundary_fragment?.templateId;
    // Use the provenance recorded on each generated building. The previous
    // axis-position fallback was only a visual approximation and could color
    // a building as if it came from a different source face.
    const index = templateIndex.has(boundaryTemplate)
      ? templateIndex.get(boundaryTemplate)
      : (templateIndex.has(sourceTemplate) ? templateIndex.get(sourceTemplate) : 0);
    return { feature, polygon, index: index % parts };
  });
  return { style, report, selected, boundary, roads, classified, frame, parts, compositeParts, boundaryTemplateIds, templateIds, world: { minX, maxX, minY, maxY } };
}

function transformFactory(model, panel) {
  const { minX, maxX, minY, maxY } = model.world;
  const width = maxX - minX;
  const height = maxY - minY;
  const scale = Math.min((panel.width - 36) / Math.max(1, width), (panel.height - 80) / Math.max(1, height), 3.5);
  const offsetX = panel.x + (panel.width - width * scale) / 2;
  const offsetY = panel.y + 54 + (panel.height - 76 - height * scale) / 2;
  return (point) => ({ x: offsetX + (point.x - minX) * scale, y: offsetY + (maxY - point.y) * scale });
}

function pathFor(points, map) {
  return points.map((point, index) => { const mapped = map(point); return `${index ? "L" : "M"}${mapped.x.toFixed(2)} ${mapped.y.toFixed(2)}`; }).join(" ");
}

function polygonFor(points, map) {
  return points.map((point) => { const mapped = map(point); return `${mapped.x.toFixed(2)},${mapped.y.toFixed(2)}`; }).join(" ");
}

function renderPanel(model, panel) {
  const map = transformFactory(model, panel);
  const { selected, style, boundary, roads, classified, frame, parts, compositeParts, boundaryTemplateIds, templateIds } = model;
  const outline = polygonFor(boundary, map);
  const roadMarkup = roads.map((line) => `<path d="${pathFor(line, map)}" fill="none" stroke="#c8c7c4" stroke-width="8" stroke-linecap="round"/><path d="${pathFor(line, map)}" fill="none" stroke="#f7f6f2" stroke-width="5.5" stroke-linecap="round"/>`).join("");
  const buildings = classified.map(({ polygon, index }) => `<polygon points="${polygonFor(polygon, map)}" fill="${palettes[index % palettes.length]}" fill-opacity="0.78" stroke="#665d58" stroke-width="0.65"/>`).join("");
  const legends = Array.from({ length: parts }, (_, index) => {
    const label = compositeParts > 1 ? `源模板 ${index + 1}` : "单模板";
    const id = templateIds[index] ?? templateIds[0] ?? "无模板 ID";
    const shortId = id.length > 25 ? `${id.slice(0, 22)}…` : id;
    const x = panel.x + 16 + index * 158;
    return `<rect x="${x}" y="${panel.y + panel.height - 27}" width="12" height="12" rx="2" fill="${palettes[index]}"/><text x="${x + 17}" y="${panel.y + panel.height - 17}" class="legend">${escapeXml(label)} · ${escapeXml(shortId)}</text>`;
  }).join("");
  const mode = compositeParts > 1 ? `按目标边界片段拼接：${boundaryTemplateIds.length} 个真实模板片段（颜色按实际源模板）` : `单模板匹配：${selected.method}`;
  const clipId = `clip-${style.key}`;
  const clippedGeometry = `${roadMarkup}<polygon points="${outline}" fill="none" stroke="#6d655f" stroke-width="1.3" stroke-dasharray="6 4"/>${buildings}`;
  return `<g><defs><clipPath id="${clipId}"><rect x="${panel.x}" y="${panel.y}" width="${panel.width}" height="${panel.height}" rx="12"/></clipPath></defs><rect x="${panel.x}" y="${panel.y}" width="${panel.width}" height="${panel.height}" rx="12" fill="#fffefa" stroke="#d9d3ca"/><g clip-path="url(#${clipId})">${clippedGeometry}</g><text x="${panel.x + 16}" y="${panel.y + 25}" class="title">${escapeXml(style.title)}</text><text x="${panel.x + 16}" y="${panel.y + 43}" class="subtitle">${escapeXml(mode)} · ${selected.generated_buildings} 栋生成建筑 · ${Math.round(selected.block_area_m2).toLocaleString()} m²</text>${legends}</g>`;
}

const models = await Promise.all(styles.map(loadStyle));
const panelWidth = 590;
const panelHeight = 420;
const panels = models.map((model, index) => ({ x: 20 + (index % 2) * (panelWidth + 20), y: 66 + Math.floor(index / 2) * (panelHeight + 20), width: panelWidth, height: panelHeight }));
const panelMarkup = models.map((model, index) => renderPanel(model, panels[index])).join("");
const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1240" height="950" viewBox="0 0 1240 950">
<style>
  .title{font:700 20px "Segoe UI",Arial,sans-serif;fill:#302c29}
  .subtitle{font:12px "Segoe UI",Arial,sans-serif;fill:#6d655f}
  .legend{font:11px "Segoe UI",Arial,sans-serif;fill:#514b46}
  .note{font:13px "Segoe UI",Arial,sans-serif;fill:#544d47}
</style>
<rect width="1240" height="950" fill="#f4f1eb"/>
<text x="20" y="28" class="title">四种风格的模板生成示意</text>
<text x="20" y="49" class="note">颜色按每栋生成建筑实际记录的源模板 ID 着色；虚线为目标街区边界，浅色道路为当前示例中的 OSM 道路上下文。</text>
${panelMarkup}
<text x="20" y="930" class="note">颜色只表示建筑实际采用的源模板，不代表人为划出的矩形分区；纯边界对比请查看 boundary-comparison-four-styles.svg。</text>
</svg>`;
await fs.mkdir(path.dirname(outputPath), { recursive: true });
await fs.writeFile(outputPath, svg);
const summary = { outputPath, cases: models.map((model) => ({ style: model.style.key, target: model.selected.id, area: model.selected.area_id, method: model.selected.method, blockAreaM2: model.selected.block_area_m2, generated: model.selected.generated_buildings, parts: model.parts, templates: model.templateIds })) };
await fs.writeFile(summaryPath, `${JSON.stringify(summary, null, 2)}\n`);
console.log(JSON.stringify({ ...summary, summaryPath }, null, 2));

