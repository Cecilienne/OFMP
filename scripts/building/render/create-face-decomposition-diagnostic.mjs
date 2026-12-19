import fs from "node:fs/promises";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { bounds, distance, polygonArea, polygonCentroid, project, registerRings, rotateScale, segmentTransform, pointInRing } from "../../../src/building/src/geometry.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../src/building");
const outputPath = path.join(root, "output", "qa", "diagnostics", "face-decomposition-diagnostic.svg");
const summaryPath = path.join(root, "output", "qa", "diagnostics", "face-decomposition-diagnostic.json");

// The diagnostic follows the runtime report. It does not run an independent
// face-splitting algorithm: every colored piece below comes from one
// boundary_fragments entry and the complete source buildings owned by that
// source window.
const cases = [
  { style: "japan", title: "日本住宅", report: "process/qa/build/japan/cleanup-report.json", templates: "process/qa/build/japan/templates-v1.json.gz", target: "tokyo-suginami-5cb19da8" },
  { style: "europe", title: "欧洲住宅", report: "process/qa/build/europe/cleanup-report.json", templates: "process/qa/build/europe/templates-v1.json.gz", target: "europe-hamburg-eimsbuettel-2dc54c28" },
  { style: "north-america", title: "北美住宅", report: "process/qa/build/north-america/cleanup-report.json", templates: "process/qa/build/north-america/templates-v1.json.gz", target: "northamerica-minneapolis-northeast-f4f492a7" },
  { style: "china", title: "中国住宅", report: "process/qa/build/china/cleanup-report.json", templates: "process/qa/build/china/templates-v1.json.gz", target: "china-shanghai-jing-an-9a455453" },
];
const palette = ["#d97745", "#4d8cc9", "#58a879", "#b86bad", "#d19a3a", "#7657a8"];

function escapeXml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[character]));
}
function ringBounds(ring) { return bounds(ring.slice(0, -1)); }
function ringFromTemplate(template) { return template.ring_dm.map(([x, y]) => ({ x: x / 10, y: y / 10 })); }
function buildingRing(building) { return building.ring ?? building.ring_dm.map(([x, y]) => ({ x: x / 10, y: y / 10 })); }
function mapToBox(ring, box, padding = 20) {
  const source = ringBounds(ring); const width = Math.max(1, source.maxX - source.minX); const height = Math.max(1, source.maxY - source.minY);
  const scale = Math.min((box.width - padding * 2) / width, (box.height - padding * 2) / height);
  const offsetX = box.x + (box.width - width * scale) / 2; const offsetY = box.y + (box.height - height * scale) / 2;
  return (point) => ({ x: offsetX + (point.x - source.minX) * scale, y: offsetY + (source.maxY - point.y) * scale });
}
function pathFor(points, map) { return points.map((point, index) => { const p = map(point); return `${index ? "L" : "M"}${p.x.toFixed(2)} ${p.y.toFixed(2)}`; }).join(" "); }
function polygonFor(points, map) { return points.map((point) => { const p = map(point); return `${p.x.toFixed(2)},${p.y.toFixed(2)}`; }).join(" "); }
function edgeList(ring) { return ring.slice(0, -1).map((start, index) => ({ index, start, end: ring[index + 1], length: distance(start, ring[index + 1]) })).filter((edge) => edge.length >= 3); }
function pointAlong(edge, d) { const t = Math.max(0, Math.min(1, d / Math.max(0.001, edge.length))); return { x: edge.start.x + (edge.end.x - edge.start.x) * t, y: edge.start.y + (edge.end.y - edge.start.y) * t }; }
function sourceWindow(template, fragment) {
  const ring = ringFromTemplate(template); const edge = edgeList(ring).find((item) => item.index === fragment.frontageEdgeIndex);
  if (!edge) return null;
  const startDistance = Number(fragment.sourceStartDistance ?? 0); const endDistance = Number(fragment.sourceEndDistance ?? edge.length);
  const start = pointAlong(edge, startDistance); const end = pointAlong(edge, endDistance);
  const centroid = polygonCentroid(ring); const dx = edge.end.x - edge.start.x; const dy = edge.end.y - edge.start.y; const length = Math.max(0.001, edge.length);
  const side = dx * (centroid.y - edge.start.y) - dy * (centroid.x - edge.start.x); const sign = side >= 0 ? 1 : -1;
  const inward = { x: -dy / length * sign, y: dx / length * sign };
  const sourceBounds = ringBounds(ring); const sourceSpan = Math.max(1, Math.min(sourceBounds.maxX - sourceBounds.minX, sourceBounds.maxY - sourceBounds.minY)); const depthLimit = Math.max(34, Math.min(90, sourceSpan * 0.72));
  const depth = Math.min(depthLimit, Math.max(12, edge.length * 0.30));
  const strip = [start, end, { x: end.x + inward.x * depth, y: end.y + inward.y * depth }, { x: start.x + inward.x * depth, y: start.y + inward.y * depth }, start];
  const buildings = (template.buildings ?? []).filter((building) => {
    const ringPoints = buildingRing(building); const projections = ringPoints.map((point) => ((point.x - edge.start.x) * (edge.end.x - edge.start.x) + (point.y - edge.start.y) * (edge.end.y - edge.start.y)) / (length * length) * length);
    const depths = ringPoints.map((point) => (dx * (point.y - edge.start.y) - dy * (point.x - edge.start.x)) / length * sign);
    const margin = Math.max(0.2, (endDistance - startDistance) * 0.015);
    return Math.min(...projections) >= startDistance + margin - 1e-6 && Math.max(...projections) <= endDistance - margin + 1e-6 && Math.min(...depths) >= 0.4 - 1e-6 && Math.max(...depths) <= depthLimit + 1e-6;
  });
  return { ring, edge, start, end, strip, buildings };
}
function mapWholeSource(sourceRing, targetRing) {
  const sourceCenter = polygonCentroid(sourceRing); const targetCenter = polygonCentroid(targetRing); const scale = Math.sqrt(polygonArea(targetRing) / Math.max(1, polygonArea(sourceRing))); const registration = registerRings(sourceRing, targetRing, scale);
  return { ring: sourceRing.map((point) => { const moved = rotateScale({ x: point.x - sourceCenter.x, y: point.y - sourceCenter.y }, scale, registration.angle); return { x: targetCenter.x + moved.x, y: targetCenter.y + moved.y }; }), map: (point) => { const moved = rotateScale({ x: point.x - sourceCenter.x, y: point.y - sourceCenter.y }, scale, registration.angle); return { x: targetCenter.x + moved.x, y: targetCenter.y + moved.y }; }, rms: registration.rms };
}
function projectRoads(extract, targetRing, origin, deadEnds) {
  const lines = [];
  for (const element of extract.elements ?? []) {
    if (!element.tags?.highway || !element.geometry || element.geometry.length < 2) continue;
    const points = element.geometry.map((point) => project(point.lon, point.lat, origin));
    for (let index = 0; index < points.length - 1; index += 1) {
      const segment = [points[index], points[index + 1]]; const midpoint = { x: (segment[0].x + segment[1].x) / 2, y: (segment[0].y + segment[1].y) / 2 };
      if (pointInRing(midpoint, targetRing) || pointInRing(segment[0], targetRing) || pointInRing(segment[1], targetRing)) lines.push({ points: segment, deadEnd: deadEnds.has(element.id), highway: element.tags.highway });
    }
  }
  return lines;
}
async function loadCase(item) {
  const report = JSON.parse(await fs.readFile(path.join(root, item.report), "utf8")); const selected = report.examples.find((example) => example.id === item.target); if (!selected) throw new Error(`${item.style}: target not found: ${item.target}`);
  const area = report.areas.find((entry) => entry.id === selected.area_id); const origin = { lat: (area.boundingBox[0] + area.boundingBox[2]) / 2, lon: (area.boundingBox[1] + area.boundingBox[3]) / 2 }; const targetRing = selected.review_boundary_wgs84.map(([lon, lat]) => project(lon, lat, origin));
  const extract = JSON.parse(gunzipSync(await fs.readFile(path.join(root, "process/source", `${selected.area_id}.json.gz`))).toString("utf8")); const deadEnds = new Set(selected.review_dead_end_way_ids ?? []); const roads = projectRoads(extract, targetRing, origin, deadEnds); const pack = JSON.parse(gunzipSync(await fs.readFile(path.join(root, item.templates))).toString("utf8")); const templateMap = new Map(pack.templates.map((template) => [template.id, template]));
  const fragments = selected.method?.startsWith("composite-block")
    ? (selected.boundary_fragments ?? []).filter((fragment) => fragment.matched && fragment.templateId && fragment.targetStart && fragment.targetEnd)
    : [];
  const usedIds = selected.method?.startsWith("matched-block")
    ? (selected.template_ids ?? []).slice(0, 1)
    : [...new Set((selected.template_ids ?? []).concat(fragments.map((fragment) => fragment.templateId)))];
  const pieces = fragments.map((fragment) => { const template = templateMap.get(fragment.templateId); const window = template && sourceWindow(template, fragment); if (!template || !window) return null; const mapped = (point) => segmentTransform(point, window.start, window.end, fragment.targetStart, fragment.targetEnd); return { fragment, template, window, mapped, mappedStrip: window.strip.map(mapped), mappedBuildings: window.buildings.map((building) => buildingRing(building).map(mapped)) }; }).filter(Boolean);
  const directTemplate = selected.method?.startsWith("matched-block") && usedIds.length ? templateMap.get(usedIds[0]) : null; const direct = directTemplate ? mapWholeSource(ringFromTemplate(directTemplate), targetRing) : null;
  return { ...item, selected, area, targetRing, roads, pieces, direct, directTemplate, templates: usedIds.map((id) => templateMap.get(id)).filter(Boolean) };
}
function renderCase(model, panel, index) {
  const left = { x: panel.x + 12, y: panel.y + 50, width: panel.width * 0.53 - 18, height: panel.height - 66 }; const right = { x: panel.x + panel.width * 0.53 + 8, y: panel.y + 50, width: panel.width * 0.47 - 20, height: panel.height - 66 }; const map = mapToBox(model.targetRing, left, 22); const colors = model.templates.map((_, sourceIndex) => palette[(index + sourceIndex) % palette.length]); const colorById = new Map(model.templates.map((template, sourceIndex) => [template.id, colors[sourceIndex]]));
  const base = `<polygon points="${polygonFor(model.targetRing, map)}" fill="#f7f4ef" stroke="#3d3935" stroke-width="2.3"/>`; const roads = model.roads.map((line) => `<path d="${pathFor(line.points, map)}" fill="none" stroke="${line.deadEnd ? "#df6f35" : "#99938c"}" stroke-opacity="${line.deadEnd ? 0.95 : 0.62}" stroke-width="${line.deadEnd ? 2.8 : 1.7}" stroke-linecap="round"/>`).join("");
  let overlays = ""; if (model.direct) { const color = colors[0] ?? palette[index]; overlays += `<polygon points="${polygonFor(model.direct.ring, map)}" fill="${color}" fill-opacity="0.20" stroke="${color}" stroke-width="2" stroke-dasharray="7 4"/>`; for (const building of model.directTemplate.buildings ?? []) overlays += `<polygon points="${polygonFor(buildingRing(building).map(model.direct.map), map)}" fill="${color}" fill-opacity="0.15" stroke="${color}" stroke-opacity="0.65" stroke-width="0.7"/>`; } else { for (const piece of model.pieces) { const color = colorById.get(piece.template.id) ?? palette[index]; overlays += `<polygon points="${polygonFor(piece.mappedStrip, map)}" fill="${color}" fill-opacity="0.25" stroke="${color}" stroke-width="2" stroke-dasharray="6 3"/>`; for (const ring of piece.mappedBuildings) overlays += `<polygon points="${polygonFor(ring, map)}" fill="${color}" fill-opacity="0.18" stroke="${color}" stroke-opacity="0.78" stroke-width="0.8"/>`; } }
  const sourceCards = model.templates.map((template, sourceIndex) => { const cardHeight = Math.max(110, (right.height - 18) / Math.max(1, model.templates.length) - 8); const card = { x: right.x + 8, y: right.y + 8 + sourceIndex * (cardHeight + 8), width: right.width - 16, height: cardHeight }; const sourceRing = ringFromTemplate(template); const sourceMap = mapToBox(sourceRing, { ...card, y: card.y + 10, height: card.height - 18 }, 12); const color = colors[sourceIndex] ?? palette[index]; const sourceBuildings = (template.buildings ?? []).map((building) => `<polygon points="${polygonFor(buildingRing(building), sourceMap)}" fill="${color}" fill-opacity="0.13" stroke="${color}" stroke-opacity="0.60" stroke-width="0.65"/>`).join(""); const highlights = model.pieces.filter((piece) => piece.template.id === template.id).map((piece) => `<path d="${pathFor([piece.window.start, piece.window.end], sourceMap)}" fill="none" stroke="${color}" stroke-width="3"/>`).join(""); return `<rect x="${card.x}" y="${card.y}" width="${card.width}" height="${card.height}" rx="7" fill="#fbfaf7" stroke="#d9d3ca"/><text x="${card.x + 9}" y="${card.y + 16}" class="tiny"><tspan fill="${color}" font-weight="700">源 ${sourceIndex + 1}</tspan><tspan> ${escapeXml(template.id)} · ${template.buildings.length} 栋</tspan></text><polygon points="${polygonFor(sourceRing, sourceMap)}" fill="${color}" fill-opacity="0.07" stroke="${color}" stroke-width="1.3"/>${sourceBuildings}${highlights}`; }).join("");
  const subtitle = `${model.selected.id} · ${Math.round(model.selected.block_area_m2).toLocaleString()} m² · ${model.selected.method} · ${model.direct ? "整块源面" : `${model.pieces.length} 个真实源片段`}`; return `<g><rect x="${panel.x}" y="${panel.y}" width="${panel.width}" height="${panel.height}" rx="12" fill="#fdfbf7" stroke="#d9d3ca"/><text x="${panel.x + 14}" y="${panel.y + 24}" class="title">${escapeXml(model.title)}</text><text x="${panel.x + 14}" y="${panel.y + 41}" class="subtitle">${escapeXml(subtitle)}</text><rect x="${left.x}" y="${left.y}" width="${left.width}" height="${left.height}" rx="8" fill="#fffefa" stroke="#e1dcd5"/><text x="${left.x + 10}" y="${left.y + 18}" class="panelTitle">目标面 + 内部道路 + 源面叠加</text>${base}${overlays}${roads}<text x="${left.x + 10}" y="${left.y + left.height - 28}" class="small">彩色半透明面：真实源片段变换后的位置；彩色小面：该片段中的全部源建筑；橙线：盲肠道</text><text x="${left.x + 10}" y="${left.y + left.height - 12}" class="small">${model.roads.length} 条内部道路，${model.roads.filter((line) => line.deadEnd).length} 条盲肠道；源片段不删楼</text><rect x="${right.x}" y="${right.y}" width="${right.width}" height="${right.height}" rx="8" fill="#fffefa" stroke="#e1dcd5"/><text x="${right.x + 10}" y="${right.y + 18}" class="panelTitle">对应源街区原始面与建筑</text>${sourceCards}</g>`;
}
const models = await Promise.all(cases.map(loadCase)); const panelWidth = 700; const panelHeight = 560; const panels = models.map((_, index) => ({ x: 20 + (index % 2) * (panelWidth + 20), y: 70 + Math.floor(index / 2) * (panelHeight + 22), width: panelWidth, height: panelHeight })); const svg = `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="1460" height="1230" viewBox="0 0 1460 1230"><style>.title{font:700 20px "Segoe UI",Arial,sans-serif;fill:#302c29}.panelTitle{font:700 13px "Segoe UI",Arial,sans-serif;fill:#403a35}.subtitle{font:12px "Segoe UI",Arial,sans-serif;fill:#6d655f}.small{font:11px "Segoe UI",Arial,sans-serif;fill:#5f5750}.tiny{font:10px "Segoe UI",Arial,sans-serif;fill:#625b54}.note{font:13px "Segoe UI",Arial,sans-serif;fill:#544d47}</style><rect width="100%" height="100%" fill="#f4f1eb"/><text x="20" y="28" class="title">当前源片段拼图诊断</text><text x="20" y="50" class="note">左侧只绘制空白目标面、内部道路和运行时实际使用的完整源片段；右侧是同一源街区的原始面。每个彩色面都对应 report.boundary_fragments 中的一段，源片段内的建筑全部保留，只有整体等比例变换。</text>${models.map((model, index) => renderCase(model, panels[index], index)).join("")}<text x="20" y="1208" class="note">目标面没有读取原始建筑；匹配失败时不生成合成房屋。显示中的缩放仅用于版面排版。</text></svg>`; await fs.mkdir(path.dirname(outputPath), { recursive: true });
await fs.writeFile(outputPath, svg); await fs.writeFile(summaryPath, `${JSON.stringify({ outputPath, cases: models.map((model) => ({ style: model.style, target: model.selected.id, method: model.selected.method, sourceTemplates: model.templates.map((template) => template.id), sourcePieces: model.pieces.map((piece) => ({ templateId: piece.template.id, sourceEdge: piece.fragment.frontageEdgeIndex, sourceStartDistance: piece.fragment.sourceStartDistance, sourceEndDistance: piece.fragment.sourceEndDistance, accepted: piece.fragment.accepted, buildings: piece.window.buildings.length })), roads: model.roads.length, deadEnds: model.roads.filter((line) => line.deadEnd).length })) }, null, 2)}\n`); console.log(JSON.stringify({ outputPath, summaryPath }, null, 2));

