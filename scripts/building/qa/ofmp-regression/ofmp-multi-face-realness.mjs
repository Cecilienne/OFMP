import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import {
  dominantRingAngle,
  extractRoadFaces,
  placeTemplate,
  readOfmp,
  readPack,
  readRoadFeatures,
  ringInside,
  ringCrossesRoad,
  ringsOverlap,
} from "../../../../src/building/src/ofmp-generator.mjs";
import { pointInRing, polygonArea, polygonCentroid } from "../../../../src/building/src/geometry.mjs";

const generatorRoot = path.basename(process.cwd()).toLowerCase() === "building_generater"
  ? process.cwd()
  : path.resolve(process.cwd(), "../OFMP-archive-2026-11-06/deprecated/tools-building_generater");
const projectRoot = path.resolve(generatorRoot, "../..");
const argument = (name, fallback) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const projectPath = path.resolve(argument("project", path.resolve(projectRoot, ".tmp-user-pinchen.ofmp")));
const outputDir = path.resolve(argument("output", path.resolve(generatorRoot, "process/qa/ofmp-multi-face")));
const caseCount = Math.max(4, Number(argument("cases", "10")) || 10);
const minTargetArea = Math.max(1000, Number(argument("min-target-area", "4000")) || 4000);
const maxTargetArea = Math.max(minTargetArea, Number(argument("max-target-area", "14000")) || 14000);
const minCenterlineArea = Math.max(1000, Number(argument("min-centerline-area", "6000")) || 6000);
const styles = argument("styles", "japan,europe,north-america,china,global-mixed-residential,global-commercial,global-office,global-industrial").split(",").map((value) => value.trim()).filter(Boolean);
const commonMode = argument("common", "false") === "true";
const qualityFirst = argument("quality-first", "false") === "true";

function hashSeed(value) {
  let state = 2166136261;
  for (const char of String(value)) state = Math.imul(state ^ char.charCodeAt(0), 16777619);
  return () => {
    state += 0x6D2B79F5;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function distanceToSegment(point, a, b) {
  const dx = b.x - a.x; const dy = b.y - a.y;
  const denominator = dx * dx + dy * dy;
  const t = denominator < 1e-10 ? 0 : Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / denominator));
  return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy));
}

function axisDifference(a, b) {
  let difference = Math.abs(a - b) % Math.PI;
  if (difference > Math.PI / 2) difference = Math.PI - difference;
  return difference;
}

function alignmentMetrics(buildings, targetRing) {
  const rows = [];
  for (const building of buildings) {
    const center = polygonCentroid(building);
    let nearest = Infinity;
    let edgeAngle = 0;
    for (let index = 0; index < targetRing.length - 1; index += 1) {
      const a = targetRing[index]; const b = targetRing[index + 1];
      const distance = distanceToSegment(center, a, b);
      if (distance < nearest) {
        nearest = distance;
        edgeAngle = Math.atan2(b.y - a.y, b.x - a.x);
      }
    }
    const buildingAngle = dominantRingAngle(building);
    const parallel = axisDifference(buildingAngle, edgeAngle);
    const regular = Math.min(parallel, Math.abs(Math.PI / 2 - parallel));
    rows.push({ distanceM: nearest, parallelDegrees: parallel * 180 / Math.PI, regularDegrees: regular * 180 / Math.PI });
  }
  const median = (values) => {
    const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
    return sorted.length ? sorted[Math.floor(sorted.length / 2)] : null;
  };
  const quantile = (values, fraction) => {
    const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
    return sorted.length ? sorted[Math.floor((sorted.length - 1) * fraction)] : null;
  };
  return {
    medianParallelDegrees: median(rows.map((row) => row.parallelDegrees)),
    p90ParallelDegrees: quantile(rows.map((row) => row.parallelDegrees), 0.9),
    medianParallelOrPerpendicularDegrees: median(rows.map((row) => row.regularDegrees)),
    edgeBuildingCount: rows.length,
  };
}

function selectFaces(faces, count) {
  if (faces.length <= count) return faces;
  const selected = [];
  for (let index = 0; index < count; index += 1) {
    const sourceIndex = Math.round(index * (faces.length - 1) / (count - 1));
    selected.push(faces[sourceIndex]);
  }
  return selected;
}

function pointToSvg(point, box, scale, xOffset, yOffset, cardHeight) {
  return `${(xOffset + (point.x - box.minX) * scale).toFixed(2)},${(yOffset + cardHeight - (point.y - box.minY) * scale).toFixed(2)}`;
}

function cardSvg(style, index, face, placed, roads, x, y, width, height) {
  const all = [face.buildableRing, ...roads.map((road) => road.points), ...placed.buildings].flat();
  const box = all.reduce((result, point) => ({
    minX: Math.min(result.minX, point.x), minY: Math.min(result.minY, point.y),
    maxX: Math.max(result.maxX, point.x), maxY: Math.max(result.maxY, point.y),
  }), { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
  const margin = 28;
  const scale = Math.min((width - margin * 2) / Math.max(1, box.maxX - box.minX), (height - margin * 2) / Math.max(1, box.maxY - box.minY));
  const ringPoints = face.buildableRing.map((point) => pointToSvg(point, box, scale, x + margin, y + margin, height));
  const roadMarkup = roads.map((road) => `<polyline points="${road.points.map((point) => pointToSvg(point, box, scale, x + margin, y + margin, height)).join(" ")}" fill="none" stroke="#a6a29c" stroke-width="${Math.max(1, road.widthM * scale * 0.25).toFixed(2)}" stroke-linecap="round"/>`).join("");
  const buildingMarkup = placed.buildings.map((ring) => `<polygon points="${ring.map((point) => pointToSvg(point, box, scale, x + margin, y + margin, height)).join(" ")}" fill="#cfc6b8" stroke="#69645c" stroke-width="0.8"/>`).join("");
  return `<g><rect x="${x}" y="${y}" width="${width}" height="${height}" rx="8" fill="#fff" stroke="#d5d0c8"/><text x="${x + 10}" y="${y + 17}" font-family="sans-serif" font-size="12" fill="#47433e">${style} · ${String(index + 1).padStart(2, "0")}</text><polygon points="${ringPoints.join(" ")}" fill="#faf8f4" stroke="#557fa8" stroke-width="1.2" stroke-dasharray="4 3"/>${roadMarkup}${buildingMarkup}<text x="${x + 10}" y="${y + height - 10}" font-family="sans-serif" font-size="10" fill="#777">${Math.round(face.areaM2)} m² · ${placed.buildings.length} 棟 · ${((placed.buildings.reduce((sum, ring) => sum + polygonArea(ring), 0) / face.areaM2) * 100).toFixed(1)}%</text></g>`;
}

const project = await readOfmp(projectPath);
const extracted = extractRoadFaces(project, { minArea: 400, maxArea: 50_000, minWidth: 8, maxWidth: 500 });
const allRoads = readRoadFeatures(project);
const commonPacks = new Map();
if (commonMode) {
  for (const style of styles) commonPacks.set(style, await readPack(path.resolve(generatorRoot, `data/${style}/templates-v1.ogb.br`)));
}
function faceRoadEvidence(face) {
  let internalRoadLengthM = 0;
  let internalRoadCount = 0;
  let throughRoadCount = 0;
  for (const road of allRoads) {
    let segmentCount = 0;
    let insideEndpointCount = 0;
    for (const point of road.points) if (pointInRing(point, face.buildableRing)) insideEndpointCount += 1;
    for (let index = 0; index < road.points.length - 1; index += 1) {
      const a = road.points[index]; const b = road.points[index + 1];
      if (pointInRing({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, face.buildableRing)) {
        segmentCount += 1;
        internalRoadLengthM += Math.hypot(b.x - a.x, b.y - a.y);
      }
    }
    if (segmentCount) {
      internalRoadCount += 1;
      // A road with two or more endpoints in the face is a through road or a
      // mapped internal grid edge. A one-ended segment is retained as a
      // possible cul-de-sac, which is valid block context.
      if (insideEndpointCount >= 2) throughRoadCount += 1;
    }
  }
  return { internalRoadLengthM, internalRoadCount, throughRoadCount };
}
const candidates = extracted.faces
  .filter((face) => {
    if (!["edge-offset", "road-surface-difference"].includes(face.insetMode) || face.aspect > 4 || face.areaM2 < minTargetArea || face.areaM2 > maxTargetArea || face.centerlineAreaM2 < minCenterlineArea) return false;
    const evidence = faceRoadEvidence(face);
    // Do not use a road corridor or an internal through-road gap as a block
    // QA target. Cul-de-sac evidence is allowed and is reported per case.
    if (evidence.throughRoadCount !== 0 || evidence.internalRoadLengthM > Math.sqrt(face.areaM2) * 0.85) return false;
    if (commonMode) {
      for (const pack of commonPacks.values()) {
        try { placeTemplate(pack, face.buildableRing, { roads: face.innerRoads ?? [], random: () => 0.5, qualityFirst }); }
        catch { return false; }
      }
    }
    return true;
  })
  .sort((a, b) => a.areaM2 - b.areaM2);
if (candidates.length < 4) throw new Error(`Only ${candidates.length} usable road faces passed the QA filter`);
const faces = selectFaces(candidates, caseCount);
const cards = [];
const report = { projectPath, commonMode, qualityFirst, selection: { minTargetArea, maxTargetArea, minCenterlineArea, maxAspect: 4, rejectedThroughRoads: true }, candidateFaceCount: candidates.length, selectedFaceCount: faces.length, casesPerStyle: faces.length, styles: {}, checks: { insideFailures: 0, overlaps: 0, roadConflicts: 0 } };
const cardWidth = 300; const cardHeight = 230; const columns = 5; const rowsPerStyle = Math.ceil(faces.length / columns); const styleGap = rowsPerStyle * (cardHeight + 18) + 42;

for (const style of styles) {
  const packPath = path.resolve(generatorRoot, `data/${style}/templates-v1.ogb.br`);
  const pack = await readPack(packPath);
  const styleResults = [];
  const styleOffset = styles.indexOf(style) * styleGap;
  for (let index = 0; index < faces.length; index += 1) {
    const face = faces[index];
    const roadEvidence = faceRoadEvidence(face);
    // extractRoadFaces already clips each selected road to the segments that
    // enter the buildable face. Passing the complete source polyline here
    // would turn a long project-wide road into a false internal collision.
    const roads = face.innerRoads ?? [];
    let placed;
    try {
      placed = placeTemplate(pack, face.buildableRing, { roads, roadClearance: 0, random: hashSeed(`multi-face-${style}-${index}`), qualityFirst });
    } catch (error) {
      styleResults.push({ index, targetAreaM2: Number(face.areaM2.toFixed(2)), targetAspect: Number(face.aspect.toFixed(3)), failed: true, error: String(error.message ?? error), roadsInsideCount: roads.length });
      cards.push(`<g><rect x="${(index % columns) * (cardWidth + 14) + 8}" y="${styleOffset + Math.floor(index / columns) * (cardHeight + 18) + 30}" width="${cardWidth}" height="${cardHeight}" rx="8" fill="#fff6f2" stroke="#d88972"/><text x="${(index % columns) * (cardWidth + 14) + 18}" y="${styleOffset + Math.floor(index / columns) * (cardHeight + 18) + 54}" font-family="sans-serif" font-size="12" fill="#8b3d2e">${style} · ${String(index + 1).padStart(2, "0")}</text><text x="${(index % columns) * (cardWidth + 14) + 18}" y="${styleOffset + Math.floor(index / columns) * (cardHeight + 18) + 82}" font-family="sans-serif" font-size="11" fill="#8b3d2e">无法放入完整源街区</text></g>`);
      continue;
    }
    const footprintArea = placed.buildings.reduce((sum, ring) => sum + polygonArea(ring), 0);
    const overlap = placed.buildings.some((building, buildingIndex) => placed.buildings.slice(buildingIndex + 1).some((other) => ringsOverlap(building, other)));
    const inside = placed.buildings.every((building) => ringInside(face.buildableRing, building));
    const roadConflict = ringCrossesRoad(placed.buildings, roads);
    const alignment = alignmentMetrics(placed.buildings, face.buildableRing);
    const sourceAreaAfterScale = placed.stats.area * placed.scale * placed.scale;
    const result = {
      index,
      targetAreaM2: Number(face.areaM2.toFixed(2)),
      targetAspect: Number(face.aspect.toFixed(3)),
      buildingCount: placed.buildings.length,
      buildingCountDensityPerHa: Number((placed.buildings.length / face.areaM2 * 10000).toFixed(3)),
      coverage: Number((footprintArea / face.areaM2).toFixed(5)),
      sourceCoverage: Number(placed.stats.coverage.toFixed(5)),
      coverageToSourceRatio: Number((footprintArea / Math.max(0.01, face.areaM2 * placed.stats.coverage)).toFixed(5)),
      sourceParcelAreaRatio: Number((placed.stats.area * placed.scale * placed.scale / Math.max(0.01, face.areaM2)).toFixed(5)),
      sourceBuildingAdjustmentCount: placed.sourceBuildingAdjustments?.length ?? 0,
      sourceCountDensityPerHaAfterScale: Number((placed.template.buildings.length / Math.max(0.01, sourceAreaAfterScale) * 10000).toFixed(3)),
      templateIndex: placed.index,
      scale: Number(placed.scale.toFixed(5)),
      rotationDegrees: Number((placed.angle * 180 / Math.PI).toFixed(3)),
      inside,
      overlap,
      roadConflict,
      roadsInsideCount: roads.length,
      internalRoadLengthM: Number(roadEvidence.internalRoadLengthM.toFixed(2)),
      throughRoadCount: roadEvidence.throughRoadCount,
      ...alignment,
    };
    styleResults.push(result);
    report.checks.insideFailures += inside ? 0 : 1;
    report.checks.overlaps += overlap ? 1 : 0;
    report.checks.roadConflicts += roadConflict ? 1 : 0;
    cards.push(cardSvg(style, index, face, placed, roads, (index % columns) * (cardWidth + 14) + 8, styleOffset + Math.floor(index / columns) * (cardHeight + 18) + 30, cardWidth, cardHeight));
  }
  const mean = (key) => {
    const values = styleResults.map((item) => Number(item[key])).filter(Number.isFinite);
    return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
  };
  report.styles[style] = {
    packTemplateCount: pack.templates.length,
    cases: styleResults,
    failedCases: styleResults.filter((item) => item.failed).length,
    meanCoverage: Number(mean("coverage").toFixed(5)),
    meanSourceCoverage: Number(mean("sourceCoverage").toFixed(5)),
    meanBuildingCountDensityPerHa: Number(mean("buildingCountDensityPerHa").toFixed(3)),
    meanSourceCountDensityPerHaAfterScale: Number(mean("sourceCountDensityPerHaAfterScale").toFixed(3)),
    // These are aggregate checks across the selected faces. Individual faces
    // are intentionally allowed to be sparse or dense when their source
    // template is sparse or dense; the quality gate is the multi-face mean.
    coverageRatioToSource: Number((mean("coverage") / Math.max(1e-9, mean("sourceCoverage"))).toFixed(4)),
    meanCoverageToSourceRatio: Number(mean("coverageToSourceRatio").toFixed(4)),
    medianCoverageToSourceRatio: Number((styleResults.map((item) => Number(item.coverageToSourceRatio)).filter(Number.isFinite).sort((a, b) => a - b)[Math.floor(styleResults.filter((item) => Number.isFinite(Number(item.coverageToSourceRatio))).length / 2)] ?? 0).toFixed(4)),
    meanSourceParcelAreaRatio: Number(mean("sourceParcelAreaRatio").toFixed(4)),
    meanSourceBuildingAdjustmentCount: Number(mean("sourceBuildingAdjustmentCount").toFixed(3)),
    buildingCountDensityRatioToSource: Number((mean("buildingCountDensityPerHa") / Math.max(1e-9, mean("sourceCountDensityPerHaAfterScale"))).toFixed(4)),
    meanParallelAlignmentDegrees: Number(mean("medianParallelDegrees").toFixed(3)),
    meanRegularAlignmentDegrees: Number(mean("medianParallelOrPerpendicularDegrees").toFixed(3)),
  };
}

const svgWidth = columns * (cardWidth + 14) + 16;
const svgHeight = styles.length * styleGap + 18;
const svg = [`<svg xmlns="http://www.w3.org/2000/svg" width="${svgWidth}" height="${svgHeight}" viewBox="0 0 ${svgWidth} ${svgHeight}"><rect width="100%" height="100%" fill="#f3f0eb"/>`, ...styles.map((style, index) => `<text x="10" y="${index * styleGap + 22}" font-family="sans-serif" font-size="16" font-weight="600" fill="#3f3b36">${style}</text>`), ...cards, "</svg>"];
await fs.mkdir(outputDir, { recursive: true });
await fs.writeFile(path.join(outputDir, "multi-face-realness-gallery.svg"), svg.join("\n"), "utf8");
await fs.writeFile(path.join(outputDir, "multi-face-realness.json"), `${JSON.stringify(report, null, 2)}\n`, "utf8");
console.log(JSON.stringify({ outputDir, candidateFaceCount: candidates.length, selectedFaceCount: faces.length, checks: report.checks, styles: Object.fromEntries(Object.entries(report.styles).map(([key, value]) => [key, { meanCoverage: value.meanCoverage, meanSourceCoverage: value.meanSourceCoverage, meanBuildingCountDensityPerHa: value.meanBuildingCountDensityPerHa, meanSourceCountDensityPerHaAfterScale: value.meanSourceCountDensityPerHaAfterScale, meanParallelAlignmentDegrees: value.meanParallelAlignmentDegrees, meanRegularAlignmentDegrees: value.meanRegularAlignmentDegrees }])) }, null, 2));
