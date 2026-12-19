import fs from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { classifyBuilding } from "../../../src/building/src/global-style-classifier.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../src/building");
const sourceDir = path.join(root, "process/source");
const catalogPath = path.join(root, "process/catalog/growth-areas.json");
const outputPath = path.join(root, "process/qa/global/global-source-manual-audit.json");
const gunzipJson = async (file) => JSON.parse(zlib.gunzipSync(await fs.readFile(file)).toString("utf8"));
const ringArea = (geometry) => {
  if (!Array.isArray(geometry) || geometry.length < 4) return 0;
  const lat = Number(geometry[0].lat) * Math.PI / 180; const mx = 111320 * Math.cos(lat);
  let sum = 0;
  for (let i = 0; i < geometry.length; i += 1) {
    const a = geometry[i]; const b = geometry[(i + 1) % geometry.length];
    sum += (a.lon * mx) * (b.lat * 111320) - (b.lon * mx) * (a.lat * 111320);
  }
  return Math.abs(sum) / 2;
};

const catalog = JSON.parse(await fs.readFile(catalogPath, "utf8"));
const catalogById = new Map(catalog.map((row) => [row.id, row]));
const files = (await fs.readdir(sourceDir)).filter((file) => /^(?:growth-global-(?:industrial|office|commercial)-|derived-global-v6-reclass-).+\.json\.gz$/.test(file));
const sources = [];
for (const file of files) {
  let payload;
  try { payload = await gunzipJson(path.join(sourceDir, file)); } catch { continue; }
  const elements = payload.elements ?? [];
  const buildingTags = {}; let buildings = 0; let roads = 0; let allFootprint = 0; let industrialFootprint = 0; let officeFootprint = 0; let commercialFootprint = 0; let residentialFootprint = 0;
  for (const element of elements) {
    const tags = element.tags ?? {};
    if (tags.highway || tags.railway || tags.waterway) roads += 1;
    if (!tags.building || !Array.isArray(element.geometry)) continue;
    buildings += 1;
    const value = String(tags.building).toLowerCase(); buildingTags[value] = (buildingTags[value] ?? 0) + 1;
    const area = ringArea(element.geometry); allFootprint += area;
    if (classifyBuilding(tags, "global-industrial").typed) industrialFootprint += area;
    if (classifyBuilding(tags, "global-office").typed) officeFootprint += area;
    if (classifyBuilding(tags, "global-commercial").typed) commercialFootprint += area;
    if (classifyBuilding(tags, "global-industrial").residential) residentialFootprint += area;
  }
  sources.push({ file, bytes: (await fs.stat(path.join(sourceDir, file))).size, buildings, roads, industrialFootprintRatio: industrialFootprint / Math.max(1, allFootprint), officeFootprintRatio: officeFootprint / Math.max(1, allFootprint), commercialFootprintRatio: commercialFootprint / Math.max(1, allFootprint), residentialFootprintRatio: residentialFootprint / Math.max(1, allFootprint), buildingTags });
}

const acceptedByOrigin = new Map();
for (const style of ["global-office", "global-commercial", "global-industrial"]) {
  const file = path.join(root, "process/qa/build", style, "templates-v1.json.gz");
  let payload; try { payload = await gunzipJson(file); } catch { continue; }
  for (const template of payload.templates ?? []) {
    const row = catalogById.get(template.area_id);
    const origin = row?.sourceOrigin ?? template.area_id;
    const current = acceptedByOrigin.get(origin) ?? { office: 0, commercial: 0, industrial: 0, buildings: 0 };
    current[style === "global-office" ? "office" : style === "global-commercial" ? "commercial" : "industrial"] += 1;
    current.buildings += (template.buildings ?? []).length;
    acceptedByOrigin.set(origin, current);
  }
}
for (const row of sources) row.acceptedTemplates = acceptedByOrigin.get(row.file.replace(/\.gz$/, "")) ?? acceptedByOrigin.get(row.file) ?? { office: 0, commercial: 0, industrial: 0, buildings: 0 };
const industrialRanked = sources.filter((row) => row.file.startsWith("growth-global-industrial-")).sort((a, b) => b.acceptedTemplates.industrial - a.acceptedTemplates.industrial || b.industrialFootprintRatio - a.industrialFootprintRatio);
const officeRanked = sources.filter((row) => row.file.startsWith("growth-global-office-") || row.file.includes("reclass-office")).sort((a, b) => b.acceptedTemplates.office - a.acceptedTemplates.office || b.officeFootprintRatio - a.officeFootprintRatio);
const commercialRanked = sources.filter((row) => row.file.startsWith("growth-global-commercial-") || row.file.includes("reclass-commercial")).sort((a, b) => b.acceptedTemplates.commercial - a.acceptedTemplates.commercial || b.commercialFootprintRatio - a.commercialFootprintRatio);
const report = {
  generatedAt: new Date().toISOString(),
  criteria: { industrialTypedBuildingRatio: 0.30, industrialTypedCoverage: 0.025, officeTypedBuildingRatio: 0.25, officeTypedCoverage: 0.05, commercialTypedBuildingRatio: 0.22, commercialTypedCoverage: 0.08, commercialResidentialCoverageMax: 0.35, residentialCoverageMax: 0.30, majorRoadBoundary: true },
  sourceFileCount: sources.length,
  sourceBytes: sources.reduce((sum, row) => sum + row.bytes, 0),
  industrial: { sourceCount: industrialRanked.length, sources: industrialRanked, manualReviewSamples: industrialRanked.slice(0, 16) },
  office: { sourceCount: officeRanked.length, sources: officeRanked, manualReviewSamples: officeRanked.slice(0, 16) },
  commercial: { sourceCount: commercialRanked.length, sources: commercialRanked, manualReviewSamples: commercialRanked.slice(0, 16) },
  notes: [
    "审计逐源统计 building 标签、建筑覆盖和道路数量；最终是否进入模板仍由面级道路闭合、建筑覆盖和用途纯度门槛决定。",
    "人工复核样本按已接受模板数和明确用途覆盖率排序，包含港口、工业园、办公走廊及其住宅混合边缘案例。",
    "没有把低质量或住宅主导源区补进模板；acceptedTemplates 为 0 的源区保留在报告中，便于追溯淘汰原因。"
  ]
};
await fs.mkdir(path.dirname(outputPath), { recursive: true });
await fs.writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ outputPath, sourceFileCount: report.sourceFileCount, sourceBytes: report.sourceBytes, industrialSources: report.industrial.sourceCount, industrialManualSamples: report.industrial.manualReviewSamples.length, commercialSources: report.commercial.sourceCount, commercialManualSamples: report.commercial.manualReviewSamples.length, officeSources: report.office.sourceCount }, null, 2));

