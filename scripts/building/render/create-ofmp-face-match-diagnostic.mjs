import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  extractRoadFaces,
  readOfmp,
  readPack,
} from "../../../src/building/src/ofmp-generator.mjs";
import { polygonArea, polygonCentroid } from "../../../src/building/src/geometry.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../src/building");
const qaRoot = path.resolve(process.argv.find((arg) => arg.startsWith("--qa-root="))?.slice(10) ?? path.join(root, "process/qa/ofmp-render/face12"));
const projectPath = path.resolve(root, "../../.tmp-user-pinchen.ofmp");
const faceIndex = Number(process.argv.find((arg) => arg.startsWith("--face-index="))?.slice(13) ?? 12);
const outputPath = path.resolve(process.argv.find((arg) => arg.startsWith("--output="))?.slice(9) ?? path.join(qaRoot, "face-match-diagnostic.svg"));
const summaryPath = outputPath.replace(/\.svg$/i, ".json");
const styles = [
  ["japan", "日本住宅", "#d97745"],
  ["europe", "欧洲住宅", "#4d8cc9"],
  ["north-america", "北美住宅", "#58a879"],
  ["china", "中国住宅", "#b86bad"],
  ["global-mixed-residential", "全球混合住宅", "#d19a3a"],
  ["global-commercial", "全球传统商业", "#9c5a32"],
  ["global-office", "全球高层办公", "#7657a8"],
  ["global-industrial", "全球工业", "#bf5b70"],
];

function escapeXml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&apos;",
  }[character]));
}
function ringBounds(ring) {
  const xs = ring.map((point) => point.x); const ys = ring.map((point) => point.y);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
}
function pointTransform(point, sourceCenter, targetCenter, scale, angle, translation) {
  const dx = point.x - sourceCenter.x; const dy = point.y - sourceCenter.y;
  const cosine = Math.cos(angle); const sine = Math.sin(angle);
  return {
    x: targetCenter.x + scale * (dx * cosine - dy * sine) + translation.x,
    y: targetCenter.y + scale * (dx * sine + dy * cosine) + translation.y,
  };
}
function templateRing(template) {
  return template.ring_dm.map(([x, y]) => ({ x: x / 10, y: y / 10 }));
}
function mapToBox(rings, box, padding = 24) {
  const bounds = rings.reduce((acc, ring) => {
    const current = ringBounds(ring);
    return {
      minX: Math.min(acc.minX, current.minX), maxX: Math.max(acc.maxX, current.maxX),
      minY: Math.min(acc.minY, current.minY), maxY: Math.max(acc.maxY, current.maxY),
    };
  }, { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity });
  const width = Math.max(1, bounds.maxX - bounds.minX); const height = Math.max(1, bounds.maxY - bounds.minY);
  const scale = Math.min((box.width - padding * 2) / width, (box.height - padding * 2) / height);
  const offsetX = box.x + (box.width - width * scale) / 2;
  const offsetY = box.y + (box.height - height * scale) / 2;
  return (point) => ({ x: offsetX + (point.x - bounds.minX) * scale, y: offsetY + (bounds.maxY - point.y) * scale });
}
function polygonPoints(ring, map) {
  return ring.map((point) => { const p = map(point); return `${p.x.toFixed(2)},${p.y.toFixed(2)}`; }).join(" ");
}
function areaRatio(sourceRing, scale, targetRing) {
  return polygonArea(sourceRing) * scale * scale / Math.max(0.01, polygonArea(targetRing));
}

const project = await readOfmp(projectPath);
const extracted = extractRoadFaces(project, { minArea: 2500, maxArea: 8000, minWidth: 8, maxWidth: 500 });
const faces = extracted.faces.filter((face) => ["edge-offset", "road-surface-difference"].includes(face.insetMode) && face.aspect <= 4);
if (!faces[faceIndex]) throw new Error(`face-index ${faceIndex} is unavailable; found ${faces.length} usable faces`);
const targetRing = faces[faceIndex].buildableRing;
const targetCenter = polygonCentroid(targetRing);

const matches = [];
for (const [style, title, color] of styles) {
  let reportText;
  try {
    reportText = await fs.readFile(path.join(qaRoot, `${style}.json`), "utf8");
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
    reportText = await fs.readFile(path.join(qaRoot, `${style}-generated.json`), "utf8");
  }
  const report = JSON.parse(reportText);
  const pack = await readPack(path.join(root, `data/${style}/templates-v1.ogb.br`));
  if (Array.isArray(report.compositeParts) && report.compositeParts.length) {
    matches.push({
      style,
      title,
      color,
      templateIndex: null,
      sourceRing: report.compositeParts.flatMap((part) => part.sourceRing ?? []),
      transformedRing: null,
      compositeParts: report.compositeParts.map((part) => ({
        targetRing: part.targetRing,
        transformedRing: part.sourceRing,
        templateIndex: part.templateIndex,
        scale: part.scale,
        rotationDegrees: part.rotationDegrees,
        areaRatio: areaRatio(part.sourceRing, 1, part.targetRing),
        boundaryPenalty: part.boundaryPenalty,
      })),
      scale: 1,
      rotationDegrees: 0,
      translation: { x: 0, y: 0 },
      areaRatio: report.sourceParcelAreaRatio ?? 1,
      boundaryPenalty: report.boundaryPenalty ?? null,
    });
    continue;
  }
  const template = pack.templates[report.templateIndex];
  if (!template) throw new Error(`${style}: template ${report.templateIndex} not found`);
  const sourceRing = templateRing(template);
  const sourceCenter = polygonCentroid(sourceRing);
  const transformedRing = sourceRing.map((point) => pointTransform(
    point,
    sourceCenter,
    targetCenter,
    report.scale,
    Number(report.rotationDegrees) * Math.PI / 180,
    report.translationM ?? { x: 0, y: 0 },
  ));
  matches.push({ style, title, color, templateIndex: report.templateIndex, sourceRing, transformedRing, scale: report.scale, rotationDegrees: report.rotationDegrees, translation: report.translationM ?? { x: 0, y: 0 }, areaRatio: areaRatio(sourceRing, report.scale, targetRing), boundaryPenalty: report.boundaryPenalty ?? null });
}

const panelWidth = 470; const panelHeight = 350; const panelGap = 16; const columns = 2;
const width = columns * panelWidth + (columns + 1) * panelGap;
const rows = Math.ceil(matches.length / columns); const height = 84 + rows * (panelHeight + panelGap);
const panels = matches.map((match, index) => ({
  match,
  x: panelGap + (index % columns) * (panelWidth + panelGap),
  y: 70 + Math.floor(index / columns) * (panelHeight + panelGap),
}));
const targetArea = polygonArea(targetRing);
const panelMarkup = panels.map(({ match, x, y }) => {
  const box = { x: x + 12, y: y + 44, width: panelWidth - 24, height: panelHeight - 58 };
  const sourceRings = match.compositeParts?.map((part) => part.transformedRing) ?? [match.transformedRing];
  const partTargetRings = match.compositeParts?.map((part) => part.targetRing) ?? [];
  const map = mapToBox([targetRing, ...sourceRings], box);
  const target = polygonPoints(targetRing, map);
  const source = sourceRings.map((ring) => polygonPoints(ring, map)).join(" ");
  const targetParts = partTargetRings.map((ring) => polygonPoints(ring, map));
  const partMarkup = match.compositeParts?.map((part, partIndex) => `<polygon points="${targetParts[partIndex]}" fill="#4b83c5" fill-opacity="0.11" stroke="#2f6098" stroke-width="1.3" stroke-dasharray="3 3"/>`).join("") ?? "";
  return `<g><rect x="${x}" y="${y}" width="${panelWidth}" height="${panelHeight}" rx="10" fill="#fffefa" stroke="#d8d1c8"/>`+
    `<text x="${x + 14}" y="${y + 22}" class="title">${escapeXml(match.title)}</text>`+
    `<text x="${x + 14}" y="${y + 38}" class="subtitle">${match.compositeParts ? `拼接 ${match.compositeParts.length} 个源面` : `源模板 #${match.templateIndex}`} · 面积比 ${(match.areaRatio * 100).toFixed(1)}% · 缩放 ${match.scale.toFixed(3)} · 旋转 ${match.rotationDegrees.toFixed(1)}° · 边界误差 ${match.boundaryPenalty === null ? "—" : match.boundaryPenalty.toFixed(3)}</text>`+
    `<polygon points="${target}" fill="#4b83c5" fill-opacity="0.20" stroke="#2f6098" stroke-width="2.2"/>`+
    partMarkup +
    sourceRings.map((ring) => `<polygon points="${polygonPoints(ring, map)}" fill="${match.color}" fill-opacity="0.33" stroke="${match.color}" stroke-width="2.2" stroke-dasharray="7 4"/>`).join("")+
    `<text x="${x + 22}" y="${y + panelHeight - 26}" class="legend"><tspan fill="#2f6098">蓝色半透明：目标可建面</tspan><tspan dx="12" fill="${match.color}">彩色虚线：实际匹配源面</tspan></text></g>`;
}).join("");
const svg = `<?xml version="1.0" encoding="UTF-8"?>`+
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`+
  `<style>.title{font:700 17px "Segoe UI",Arial,sans-serif;fill:#302c29}.subtitle{font:11px "Segoe UI",Arial,sans-serif;fill:#6a625b}.legend{font:11px "Segoe UI",Arial,sans-serif}.note{font:13px "Segoe UI",Arial,sans-serif;fill:#544d47}</style>`+
  `<rect width="100%" height="100%" fill="#f4f1eb"/>`+
  `<text x="16" y="25" class="title">目标街区与实际匹配源街区面叠加</text>`+
  `<text x="16" y="47" class="note">同一个目标可建面（蓝色）分别叠加各风格运行时真正选中的完整源面（彩色虚线）。这张图只检查边界匹配，不显示建筑，也不把源面拆成伪造几何。</text>`+
  panelMarkup +
  `<text x="16" y="${height - 14}" class="note">目标面积：${targetArea.toFixed(1)} m² · face-index=${faceIndex} · 面积比为变换后源面 / 目标面</text></svg>`;

await fs.mkdir(path.dirname(outputPath), { recursive: true });
await fs.writeFile(outputPath, svg, "utf8");
await fs.writeFile(summaryPath, `${JSON.stringify({ faceIndex, targetAreaM2: targetArea, matches: matches.map(({ style, templateIndex, scale, rotationDegrees, translation, areaRatio, boundaryPenalty, compositeParts }) => ({ style, templateIndex, scale, rotationDegrees, translation, areaRatio, boundaryPenalty, compositeParts: compositeParts?.map((part) => ({ templateIndex: part.templateIndex, areaRatio: part.areaRatio, boundaryPenalty: part.boundaryPenalty })) ?? [] })) }, null, 2)}\n`, "utf8");
console.log(JSON.stringify({ outputPath, summaryPath, faceIndex, targetAreaM2: targetArea, matches: matches.length }, null, 2));
