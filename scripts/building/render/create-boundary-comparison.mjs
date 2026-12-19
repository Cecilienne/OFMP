import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../src/building");
const outputPath = path.join(root, "output", "qa", "diagnostics", "boundary-comparison-four-styles.svg");
const summaryPath = path.join(root, "output", "qa", "diagnostics", "boundary-comparison-four-styles.json");
const styles = [
  { key: "japan", title: "日本", color: "#d97745", report: "process/qa/build/japan/cleanup-report.json", templates: "process/qa/build/japan/templates-v1.json.gz" },
  { key: "europe", title: "欧洲", color: "#4d8cc9", report: "process/qa/build/europe/cleanup-report.json", templates: "process/qa/build/europe/templates-v1.json.gz" },
  { key: "north-america", title: "北美", color: "#3b9a76", report: "process/qa/build/north-america/cleanup-report.json", templates: "process/qa/build/north-america/templates-v1.json.gz" },
  { key: "china", title: "中国", color: "#b34f8c", report: "process/qa/build/china/cleanup-report.json", templates: "process/qa/build/china/templates-v1.json.gz" },
];
const palette = ["#d97745", "#4d8cc9", "#58a879", "#b86bad", "#d19a3a", "#7657a8"];

function escapeXml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[character]));
}

function average(points) {
  return { x: points.reduce((sum, point) => sum + point.x, 0) / Math.max(1, points.length), y: points.reduce((sum, point) => sum + point.y, 0) / Math.max(1, points.length) };
}

function localFactory(boundary, bbox = null) {
  const center = bbox
    ? { lon: (bbox[1] + bbox[3]) / 2, lat: (bbox[0] + bbox[2]) / 2 }
    : { lon: boundary.reduce((sum, point) => sum + point[0], 0) / boundary.length, lat: boundary.reduce((sum, point) => sum + point[1], 0) / boundary.length };
  const cosLat = Math.cos(center.lat * Math.PI / 180);
  // Keep this identical to src/geometry.mjs::project so the stored fragment
  // endpoints and the report's WGS84 boundary land in the same local frame.
  return ([lon, lat]) => ({ x: (lon - center.lon) * 111_320 * cosLat, y: (lat - center.lat) * 110_574 });
}

function bounds(points) {
  return {
    minX: Math.min(...points.map((point) => point.x)),
    maxX: Math.max(...points.map((point) => point.x)),
    minY: Math.min(...points.map((point) => point.y)),
    maxY: Math.max(...points.map((point) => point.y)),
  };
}

function ringBounds(ring) {
  return bounds(ring.slice(0, -1));
}

function mapToBox(ring, box, padding = 16) {
  const source = ringBounds(ring);
  const width = Math.max(1, source.maxX - source.minX);
  const height = Math.max(1, source.maxY - source.minY);
  const scale = Math.min((box.width - padding * 2) / width, (box.height - padding * 2) / height);
  const offsetX = box.x + (box.width - width * scale) / 2;
  const offsetY = box.y + (box.height - height * scale) / 2;
  return (point) => ({ x: offsetX + (point.x - source.minX) * scale, y: offsetY + (source.maxY - point.y) * scale });
}

function pathFor(points, map) {
  return points.map((point, index) => { const mapped = map(point); return `${index ? "L" : "M"}${mapped.x.toFixed(2)} ${mapped.y.toFixed(2)}`; }).join(" ");
}

function polygonFor(points, map) {
  return points.map((point) => { const mapped = map(point); return `${mapped.x.toFixed(2)},${mapped.y.toFixed(2)}`; }).join(" ");
}

function chooseCase(report, styleKey) {
  const candidates = report.examples.filter((item) => item.generated_buildings > 0 && item.review_boundary_wgs84?.length >= 4);
  if (styleKey === "europe" || styleKey === "north-america") {
    const direct = candidates.filter((item) => item.method?.startsWith("matched-block") && item.direct_route_selected && (item.template_ids?.length ?? 0) === 1);
    if (direct.length) {
      return [...direct].sort((a, b) => (b.direct_route_probability ?? 0) - (a.direct_route_probability ?? 0) || (a.review_rectangularity ?? 1) - (b.review_rectangularity ?? 1))[0];
    }
  }
  const composite = candidates.filter((item) => item.method?.startsWith("composite-block"));
  // Prefer a composite sample that remains legible in the explanatory figure:
  // every source face is shown, while the generator itself still supports an
  // arbitrary number of source blocks. A direct target is used only when no
  // manageable composite sample exists for that style.
  const manageable = composite.filter((item) => (item.template_ids?.length ?? 0) >= 2 && (item.template_ids?.length ?? 0) <= 12);
  const pool = manageable.length ? manageable : composite;
  const coverageOf = (item) => {
    const fragments = item.boundary_fragments ?? [];
    const total = fragments.reduce((sum, fragment) => sum + (fragment.targetLength ?? 0), 0);
    const matched = fragments.filter((fragment) => fragment.matched).reduce((sum, fragment) => sum + (fragment.targetLength ?? 0), 0);
    return total > 0 ? matched / total : 0;
  };
  if (pool.length) return [...pool].sort((a, b) => (coverageOf(b) - coverageOf(a)) || ((b.boundary_anchor?.anomalyScore ?? 0) - (a.boundary_anchor?.anomalyScore ?? 0)) || ((a.template_ids?.length ?? 0) - (b.template_ids?.length ?? 0)))[0];
  return candidates.sort((a, b) => (b.boundary_anchor?.anomalyScore ?? 0) - (a.boundary_anchor?.anomalyScore ?? 0))[0];
}

function sourceEdges(template) {
  const ring = template.ring_dm.map(([x, y]) => ({ x: x / 10, y: y / 10 }));
  return { ring, edges: ring.slice(0, -1).map((start, index) => ({ start, end: ring[index + 1], index })) };
}

function shortenId(id) {
  return id.length > 31 ? `${id.slice(0, 28)}…` : id;
}

async function loadModel(style) {
  const report = JSON.parse(await fs.readFile(path.join(root, style.report), "utf8"));
  const pack = JSON.parse(gunzipSync(await fs.readFile(path.join(root, style.templates))).toString("utf8"));
  const selected = chooseCase(report, style.key);
  const sourceArea = report.areas.find((area) => area.id === selected.area_id);
  const targetMap = localFactory(selected.review_boundary_wgs84, sourceArea?.boundingBox ?? null);
  const targetRing = selected.review_boundary_wgs84.map(targetMap);
  const templateMap = new Map(pack.templates.map((template) => [template.id, template]));
  const fragments = selected.method?.startsWith("composite-block") ? (selected.boundary_fragments ?? []) : [];
  const frequencies = new Map();
  for (const fragment of fragments.filter((item) => item.matched && item.templateId)) frequencies.set(fragment.templateId, (frequencies.get(fragment.templateId) ?? 0) + 1);
  const orderedTemplateIds = [...frequencies.keys()].sort((a, b) => (frequencies.get(b) - frequencies.get(a)) || a.localeCompare(b));
  for (const id of selected.template_ids ?? []) if (!orderedTemplateIds.includes(id)) orderedTemplateIds.push(id);
  const anchorId = selected.boundary_anchor?.templateId;
  if (anchorId && orderedTemplateIds.includes(anchorId)) orderedTemplateIds.splice(orderedTemplateIds.indexOf(anchorId), 1), orderedTemplateIds.unshift(anchorId);
  const sourceTemplates = orderedTemplateIds.map((id, index) => ({ id, number: index + 1, color: palette[index % palette.length], template: templateMap.get(id), usedEdges: new Set(fragments.filter((item) => item.templateId === id && item.matched && Number.isInteger(item.frontageEdgeIndex)).map((item) => item.frontageEdgeIndex)) })).filter((item) => item.template);
  const totalLength = fragments.reduce((sum, fragment) => sum + (fragment.targetLength ?? 0), 0);
  const matchedLength = fragments.filter((fragment) => fragment.matched).reduce((sum, fragment) => sum + (fragment.targetLength ?? 0), 0);
  return { style, report, selected, targetRing, fragments, sourceTemplates, lengthCoverage: totalLength > 0 ? matchedLength / totalLength : null };
}

function renderTarget(model, box, index) {
  const map = mapToBox(model.targetRing, box, 28);
  const sourceById = new Map(model.sourceTemplates.map((source) => [source.id, source]));
  const faceMarkup = `<polygon points="${polygonFor(model.targetRing, map)}" fill="#f1eee8" stroke="#57504a" stroke-width="1.5"/>`;
  const targetOutline = `<polygon points="${polygonFor(model.targetRing, map)}" fill="none" stroke="#57504a" stroke-width="1.7"/>`;
  const fragments = model.fragments.map((fragment) => {
    const start = fragment.targetStart;
    const end = fragment.targetEnd;
    if (!start || !end) return "";
    const color = fragment.matched ? (sourceById.get(fragment.templateId)?.color ?? palette[(index + Math.abs(String(fragment.templateId).length)) % palette.length]) : "#aaa39b";
    const opacity = fragment.matched ? 0.95 : 0.55;
    const dash = fragment.matched ? "" : " stroke-dasharray=\"3 3\"";
    return `<path d="${pathFor([start, end], map)}" fill="none" stroke="${color}" stroke-opacity="${opacity}" stroke-width="${fragment.matched ? 4.2 : 2.4}" stroke-linecap="round"${dash}/>`;
  }).join("");
  const labels = [];
  const seenLabels = new Set();
  for (const fragment of model.fragments) {
    if (!fragment.matched || !fragment.templateId || seenLabels.has(fragment.templateId) || !fragment.targetStart || !fragment.targetEnd) continue;
    const source = sourceById.get(fragment.templateId);
    if (!source) continue;
    seenLabels.add(fragment.templateId);
    const midpoint = { x: (fragment.targetStart.x + fragment.targetEnd.x) / 2, y: (fragment.targetStart.y + fragment.targetEnd.y) / 2 };
    const point = map(midpoint);
    labels.push(`<circle cx="${point.x.toFixed(2)}" cy="${point.y.toFixed(2)}" r="8" fill="${source.color}" stroke="#fffefa" stroke-width="2"/><text x="${point.x.toFixed(2)}" y="${(point.y + 4).toFixed(2)}" text-anchor="middle" class="number">${source.number}</text>`);
  }
  const legend = model.sourceTemplates.map((source) => `<text x="${box.x + 12}" y="${box.y + box.height - 50 + source.number * 13}" class="legend"><tspan fill="${source.color}" font-weight="700">${source.number}</tspan><tspan>  ${escapeXml(shortenId(source.id))}</tspan></text>`).join("");
  const anchor = model.selected.boundary_anchor;
  const anchorFragment = anchor ? model.fragments.find((fragment) => fragment.edgeIndex === anchor.edgeIndex && fragment.segmentIndex === anchor.segmentIndex) : null;
  const anchorMarkup = anchorFragment ? (() => {
    const midpoint = { x: (anchorFragment.targetStart.x + anchorFragment.targetEnd.x) / 2, y: (anchorFragment.targetStart.y + anchorFragment.targetEnd.y) / 2 };
    const point = map(midpoint);
    return `<circle cx="${point.x.toFixed(2)}" cy="${point.y.toFixed(2)}" r="7" fill="#fffefa" stroke="#24201d" stroke-width="2"/><text x="${(point.x + 10).toFixed(2)}" y="${(point.y - 10).toFixed(2)}" class="anchor">锚点</text>`;
  })() : "";
  const directNote = model.selected.method?.startsWith("matched-block");
  const faceNote = directNote
      ? "整个目标面直接对应一个源街区面；未进行拆分或边界拼接。"
    : "编号对应右侧源街区面；同一源街区只出现在一段连续目标边界上。";
  const coverageNote = model.lengthCoverage === null ? (directNote ? "一个完整源街区面" : "无边界分段记录") : `${model.fragments.filter((fragment) => fragment.matched).length}/${model.fragments.length} 段匹配，长度覆盖 ${(model.lengthCoverage * 100).toFixed(1)}%`;
  const title = directNote ? "目标街区面（完整模板直用）" : "目标街区面与边界分段";
  return `<rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" rx="10" fill="#fffefa" stroke="#d9d3ca"/><text x="${box.x + 14}" y="${box.y + 22}" class="panelTitle">${title}</text>${faceMarkup}${targetOutline}${fragments}${labels.join("")}${anchorMarkup}<text x="${box.x + 14}" y="${box.y + box.height - 64}" class="small">${faceNote}</text>${legend}<text x="${box.x + 14}" y="${box.y + box.height - 15}" class="small">${coverageNote}</text>`;
}

function renderSources(model, box) {
  const columns = model.sourceTemplates.length > 4 ? 2 : 1;
  const rows = Math.ceil(model.sourceTemplates.length / columns);
  const cardWidth = (box.width - 16 - (columns - 1) * 8) / columns;
  const cardHeight = Math.max(74, (box.height - 42 - (rows - 1) * 8) / Math.max(1, rows));
  const cards = model.sourceTemplates.map((source, index) => {
    const column = index % columns;
    const row = Math.floor(index / columns);
    const card = { x: box.x + 8 + column * (cardWidth + 8), y: box.y + 30 + row * (cardHeight + 8), width: cardWidth, height: cardHeight };
    const { ring, edges } = sourceEdges(source.template);
    const map = mapToBox(ring, { ...card, y: card.y + 14, height: card.height - 14 }, 20);
    const outline = `<polygon points="${polygonFor(ring, map)}" fill="${source.color}" fill-opacity="0.13" stroke="${source.color}" stroke-width="1.8"/>`;
    const highlighted = edges.filter((edge) => source.usedEdges.has(edge.index)).map((edge) => `<path d="${pathFor([edge.start, edge.end], map)}" fill="none" stroke="${source.color}" stroke-width="5" stroke-linecap="round"/>`).join("");
    return `<rect x="${card.x}" y="${card.y}" width="${card.width}" height="${card.height}" rx="7" fill="#f8f5ef" stroke="#e1dcd5"/><circle cx="${card.x + 15}" cy="${card.y + 14}" r="8" fill="${source.color}"/><text x="${card.x + 15}" y="${card.y + 18}" text-anchor="middle" class="number">${source.number}</text><text x="${card.x + 28}" y="${card.y + 17}" class="tiny">${escapeXml(shortenId(source.id))}</text>${outline}${highlighted}`;
  }).join("");
  return `<rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" rx="10" fill="#fffefa" stroke="#d9d3ca"/><text x="${box.x + 14}" y="${box.y + 22}" class="panelTitle">实际源街区面（不含建筑）</text>${cards || `<text x="${box.x + 16}" y="${box.y + 50}" class="small">该样本使用完整模板，没有边界片段记录。</text>`}`;
}

const models = await Promise.all(styles.map(loadModel));
const panelWidth = 700;
const panelHeight = 600;
const panels = models.map((model, index) => ({ x: 20 + (index % 2) * (panelWidth + 20), y: 70 + Math.floor(index / 2) * (panelHeight + 22), width: panelWidth, height: panelHeight }));
const panelMarkup = models.map((model, index) => {
  const panel = panels[index];
  const left = { x: panel.x + 10, y: panel.y + 48, width: 330, height: 518 };
  const right = { x: panel.x + 360, y: panel.y + 48, width: 330, height: 518 };
  const mode = model.selected.method?.startsWith("composite-block") ? `边界锚点动态拼接 · ${model.selected.template_ids.length} 个源街区面 / 上限 ${model.selected.boundary_source_part_limit ?? "?"}` : `完整模板优先 · ${model.selected.method}`;
  return `<g><rect x="${panel.x}" y="${panel.y}" width="${panel.width}" height="${panel.height}" rx="12" fill="#fdfbf7" stroke="#d9d3ca"/><text x="${panel.x + 14}" y="${panel.y + 24}" class="title">${escapeXml(model.style.title)}</text><text x="${panel.x + 14}" y="${panel.y + 41}" class="subtitle">${escapeXml(mode)} · ${escapeXml(model.selected.id)}</text>${renderTarget(model, left, index)}${renderSources(model, right)}</g>`;
}).join("");
const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1460" height="1360" viewBox="0 0 1460 1360">
<style>
  .title{font:700 20px "Segoe UI",Arial,sans-serif;fill:#302c29}
  .panelTitle{font:700 13px "Segoe UI",Arial,sans-serif;fill:#403a35}
  .subtitle{font:12px "Segoe UI",Arial,sans-serif;fill:#6d655f}
  .small{font:11px "Segoe UI",Arial,sans-serif;fill:#5f5750}
  .tiny{font:10px "Segoe UI",Arial,sans-serif;fill:#7a716a}
  .legend{font:10px "Segoe UI",Arial,sans-serif;fill:#5f5750}
  .number{font:700 10px "Segoe UI",Arial,sans-serif;fill:#fffefa}
  .anchor{font:700 11px "Segoe UI",Arial,sans-serif;fill:#24201d}
  .cutLabel{font:700 9px "Segoe UI",Arial,sans-serif;fill:#3f3934;paint-order:stroke;stroke:#fffefa;stroke-width:3px;stroke-linejoin:round}
  .note{font:13px "Segoe UI",Arial,sans-serif;fill:#544d47}
</style>
<rect width="1240" height="900" fill="#f4f1eb"/>
<text x="20" y="28" class="title">目标街区面分解与源街区面对应关系</text>
<text x="20" y="50" class="note">左侧只显示目标街区面及其切分，右侧只显示实际源街区面；颜色和编号一一对应，不读取、不绘制建筑。切分优先沿建筑之间的空隙。</text>
${panelMarkup}
<text x="20" y="1335" class="note">匹配从异常边界锚点开始；完整模板很相似时优先直接使用，边界相似度不足时逐段增加源街区。编号、源街区面、目标片段端点和匹配比例见同名 JSON。</text>
</svg>`;
await fs.mkdir(path.dirname(outputPath), { recursive: true });
await fs.writeFile(outputPath, svg);
const summary = { outputPath, cases: models.map((model) => ({ style: model.style.key, target: model.selected.id, area: model.selected.area_id, method: model.selected.method, boundaryAnchor: model.selected.boundary_anchor ?? null, complexityScore: model.selected.boundary_complexity_score ?? null, sourcePartLimit: model.selected.boundary_source_part_limit ?? null, templateCount: model.selected.template_ids?.length ?? 0, sourceTemplates: model.sourceTemplates.map((source) => ({ id: source.id, number: source.number, frontageEdges: [...source.usedEdges] })), matchedFragments: model.fragments.filter((fragment) => fragment.matched).length, totalFragments: model.fragments.length, lengthCoverage: model.lengthCoverage })) };
await fs.writeFile(summaryPath, `${JSON.stringify(summary, null, 2)}\n`);
console.log(JSON.stringify({ ...summary, summaryPath }, null, 2));

