import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import polygonClipping from "polygon-clipping";
import { segmentBoxIntersection } from "../../../../src/building/src/geometry.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const arg = (name, fallback) => process.argv.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const stage = arg("stage", "current");
const output = path.resolve(arg("output", path.join(root, "../OFMP-archive-2026-11-06/deprecated/experiments/building_generater-workbench/realness-20261025", stage)));
const api = await import(pathToFileURL(path.resolve(arg("module", path.join(root, "../OFMP-archive-2026-11-06/deprecated/tools-building_generater/src/ofmp-generator.mjs")))));
const project = await api.readOfmp(path.resolve(arg("project", path.join(root, ".tmp-user-pinchen.ofmp"))));
const styles = arg("styles", "japan,europe,north-america,china,global-mixed-residential,global-commercial,global-office,global-industrial").split(",");
const labels = { japan: "日本住宅", europe: "欧洲", "north-america": "北美住宅", china: "中国住宅", "global-mixed-residential": "混合住宅", "global-commercial": "传统商业", "global-office": "高层办公", "global-industrial": "工业" };
const area = (ring) => Math.abs(ring.slice(1).reduce((sum, p, i) => sum + ring[i].x * p.y - p.x * ring[i].y, 0)) / 2;
const box = (points) => ({ minX: Math.min(...points.map((p) => p.x)), minY: Math.min(...points.map((p) => p.y)), maxX: Math.max(...points.map((p) => p.x)), maxY: Math.max(...points.map((p) => p.y)) });
const xy = (ring) => ring.map((p) => [p.x, p.y]);
const multiArea = (polygons) => polygons.reduce((sum, polygon) => sum + polygon.reduce((a, ring, i) => a + (i ? -1 : 1) * area(ring.map(([x, y]) => ({ x, y }))), 0), 0);
const distanceToSegment = (p, a, b) => { const dx = b.x - a.x; const dy = b.y - a.y; const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy); };
function metrics(placed, ring, roads) {
  const targetArea = area(ring); const footprint = placed.buildings.reduce((n, b) => n + area(b), 0);
  let overlapArea = 0; let outsideArea = 0; let roadArea = 0;
  const bufferedRoads = roads.flatMap((road) => road.points.slice(1).map((b, i) => {
    const a = road.points[i]; const len = Math.hypot(b.x - a.x, b.y - a.y); const half = Number(road.widthM ?? 0) / 2;
    const nx = -(b.y - a.y) / len * half; const ny = (b.x - a.x) / len * half;
    return [[a.x + nx, a.y + ny], [b.x + nx, b.y + ny], [b.x - nx, b.y - ny], [a.x - nx, a.y - ny], [a.x + nx, a.y + ny]];
  }));
  for (let i = 0; i < placed.buildings.length; i += 1) {
    const b = placed.buildings[i]; const poly = [xy(b)];
    outsideArea += multiArea(polygonClipping.difference(poly, [xy(ring)]));
    for (const other of placed.buildings.slice(i + 1)) overlapArea += multiArea(polygonClipping.intersection(poly, [xy(other)]));
    for (const road of bufferedRoads) roadArea += multiArea(polygonClipping.intersection(poly, [road]));
  }
  const sourceRings = placed.compositeParts?.map((p) => p.sourceRing) ?? [placed.ring];
  let missingBoundaryM = 0;
  for (let i = 0; i < ring.length - 1; i += 1) for (let j = 0; j <= 8; j += 1) {
    const p = { x: ring[i].x + (ring[i + 1].x - ring[i].x) * j / 8, y: ring[i].y + (ring[i + 1].y - ring[i].y) * j / 8 };
    if (sourceRings.some((r) => api.ringInside(r, [p, p, p, p]))) continue;
    const d = Math.min(...sourceRings.flatMap((r) => r.slice(1).map((b, k) => distanceToSegment(p, r[k], b))));
    missingBoundaryM = Math.max(missingBoundaryM, d);
  }
  const sourceArea = placed.sourceAreaM2 ?? placed.stats.area * placed.scale ** 2;
  const union = polygonClipping.union(...sourceRings.map((r) => [xy(r)]));
  const missingAreaRatio = multiArea(polygonClipping.difference([xy(ring)], union)) / targetArea;
  return { buildings: placed.buildings.length, coverage: footprint / targetArea, sourceCoverage: placed.stats.coverage, coverageRatio: footprint / targetArea / placed.stats.coverage, density: placed.buildings.length / targetArea, sourceDensity: placed.template.buildings.length / sourceArea, countDensityRatio: placed.buildings.length / targetArea / (placed.template.buildings.length / sourceArea), overlapArea, outsideArea, roadArea, missingBoundaryM, missingAreaRatio, boundaryPenalty: placed.boundaryPenalty, sourceIndexes: [...new Set(placed.sourceTemplateIndexes ?? [placed.index])], scale: placed.scale };
}
function card(row, x, y, withSource = false) {
  const w = 470; const h = 345; const b = box(row.ring); const scale = 1.35;
  const cx = (b.minX + b.maxX) / 2; const cy = (b.minY + b.maxY) / 2;
  const pts = (ring) => ring.map((p) => `${(x + w / 2 + (p.x - cx) * scale).toFixed(2)},${(y + 171 - (p.y - cy) * scale).toFixed(2)}`).join(" ");
  const roads = row.context.map((road) => `<polyline points="${pts(road.points)}" fill="none" stroke="#c8c4bc" stroke-width="${Math.max(1, (road.widthM ?? 4) * scale)}" stroke-linecap="round"/>`).join("");
  const source = withSource ? (row.placed?.compositeParts?.map((p) => p.sourceRing) ?? (row.placed ? [row.placed.ring] : [])).map((r) => `<polygon points="${pts(r)}" fill="#dd8b4a22" stroke="#c27736" stroke-width="1"/>`).join("") : "";
  const buildings = (row.placed?.buildings ?? []).map((r) => `<polygon points="${pts(r)}" fill="#c8c4bc" stroke="#79766e" stroke-width=".85"/>`).join("");
  return `<g><defs><clipPath id="clip-${row.id}"><rect x="${x + 1}" y="${y + 30}" width="${w - 2}" height="${h - 63}"/></clipPath></defs><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8" fill="white" stroke="#d6d2c9"/><text x="${x + 12}" y="${y + 22}" font-family="sans-serif" font-size="16">${labels[row.style]} · ${row.title}</text><g clip-path="url(#clip-${row.id})">${roads}<polygon points="${pts(row.ring)}" fill="#789dc312" stroke="#5d88b1" stroke-width="1" stroke-dasharray="4 4"/>${source}${buildings}</g><text x="${x + 12}" y="${y + h - 13}" font-family="sans-serif" font-size="12" fill="#5e5a53">${row.error ?? `${Math.round(area(row.ring))} m² · ${row.metrics.buildings} 栋 · ${(row.metrics.coverage * 100).toFixed(1)}% · 对源 ${(row.metrics.coverageRatio * 100).toFixed(0)}%`}</text><path d="M${x + w - 86} ${y + h - 37}h67.5" stroke="#555" stroke-width="2"/><text x="${x + w - 86}" y="${y + h - 42}" font-family="sans-serif" font-size="10">50 m</text></g>`;
}
async function gallery(rows, name) {
  const width = 968; const height = Math.ceil(rows.length / 2) * 360 + 45;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#f3f0eb"/><text x="12" y="27" font-family="sans-serif" font-size="18">${stage} · 统一比例 1.35 px/m</text>${rows.map((row, i) => card(row, 10 + (i % 2) * 480, 42 + Math.floor(i / 2) * 360)).join("")}</svg>`;
  await fs.writeFile(path.join(output, `${name}.svg`), svg);
}
function nearbyRoads(ring) {
  const b = box(ring); const pad = 25;
  return api.readRoadFeatures(project).flatMap((r) => r.points.slice(1).flatMap((p, i) => {
    const a = r.points[i];
    return Math.max(a.x, p.x) >= b.minX - pad && Math.min(a.x, p.x) <= b.maxX + pad && Math.max(a.y, p.y) >= b.minY - pad && Math.min(a.y, p.y) <= b.maxY + pad ? [{ ...r, points: [a, p] }] : [];
  }));
}
async function saveLocal(row) {
  const b = box(row.ring); const pad = 30; const origin = { x: b.minX - pad, y: b.minY - pad }; const nodes = {}; const features = [];
  let n = 0;
  const ids = (points) => points.map((p) => { const id = `review-n${n++}`; nodes[id] = { x: p.x - origin.x, y: p.y - origin.y }; return id; });
  for (const road of row.context) {
    const clipped = segmentBoxIntersection(road.points[0], road.points.at(-1), { minX:b.minX-pad, minY:b.minY-pad, maxX:b.maxX+pad, maxY:b.maxY+pad });
    if (clipped) features.push({ id: `road-${n}`, geometry: "line", category: road.category, nodes: ids([clipped.start,clipped.end]), name: "", level: 0, structure: "ground", style: { widthM: road.widthM }, properties: {}, tags: {} });
  }
  const local = { ...structuredClone(project), nodes, features, references: [], relations: [], name: `${labels[row.style]} · ${row.title}`, extent: { ...project.extent, width: b.maxX - b.minX + pad * 2, height: b.maxY - b.minY + pad * 2 } };
  const localPlacement = { ...row.placed, buildings: row.placed.buildings.map((r) => r.map((p) => ({ x: p.x - origin.x, y: p.y - origin.y }))) };
  const filled = api.addGeneratedBuildingsToOfmpProject(local, localPlacement);
  await api.writeOfmp(path.join(output, `${row.id}.ofmp`), filled);
}
await fs.mkdir(output, { recursive: true });
const faces = api.extractRoadFaces(project, { minArea: 400, maxArea: 50000 }).faces;
const wanted = [2405.9, 6115.6, 7140, 8469.9];
let selectedFaces = wanted.map((wantedArea) => faces.reduce((best, f) => !best || Math.abs(f.areaM2 - wantedArea) < Math.abs(best.areaM2 - wantedArea) ? f : best, null));
const referencePath = path.join(root, "../OFMP-archive-2026-11-06/deprecated/experiments/building_generater-workbench/realness-20261025/before/review.json");
if (stage !== "before") {
  try {
    const reference = JSON.parse(await fs.readFile(referencePath, "utf8"));
    const referenceCases = reference.cases.filter((row) => row.style === "japan" && !row.edge);
    const center = (ring) => { const b = box(ring); return { x:(b.minX+b.maxX)/2, y:(b.minY+b.maxY)/2 }; };
    selectedFaces = referenceCases.map((row) => {
      const c = center(row.ring);
      return faces.reduce((best, face) => { const f = center(face.buildableRing); const score = Math.hypot(f.x-c.x,f.y-c.y); return !best || score < best.score ? {face,score} : best; }, null).face;
    });
  } catch (error) { if (error.code !== "ENOENT") throw error; }
}
const report = { stage, cases: [], summary: {} };
for (const style of styles) {
  const pack = await api.readPack(path.join(root, "../OFMP-archive-2026-11-06/deprecated/tools-building_generater/data", style, "templates-v1.ogb.br"));
  const rows = [];
  if (arg("edge-only", "false") !== "true") for (let i = 0; i < selectedFaces.length; i += 1) {
    if (arg("case-index", "all") !== "all" && i !== Number(arg("case-index", "all"))) continue;
    const face = selectedFaces[i]; const roads = ["china", "global-commercial", "global-office", "global-industrial"].includes(style) ? [] : face.innerRoads;
    let context = nearbyRoads(face.buildableRing);
    if (["china", "global-commercial", "global-office", "global-industrial"].includes(style)) context = context.filter((road) => !api.ringInside(face.buildableRing, [road.points[0], road.points.at(-1), road.points[0], road.points[0]]));
    const row = { id: `${style}-${i}`, title: ["规则小街区", "细长弯边", "盲肠道", "不规则边界"][i], style, ring: face.buildableRing, roads, context };
    const started = performance.now();
    try { row.placed = api.placeTemplate(pack, row.ring, { roads, random: api.createSeededRandom(`review-20261025-${style}-${i}`), qualityFirst: arg("quality-first", "false") === "true" }); row.metrics = metrics(row.placed, row.ring, roads); await saveLocal(row); }
    catch (e) { row.error = e.message; }
    row.ms = performance.now() - started; rows.push(row); console.log(JSON.stringify({ id: row.id, ms: Math.round(row.ms), metrics: row.metrics, error: row.error }));
  }
  if (rows.length) await gallery(rows, style);
  if (arg("skip-edge", "false") !== "true" && ["japan", "north-america", "europe", "global-mixed-residential"].includes(style)) {
    const edgeRows = [];
    for (let i = 0; i < 4; i += 1) {
      const seed = `fringe-20261025-${style}-${i}`;
      const edge = api.extractEdgeTarget(project, { point: { x: 13082, y: 10650 }, depth: 70, length: 160, random: api.createSeededRandom(`${seed}:edge-shape`) });
      const row = { id: `${style}-edge-${i}`, title: `城市边缘 ${i + 1}`, style, ring: edge.ring, roads: edge.roads, context: nearbyRoads(edge.ring), edge };
      const started = performance.now();
      try { row.placed = api.placeEdgeTemplate ? api.placeEdgeTemplate(pack, edge, { random: api.createSeededRandom(seed) }) : api.placeTemplate(pack, edge.ring, { roads: edge.roads, allowSplit: false, qualityFirst: false, random: api.createSeededRandom(seed) }); row.metrics = metrics(row.placed, row.ring, row.roads); await saveLocal(row); }
      catch (e) { row.error = e.message; }
      row.ms = performance.now() - started; edgeRows.push(row); console.log(JSON.stringify({ id: row.id, ms: Math.round(row.ms), metrics: row.metrics, error: row.error }));
    }
    await gallery(edgeRows, `${style}-edge`); rows.push(...edgeRows);
  }
  report.cases.push(...rows.map((r) => ({ ...r, context: undefined })));
  const valid = rows.filter((r) => r.metrics && !r.edge); const mean = (key) => valid.reduce((n, r) => n + r.metrics[key], 0) / Math.max(1, valid.length);
  report.summary[style] = { valid: valid.length, coverageRatio: mean("coverage") / mean("sourceCoverage"), countDensityRatio: mean("density") / mean("sourceDensity"), missingBoundaryM: mean("missingBoundaryM"), overlaps: rows.filter((r) => r.metrics?.overlapArea > 1e-6).length, outside: rows.filter((r) => r.metrics?.outsideArea > 1e-6).length, roadHits: rows.filter((r) => r.metrics?.roadArea > 1e-6).length };
  await fs.writeFile(path.join(output, "review.json"), JSON.stringify(report));
}
await fs.writeFile(path.join(output, "review.json"), JSON.stringify(report));
console.log(JSON.stringify({ output, summary: report.summary }, null, 2));
