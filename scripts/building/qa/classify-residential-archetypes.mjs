import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../src/building");
const dataRoot = path.join(root, "process/qa/build");
const previewRoot = path.join(root, "process/qa");
const perClassArg = process.argv.find((arg) => arg.startsWith("--per-class="));
const perClass = perClassArg ? Number(perClassArg.slice("--per-class=".length)) : 4;
const seedArg = process.argv.find((arg) => arg.startsWith("--seed="));
const seedText = seedArg?.slice("--seed=".length) ?? "house-archetype-review-v1";
if (!Number.isInteger(perClass) || perClass < 1 || perClass > 12) throw new Error("--per-class must be an integer from 1 to 12");

const sources = [
  { family: "japan", file: path.join(dataRoot, "japan", "templates-v1.json.gz") },
  { family: "europe", file: path.join(dataRoot, "europe", "templates-v1.json.gz") },
  { family: "north-america", file: path.join(dataRoot, "north-america", "templates-v1.json.gz") },
];

const STYLES = [
  { id: "inner-dense", title: "1  内街高密度住宅", detail: "密集、低层、主要分布在街区内部" },
  { id: "street-row", title: "2  沿街联排", detail: "建筑相接并沿街形成连续排布" },
  { id: "street-detached", title: "3  沿街独栋住宅", detail: "建筑分离，靠近街区外围道路" },
  { id: "setback-sparse", title: "4  深退距低密度住宅", detail: "建筑分散、覆盖率低、离外围道路较远" },
];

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

const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
function ringArea(ring) {
  let sum = 0;
  for (let index = 0; index < ring.length - 1; index += 1) {
    const a = ring[index];
    const b = ring[index + 1];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(sum) / 2 / 100;
}
function bounds(ring) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of ring) {
    minX = Math.min(minX, x); minY = Math.min(minY, y);
    maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
  }
  return { minX, minY, maxX, maxY };
}
function pointSegmentDistance(point, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared ? Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / lengthSquared)) : 0;
  return Math.hypot(point[0] - a[0] - dx * t, point[1] - a[1] - dy * t);
}
function orient(a, b, c) { return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]); }
function segmentsIntersect(a, b, c, d) {
  const ab1 = orient(a, b, c), ab2 = orient(a, b, d);
  const cd1 = orient(c, d, a), cd2 = orient(c, d, b);
  // Endpoint contacts and collinear overlaps are found by point-to-segment distance.
  return ab1 * ab2 < 0 && cd1 * cd2 < 0;
}
function segmentDistance(a, b, c, d, stopAt = Infinity) {
  if (segmentsIntersect(a, b, c, d)) return 0;
  const gap = Math.min(pointSegmentDistance(a, c, d), pointSegmentDistance(b, c, d), pointSegmentDistance(c, a, b), pointSegmentDistance(d, a, b));
  return gap <= stopAt ? gap : gap;
}
function polygonGap(first, second, maxGapDm = Infinity) {
  const aBox = bounds(first), bBox = bounds(second);
  const dx = Math.max(0, aBox.minX - bBox.maxX, bBox.minX - aBox.maxX);
  const dy = Math.max(0, aBox.minY - bBox.maxY, bBox.minY - aBox.maxY);
  if (Math.hypot(dx, dy) > maxGapDm) return Infinity;
  let best = maxGapDm;
  for (let i = 0; i < first.length - 1; i += 1) {
    const a = first[i], b = first[i + 1];
    for (let j = 0; j < second.length - 1; j += 1) {
      const c = second[j], d = second[j + 1];
      best = Math.min(best, segmentDistance(a, b, c, d, best));
      if (best <= 0.01) return 0;
    }
  }
  return best;
}
function borderGap(buildingRing, blockRing) {
  let best = Infinity;
  const first = buildingRing, second = blockRing;
  for (let index = 0; index < first.length - 1; index += 1) {
    const a = first[index], b = first[index + 1];
    for (let edge = 0; edge < second.length - 1; edge += 1) {
      best = Math.min(best, segmentDistance(a, b, second[edge], second[edge + 1], best));
      if (best <= 0.01) return 0;
    }
  }
  for (let index = 0; index < second.length - 1; index += 1) {
    const a = second[index], b = second[index + 1];
    for (let edge = 0; edge < first.length - 1; edge += 1) {
      best = Math.min(best, segmentDistance(a, b, first[edge], first[edge + 1], best));
      if (best <= 0.01) return 0;
    }
  }
  return best / 10;
}
function quantile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.round((sorted.length - 1) * p)];
}

function measure(template, family) {
  const buildings = template.buildings.map((building) => ({ ...building, area: building.area_dm2 / 100, box: bounds(building.ring_dm) }));
  const count = buildings.length;
  const blockArea = template.area_dm2 / 100;
  const buildingAreas = buildings.map((building) => building.area);
  const smallBuildingShare = buildings.filter((building) => building.area <= 300).length / Math.max(1, count);
  const totalFootprintArea = buildingAreas.reduce((sum, area) => sum + area, 0);
  const largeStructureAreaShare = buildings.filter((building) => building.area > 300).reduce((sum, building) => sum + building.area, 0) / Math.max(1, totalFootprintArea);
  const areaSorted = [...buildingAreas].sort((a, b) => a - b);
  const nearestGaps = Array(count).fill(Infinity);
  let attachedBuildings = 0;
  let closeBuildings = 0;

  for (let i = 0; i < count; i += 1) {
    for (let j = i + 1; j < count; j += 1) {
      const a = buildings[i], b = buildings[j];
      const dx = Math.max(0, a.box.minX - b.box.maxX, b.box.minX - a.box.maxX);
      const dy = Math.max(0, a.box.minY - b.box.maxY, b.box.minY - a.box.maxY);
      if (Math.hypot(dx, dy) > 15) continue;
      const gapDm = polygonGap(a.ring_dm, b.ring_dm, 15);
      if (gapDm < nearestGaps[i]) nearestGaps[i] = gapDm;
      if (gapDm < nearestGaps[j]) nearestGaps[j] = gapDm;
    }
  }
  for (const gap of nearestGaps) {
    if (gap <= 4) attachedBuildings += 1;
    if (gap <= 12) closeBuildings += 1;
  }

  const edgeGaps = buildings.map((building) => borderGap(building.ring_dm, template.ring_dm));
  return {
    ...template,
    family,
    blockArea,
    count,
    density: template.density,
    medianFootprint: quantile(buildingAreas, 0.5),
    smallBuildingShare,
    largeStructureAreaShare,
    attachedShare: attachedBuildings / Math.max(1, count),
    closeNeighborShare: closeBuildings / Math.max(1, count),
    medianBoundaryGap: quantile(edgeGaps, 0.5),
    streetFrontShare: edgeGaps.filter((gap) => gap <= 12).length / Math.max(1, count),
  };
}

function isHouseScaleCandidate(block) {
  // This is a deliberately coarse, geometry-only prototype. It uses no OSM feature tags.
  // Blocks first need a house-scale footprint majority, so large apartment slabs and
  // industrial sheds do not dominate the low-rise residential sample pool.
  return block.count >= 5 && block.smallBuildingShare >= 0.8 && block.largeStructureAreaShare <= 0.2 && block.medianFootprint >= 25 && block.medianFootprint <= 240;
}

function classify(block) {
  if (block.attachedShare >= 0.4 && block.streetFrontShare >= 0.5) return "street-row";
  if (block.streetFrontShare >= 0.55 && block.attachedShare <= 0.2) return "street-detached";
  if (block.streetFrontShare < 0.45 && block.density >= 0.28 && block.attachedShare <= 0.25) return "inner-dense";
  if (block.streetFrontShare < 0.45 && block.density < 0.22 && block.attachedShare <= 0.2 && block.medianBoundaryGap >= 10) return "setback-sparse";
  return null;
}

function escapeText(value) {
  return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}
function format(value, digits = 2) { return Number.isFinite(value) ? value.toFixed(digits) : "—"; }
function panel(block, x, y, width, height, ordinal) {
  const allPoints = [...block.ring_dm, ...block.buildings.flatMap((building) => building.ring_dm)];
  const box = bounds(allPoints);
  const spanX = Math.max(1, box.maxX - box.minX), spanY = Math.max(1, box.maxY - box.minY);
  const scale = Math.min((width - 24) / spanX, (height - 74) / spanY);
  const map = ([px, py]) => [x + (width - spanX * scale) / 2 + (px - box.minX) * scale, y + 48 + (height - 70 - spanY * scale) / 2 + (box.maxY - py) * scale];
  const pathFor = (ring) => ring.map((point, index) => {
    const [px, py] = map(point);
    return `${index ? "L" : "M"}${px.toFixed(2)} ${py.toFixed(2)}`;
  }).join(" ") + " Z";
  const blockPath = pathFor(block.ring_dm);
  const buildings = block.buildings.map((building) => `<path d="${pathFor(building.ring_dm)}" fill="#c8c5be" stroke="#726e67" stroke-width="0.75"/>`).join("");
  const label = `${block.city ?? block.area_id ?? block.family} · ${ordinal}`;
  const metrics = `N=${block.count}  覆盖=${Math.round(block.density * 100)}%  相接=${Math.round(block.attachedShare * 100)}%  近街=${Math.round(block.streetFrontShare * 100)}%  退距=${format(block.medianBoundaryGap, 1)}m`;
  return `<g><rect x="${x + 5}" y="${y + 4}" width="${width - 10}" height="${height - 9}" rx="5" fill="#fff" stroke="#d5d2cc"/><text x="${x + 15}" y="${y + 22}" font-family="Arial,sans-serif" font-size="12" font-weight="600" fill="#333">${escapeText(label)}</text><text x="${x + 15}" y="${y + 38}" font-family="Arial,sans-serif" font-size="9.5" fill="#555">${escapeText(metrics)}</text><path d="${blockPath}" fill="#f8f7f4" stroke="#9f9a90" stroke-width="1.1"/><path d="${blockPath}" fill="none" stroke="#cfccc5" stroke-width="4.5" opacity="0.65"/>${buildings}</g>`;
}

const allBlocks = [];
for (const source of sources) {
  const pack = JSON.parse(gunzipSync(await fs.readFile(source.file)).toString("utf8"));
  for (const template of pack.templates) allBlocks.push(measure(template, source.family));
}
const pools = new Map(STYLES.map((style) => [style.id, []]));
const excluded = { tooFewBuildings: 0, notHouseScale: 0, ambiguousPattern: 0 };
let houseScaleCandidates = 0;
for (const block of allBlocks) {
  if (block.count < 5) { excluded.tooFewBuildings += 1; continue; }
  if (!isHouseScaleCandidate(block)) { excluded.notHouseScale += 1; continue; }
  houseScaleCandidates += 1;
  const styleId = classify(block);
  if (styleId) pools.get(styleId).push(block);
  else excluded.ambiguousPattern += 1;
}

const random = rngFor(seedText);
function shuffle(items) {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [copy[index], copy[swap]] = [copy[swap], copy[index]];
  }
  return copy;
}
function randomGeographicallyDiverse(pool, limit) {
  const shuffled = shuffle(pool);
  const selected = [];
  const seenCities = new Set();
  for (const block of shuffled) {
    const cityKey = block.city ?? block.area_id;
    if (seenCities.has(cityKey)) continue;
    selected.push(block); seenCities.add(cityKey);
    if (selected.length >= limit) return selected;
  }
  for (const block of shuffled) {
    if (selected.includes(block)) continue;
    selected.push(block);
    if (selected.length >= limit) break;
  }
  return selected;
}

const samples = Object.fromEntries(STYLES.map((style) => [style.id, randomGeographicallyDiverse(pools.get(style.id), perClass)]));
const width = 340, height = 260, columns = STYLES.length, rows = perClass;
const chartWidth = width * columns, chartHeight = 78 + height * rows + 48;
const header = STYLES.map((style, index) => `<g><rect x="${index * width + 5}" y="5" width="${width - 10}" height="64" rx="5" fill="#f3f1ed" stroke="#d5d2cc"/><text x="${index * width + width / 2}" y="31" text-anchor="middle" font-family="Arial,sans-serif" font-size="15" font-weight="600" fill="#292722">${escapeText(style.title)}</text><text x="${index * width + width / 2}" y="51" text-anchor="middle" font-family="Arial,sans-serif" font-size="10.5" fill="#555">${escapeText(style.detail)}</text><text x="${index * width + width / 2}" y="65" text-anchor="middle" font-family="Arial,sans-serif" font-size="9" fill="#777">候选 ${pools.get(style.id).length.toLocaleString()} 个街区</text></g>`).join("");
const cards = [];
for (let row = 0; row < rows; row += 1) {
  for (let column = 0; column < columns; column += 1) {
    const item = samples[STYLES[column].id][row];
    if (item) cards.push(panel(item, column * width, 78 + row * height, width, height, row + 1));
    else cards.push(`<rect x="${column * width + 5}" y="${78 + row * height + 4}" width="${width - 10}" height="${height - 9}" rx="5" fill="#fff" stroke="#d5d2cc"/><text x="${column * width + width / 2}" y="${78 + row * height + 130}" text-anchor="middle" font-family="Arial,sans-serif" fill="#777">该类样本不足</text>`);
  }
}
const footerY = chartHeight - 16;
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${chartWidth}" height="${chartHeight}" viewBox="0 0 ${chartWidth} ${chartHeight}"><rect width="100%" height="100%" fill="#f5f4f1"/>${header}${cards.join("")}<text x="12" y="${footerY}" font-family="Arial,sans-serif" font-size="10" fill="#666">几何规则探索图；建筑用途标签未参与分类。数据 © OpenStreetMap contributors · ODbL-1.0。</text></svg>`;
await fs.mkdir(previewRoot, { recursive: true });
const previewPath = path.join(previewRoot, "house-archetype-qc.svg");
const reportPath = path.join(previewRoot, "house-archetype-qc.json");
await fs.writeFile(previewPath, svg);

const report = {
  version: 1,
  seed: seedText,
  sourceTemplates: allBlocks.length,
  filteredTemplates: houseScaleCandidates,
  excluded,
  rules: {
    candidate: "At least 5 footprints; at least 80% of footprints <= 300 m2; buildings > 300 m2 occupy <= 20% of total footprint area; median footprint 25-240 m2. Uses no OSM tags.",
    rowhouse: "At least 40% of buildings have a neighbor within 0.4 m and at least half of buildings are within 12 m of the block boundary.",
    streetFront: "Building footprint edge within 12 m of the enclosing block boundary.",
    innerDense: "Not rowhouse; less than half of buildings are within 12 m of the boundary; coverage >= 28%.",
    setbackSparse: "Not rowhouse; less than half of buildings are within 12 m of the boundary; coverage < 28%.",
    streetDetached: "Remaining house-scale block, with at least half of buildings within 12 m of the boundary.",
  },
  classes: Object.fromEntries(STYLES.map((style) => {
    const pool = pools.get(style.id);
    const selected = samples[style.id];
    return [style.id, {
      title: style.title,
      count: pool.length,
      byFamily: Object.fromEntries(sources.map((source) => [source.family, pool.filter((block) => block.family === source.family).length])),
      medianDensity: quantile(pool.map((block) => block.density), 0.5),
      medianFootprintM2: quantile(pool.map((block) => block.medianFootprint), 0.5),
      medianAttachedShare: quantile(pool.map((block) => block.attachedShare), 0.5),
      medianStreetFrontShare: quantile(pool.map((block) => block.streetFrontShare), 0.5),
      medianBoundaryGapM: quantile(pool.map((block) => block.medianBoundaryGap), 0.5),
      sampleIds: selected.map((block) => ({ id: block.id, area_id: block.area_id, city: block.city, family: block.family, buildings: block.count, density: block.density, medianFootprintM2: block.medianFootprint, attachedShare: block.attachedShare, streetFrontShare: block.streetFrontShare, medianBoundaryGapM: block.medianBoundaryGap })),
    }];
  })),
  preview: path.basename(previewPath),
};
await fs.writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ preview: previewPath, report: reportPath, sourceTemplates: report.sourceTemplates, filteredTemplates: report.filteredTemplates, excluded, classes: Object.fromEntries(Object.entries(report.classes).map(([id, value]) => [id, { count: value.count, byFamily: value.byFamily, medianDensity: value.medianDensity, medianAttachedShare: value.medianAttachedShare, medianStreetFrontShare: value.medianStreetFrontShare, medianBoundaryGapM: value.medianBoundaryGapM }])) }, null, 2));

