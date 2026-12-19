import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { placeTemplate, readPack, rectangleRing, summarizePlacement } from "../../../src/building/src/ofmp-generator.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../src/building");
const output = path.join(root, "output", "qa", "galleries", "eight-style-direct-v6.svg");
const styles = [
  ["japan", "日本住宅", "#d97745"],
  ["europe", "欧洲", "#4d8cc9"],
  ["north-america", "北美住宅", "#3b9a76"],
  ["china", "中国住宅", "#b34f8c"],
  ["global-mixed-residential", "全球混合居住", "#9a6b42"],
  ["global-commercial", "全球传统商业", "#9c5a32"],
  ["global-office", "全球高层办公", "#7657a8"],
  ["global-industrial", "全球工业", "#b07835"],
];
const escapeXml = (value) => String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[c]));
const ring = rectangleRing(120, 80);
const culdesac = { id: "qa-culdesac", category: "street", widthM: 6, deadEnd: true, points: [{ x: 60, y: 80 }, { x: 60, y: 46 }] };
const panels = [];
for (const [style, title, color] of styles) {
  const pack = await readPack(path.join(root, "data", style, "templates-v1.ogb.br"));
  let placed; let error = null;
  try { placed = placeTemplate(pack, ring, { roads: [culdesac], roadClearance: 1.5, qualityFirst: false, deadlineMs: Date.now() + 5000, random: Math.random }); } catch (e) { error = e; }
  const summary = placed ? summarizePlacement(placed, ring, [culdesac], 0) : null;
  panels.push({ style, title, color, placed, summary, error: error?.message ?? null, templateCount: pack.templates.length });
}
const panelW = 400; const panelH = 290; const cols = 2; const rows = Math.ceil(panels.length / cols); const margin = 20;
const mapFor = (x, y, panelX, panelY) => ({ x: panelX + 30 + x * 2.65, y: panelY + panelH - 28 - y * 2.65 });
const poly = (points, panelX, panelY) => points.map((p) => { const q = mapFor(p.x, p.y, panelX, panelY); return `${q.x.toFixed(1)},${q.y.toFixed(1)}`; }).join(" ");
const markup = panels.map((panel, index) => {
  const px = margin + (index % cols) * panelW; const py = 65 + Math.floor(index / cols) * panelH;
  const target = `<polygon points="${poly(ring, px, py)}" fill="#fffdf8" stroke="${panel.color}" stroke-width="2" stroke-dasharray="6 4"/>`;
  const road = `<path d="M${mapFor(60,80,px,py).x.toFixed(1)} ${mapFor(60,80,px,py).y.toFixed(1)} L${mapFor(60,46,px,py).x.toFixed(1)} ${mapFor(60,46,px,py).y.toFixed(1)}" fill="none" stroke="#aaa49c" stroke-width="7" stroke-linecap="round"/>`;
  const buildings = panel.placed?.buildings?.map((b) => `<polygon points="${poly(b,px,py)}" fill="#c9c4bb" stroke="#5e5851" stroke-width="0.75"/>`).join("") ?? "";
  const s = panel.summary;
  const note = panel.error ? `失败：${panel.error}` : `${s.placedBuildingCount} 栋 · 覆盖率 ${(s.coverage * 100).toFixed(1)}% · 源比 ${(s.coverageToSourceRatio * 100).toFixed(1)}% · 无重叠`;
  return `<g><rect x="${px}" y="${py}" width="${panelW - 20}" height="${panelH - 15}" rx="10" fill="#fff" stroke="#ddd7cf"/><text x="${px + 14}" y="${py + 22}" class="title" fill="${panel.color}">${escapeXml(panel.title)}</text><text x="${px + panelW - 34}" y="${py + 21}" text-anchor="end" class="meta">${panel.templateCount.toLocaleString()} templates</text>${target}${road}${buildings}<text x="${px + 14}" y="${py + panelH - 29}" class="meta">蓝/橙虚线=目标边界；灰线=盲肠道</text><text x="${px + 14}" y="${py + panelH - 13}" class="meta">${escapeXml(note)}</text></g>`;
}).join("");
const svg = `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="${margin * 2 + cols * panelW}" height="${65 + rows * panelH + margin}" viewBox="0 0 ${margin * 2 + cols * panelW} ${65 + rows * panelH + margin}"><style>.title{font:700 16px "Segoe UI",Arial,sans-serif}.meta{font:11px "Segoe UI",Arial,sans-serif;fill:#6c655e}</style><rect width="100%" height="100%" fill="#f4f1eb"/><text x="20" y="30" style="font:700 23px Segoe UI,Arial,sans-serif;fill:#302c29">8 风格统一比例尺生成检查</text><text x="20" y="50" class="meta">同一 120×80 m 目标面，均含一条盲肠道；只显示影响建筑分布的目标边界、道路和真实源建筑。</text>${markup}</svg>`;
await fs.mkdir(path.dirname(output), { recursive: true });
await fs.mkdir(path.dirname(output), { recursive: true });
await fs.writeFile(output, svg);
await fs.writeFile(output.replace(/\.svg$/, ".json"), `${JSON.stringify({ generatedAt: new Date().toISOString(), panels: panels.map(({ placed, ...row }) => ({ ...row, placed: Boolean(placed) })) }, null, 2)}\n`);
console.log(output);
