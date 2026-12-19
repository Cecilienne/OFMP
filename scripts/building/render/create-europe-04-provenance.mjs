import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../src/building");
const buildDir = path.join(root, "process/qa/build/europe");
const targetId = "europe-copenhagen-valby-75c98ce";
const report = JSON.parse(await fs.readFile(path.join(buildDir, "cleanup-report.json"), "utf8"));
const reference = JSON.parse(gunzipSync(await fs.readFile(path.join(buildDir, "reference-v1.geojson.gz"))).toString("utf8"));
const examples = JSON.parse(gunzipSync(await fs.readFile(path.join(buildDir, "examples-v1.geojson.gz"))).toString("utf8"));
const pack = JSON.parse(gunzipSync(await fs.readFile(path.join(buildDir, "templates-v1.json.gz"))).toString("utf8"));
const target = report.examples.find((item) => item.id === targetId);
const templateIds = target?.template_ids ?? [];
const templates = templateIds.map((id) => pack.templates.find((item) => item.id === id)).filter(Boolean);
if (!target || !templates.length) throw new Error("Missing target or selected templates");

function escapeXml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[character]));
}
function polygons(feature) {
  if (feature.geometry?.type === "Polygon") return feature.geometry.coordinates;
  if (feature.geometry?.type === "MultiPolygon") return feature.geometry.coordinates.flatMap((polygon) => polygon);
  return [];
}
function centroid(ring) {
  const points = ring.length > 1 && ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1] ? ring.slice(0, -1) : ring;
  return points.reduce((sum, point) => [sum[0] + point[0], sum[1] + point[1]], [0, 0]).map((value) => value / Math.max(1, points.length));
}
function inRing(point, ring) {
  let inside = false;
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index++) {
    const [xi, yi] = ring[index];
    const [xj, yj] = ring[previous];
    if ((yi > point[1]) !== (yj > point[1]) && point[0] < ((xj - xi) * (point[1] - yi)) / ((yj - yi) || 1e-12) + xi) inside = !inside;
  }
  return inside;
}
const boundary = target.review_boundary_wgs84;
const center = centroid(boundary);
const cosLat = Math.cos(center[1] * Math.PI / 180);
const local = ([lon, lat]) => [(lon - center[0]) * 111320 * cosLat, (lat - center[1]) * 110574];
const original = reference.features.filter((feature) => feature.properties?._area_id === target.area_id
  && feature.properties?._feature_kind === "building"
  && polygons(feature).some((ring) => inRing(centroid(ring), boundary)));
const generated = examples.features.filter((feature) => feature.properties?._target_block_id === targetId && feature.properties?._feature_kind === "building");
const usedIds = new Set(generated.map((feature) => feature.properties?._template_osm_id).filter((value) => value !== undefined));

function fit(points, x, y, width, height) {
  const xs = points.map((point) => point[0]);
  const ys = points.map((point) => point[1]);
  const minX = Math.min(...xs); const maxX = Math.max(...xs);
  const minY = Math.min(...ys); const maxY = Math.max(...ys);
  const pad = 28;
  const scale = Math.min((width - pad * 2) / Math.max(1, maxX - minX), (height - 72 - pad * 2) / Math.max(1, maxY - minY));
  return (point) => ({
    x: x + (width - (maxX - minX) * scale) / 2 + (point[0] - minX) * scale,
    y: y + 52 + (height - 72 - (maxY - minY) * scale) / 2 + (maxY - point[1]) * scale,
  });
}
function polygon(ring, map, fill, stroke, strokeWidth) {
  return "<polygon points=\"" + ring.map((point) => { const mapped = map(point); return mapped.x.toFixed(2) + "," + mapped.y.toFixed(2); }).join(" ") + "\" fill=\"" + fill + "\" stroke=\"" + stroke + "\" stroke-width=\"" + strokeWidth + "\"/>";
}
function targetPanel(x, y, width, height, title, features, fill) {
  const boundaryLocal = boundary.map(local);
  const rings = features.flatMap((feature) => polygons(feature).map((ring) => ring.map(local)));
  const map = fit([].concat(boundaryLocal, rings.flat()), x, y, width, height);
  const boundaryMarkup = polygon(boundaryLocal, map, "#fff4e5", "#c75b23", 1.8).replace("<polygon ", "<polygon stroke-dasharray=\"7 4\" ");
  const buildings = features.flatMap((feature) => polygons(feature).map((ring) => polygon(ring.map(local), map, fill, "#665f57", 0.65))).join("");
  return "<g><rect x=\"" + x + "\" y=\"" + y + "\" width=\"" + width + "\" height=\"" + height + "\" rx=\"8\" fill=\"#fff\" stroke=\"#ddd7ce\"/><text x=\"" + (x + 14) + "\" y=\"" + (y + 25) + "\" class=\"panelTitle\">" + escapeXml(title) + "</text>" + boundaryMarkup + buildings + "</g>";
}
function templatePanel(data, x, y, width, height, index) {
  const rings = [data.ring_dm, ...data.buildings.map((building) => building.ring_dm)];
  const map = fit(rings.flat(), x, y, width, height);
  const used = data.buildings.filter((building) => usedIds.has(building.osm_id)).length;
  const buildings = data.buildings.map((building) => polygon(building.ring_dm, map, usedIds.has(building.osm_id) ? "#aaa49a" : "#e7e2d9", usedIds.has(building.osm_id) ? "#4f4a43" : "#bdb7ad", usedIds.has(building.osm_id) ? 0.85 : 0.55)).join("");
  return "<g><rect x=\"" + x + "\" y=\"" + y + "\" width=\"" + width + "\" height=\"" + height + "\" rx=\"8\" fill=\"#fff\" stroke=\"#ddd7ce\"/><text x=\"" + (x + 14) + "\" y=\"" + (y + 25) + "\" class=\"panelTitle\">B" + index + " 实际源模板 · " + escapeXml(data.city ?? data.id) + "</text><text x=\"" + (x + 14) + "\" y=\"" + (y + 43) + "\" class=\"panelNote\">" + data.buildings.length + " 栋源建筑；本次使用 " + used + " 栋</text>" + polygon(data.ring_dm, map, "#fff4e5", "#c75b23", 1.8) + buildings + "</g>";
}
const width = 1800; const height = 670; const margin = 24; const gap = 14; const panelWidth = (width - margin * 2 - gap * 3) / 4; const panelHeight = 500;
const panels = [targetPanel(margin, 76, panelWidth, panelHeight, "A 原始 Copenhagen 目标面 · " + original.length + " 栋 OSM 建筑", original, "#aaa49a")];
templates.forEach((data, index) => panels.push(templatePanel(data, margin + (panelWidth + gap) * (index + 1), 76, panelWidth, panelHeight, index + 1)));
panels.push(targetPanel(margin + (panelWidth + gap) * 3, 76, panelWidth, panelHeight, "C 生成结果 · " + generated.length + " 栋", generated, "#c8c5be"));
const svg = "<?xml version=\"1.0\" encoding=\"UTF-8\"?><svg xmlns=\"http://www.w3.org/2000/svg\" width=\"" + width + "\" height=\"" + height + "\" viewBox=\"0 0 " + width + " " + height + "\"><style>.title{font:700 24px 'Noto Sans SC',Segoe UI,Arial,sans-serif;fill:#302c29}.note{font:14px 'Noto Sans SC',Segoe UI,Arial,sans-serif;fill:#625b54}.panelTitle{font:700 16px 'Noto Sans SC',Segoe UI,Arial,sans-serif;fill:#3f3934}.panelNote{font:12px 'Noto Sans SC',Segoe UI,Arial,sans-serif;fill:#766e66}.legend{font:13px 'Noto Sans SC',Segoe UI,Arial,sans-serif;fill:#4e4842}</style><rect width=\"100%\" height=\"100%\" fill=\"#f4f1eb\"/><text x=\"" + margin + "\" y=\"29\" class=\"title\">Copenhagen #04：源目标、实际选中模板与生成结果</text><text x=\"" + margin + "\" y=\"51\" class=\"note\">旧版本错误地把 Utrecht 完整模板当作 Copenhagen 的直接匹配；当前版本已拒绝该模板，改为按边界片段使用两个真实源街区。</text>" + panels.join("") + "<rect x=\"" + margin + "\" y=\"603\" width=\"16\" height=\"10\" fill=\"#aaa49a\" stroke=\"#4f4a43\"/><text x=\"" + (margin + 24) + "\" y=\"613\" class=\"legend\">原始或已使用源建筑</text><rect x=\"" + (margin + 180) + "\" y=\"603\" width=\"16\" height=\"10\" fill=\"#e7e2d9\" stroke=\"#bdb7ad\"/><text x=\"" + (margin + 204) + "\" y=\"613\" class=\"legend\">源模板中未被使用的建筑</text><text x=\"" + margin + "\" y=\"641\" class=\"note\">目标面积：" + target.block_area_m2.toLocaleString() + " m²；生成方法：" + target.method + "；源模板：" + templateIds.join(", ") + "；源模板总建筑：" + templates.reduce((sum, data) => sum + data.buildings.length, 0) + "；实际使用：" + usedIds.size + "。</text></svg>";
const outputPath = path.join(root, "output", "qa", "source-cases", "europe-04-provenance.svg");
await fs.mkdir(path.dirname(outputPath), { recursive: true });
await fs.writeFile(outputPath, svg);
console.log(JSON.stringify({ outputPath, targetId, templateIds, originalBuildings: original.length, templateBuildings: templates.reduce((sum, data) => sum + data.buildings.length, 0), generatedBuildings: generated.length, usedTemplateBuildings: usedIds.size }, null, 2));

