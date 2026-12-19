import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { classifyBuilding, isHighRiseBuilding } from '../../../src/building/src/global-style-classifier.mjs';
const root = path.resolve('../OFMP-archive-2026-11-06/deprecated/tools-building_generater');
const sourceDir = path.join(root, 'process/source');
const catalogPath = path.join(root, 'process/catalog/growth-areas.json');
const outPrefix = 'derived-global-v6-reclass-';
const maxOffice = 1200;
const maxCommercial = 1800;
const files = (await fs.readdir(sourceDir)).filter((name) => /^derived-global-office-\d+\.json\.gz$/i.test(name));
function ringArea(geometry) {
  if (!Array.isArray(geometry) || geometry.length < 4) return 0;
  const mx = 111320 * Math.cos(geometry[0].lat * Math.PI / 180);
  let sum = 0;
  for (let i = 0; i < geometry.length; i += 1) {
    const a = geometry[i]; const b = geometry[(i + 1) % geometry.length];
    sum += (a.lon * mx) * (b.lat * 111320) - (b.lon * mx) * (a.lat * 111320);
  }
  return Math.abs(sum) / 2;
}
function boxArea(box) {
  const lat = (box[0] + box[2]) / 2;
  return Math.max(1, (box[2] - box[0]) * 111320 * (box[3] - box[1]) * 111320 * Math.cos(lat * Math.PI / 180));
}
function evidence(payload) {
  const buildings = (payload.elements ?? []).filter((e) => e.tags?.building && e.geometry?.length >= 4);
  if (buildings.length < 2) return null;
  let all = 0; let office = 0; let commercial = 0; let residential = 0; let highRise = 0;
  let officeCount = 0; let commercialCount = 0;
  for (const building of buildings) {
    const footprint = ringArea(building.geometry); const tags = building.tags ?? {};
    all += footprint;
    const officeClass = classifyBuilding(tags, 'global-office');
    const commercialClass = classifyBuilding(tags, 'global-commercial');
    if (officeClass.typed) { office += footprint; officeCount += 1; }
    if (commercialClass.typed) { commercial += footprint; commercialCount += 1; }
    if (officeClass.residential) residential += footprint;
    if (isHighRiseBuilding(tags)) highRise += footprint;
  }
  const points = buildings.flatMap((building) => building.geometry);
  const bbox = [Math.min(...points.map((p) => p.lat)), Math.min(...points.map((p) => p.lon)), Math.max(...points.map((p) => p.lat)), Math.max(...points.map((p) => p.lon))];
  return { buildings, bbox, buildingCoverage: all / boxArea(bbox), officeFootprintRatio: office / Math.max(1, all), commercialFootprintRatio: commercial / Math.max(1, all), residentialFootprintRatio: residential / Math.max(1, all), highRiseFootprintRatio: highRise / Math.max(1, all), officeBuildingCount: officeCount, commercialBuildingCount: commercialCount };
}
const office = []; const commercial = [];
for (const file of files) {
  let payload;
  try { payload = JSON.parse(zlib.gunzipSync(await fs.readFile(path.join(sourceDir, file))).toString('utf8')); } catch { continue; }
  const e = evidence(payload); if (!e) continue;
  const officePass = e.officeFootprintRatio >= 0.03 && e.highRiseFootprintRatio >= 0.005 && e.residentialFootprintRatio <= 0.55 && e.officeBuildingCount >= 1 && e.buildingCoverage >= 0.006;
  const commercialPass = e.commercialFootprintRatio >= 0.12 && e.residentialFootprintRatio <= 0.45 && e.commercialBuildingCount >= 2 && e.buildingCoverage >= 0.06 && e.highRiseFootprintRatio <= 0.25 && e.officeFootprintRatio <= 0.20;
  const row = { file, payload, ...e, scoreOffice: e.highRiseFootprintRatio * 4 + e.officeFootprintRatio * 2 + e.buildingCoverage, scoreCommercial: e.buildingCoverage * 2 + e.commercialFootprintRatio * 3 - e.highRiseFootprintRatio };
  if (officePass) office.push(row);
  if (commercialPass && !officePass) commercial.push(row);
}
office.sort((a, b) => b.scoreOffice - a.scoreOffice || a.file.localeCompare(b.file));
commercial.sort((a, b) => b.scoreCommercial - a.scoreCommercial || a.file.localeCompare(b.file));
const selected = { office: office.slice(0, maxOffice), commercial: commercial.slice(0, maxCommercial) };
const oldCatalog = JSON.parse(await fs.readFile(catalogPath, 'utf8'));
const keptCatalog = oldCatalog.filter((row) => !row.id.startsWith(outPrefix));
const generated = []; let sequence = 1;
for (const [style, rows] of Object.entries(selected)) {
  for (const row of rows) {
    const id = `${outPrefix}${style}-${String(sequence).padStart(4, '0')}`; sequence += 1;
    const clean = { version: row.payload.version ?? '0.6', generator: 'OFMP-reclassified-from-downloaded-OSM-window', osm3s: row.payload.osm3s ?? { timestamp_osm_base: 'unknown' }, elements: row.payload.elements ?? [], sourceTimestamps: row.payload.osm3s?.timestamp_osm_base ? [row.payload.osm3s.timestamp_osm_base] : [] };
    await fs.writeFile(path.join(sourceDir, `${id}.json.gz`), zlib.gzipSync(JSON.stringify(clean), { level: 9 }));
    generated.push({ id, styleFamily: style === 'office' ? 'global-office' : 'global-commercial', morphologyGroup: style === 'office' ? 'office-high-rise' : 'downtown-commercial', city: 'global legacy sample', district: `reclassified OSM window from ${row.file.replace(/\.json\.gz$/, '')}`, role: 'train', bbox: row.bbox, sourceOrigin: row.file, sourceDerivation: 'reclassified-downloaded-osm-window', sourceEvidenceVersion: 'global-style-purity-v6-office-vs-downtown-commercial', typedBuildingCount: style === 'office' ? row.officeBuildingCount : row.commercialBuildingCount, typedBuildingRatio: Number(((style === 'office' ? row.officeBuildingCount : row.commercialBuildingCount) / row.buildings.length).toFixed(4)), typedFootprintRatio: Number((style === 'office' ? row.officeFootprintRatio : row.commercialFootprintRatio).toFixed(4)), residentialFootprintRatio: Number(row.residentialFootprintRatio.toFixed(4)), buildingCoverage: Number(row.buildingCoverage.toFixed(4)), highRiseFootprintRatio: Number(row.highRiseFootprintRatio.toFixed(4)), commercialFootprintRatio: Number(row.commercialFootprintRatio.toFixed(4)) });
  }
}
await fs.writeFile(catalogPath, JSON.stringify([...keptCatalog, ...generated], null, 2) + '\n');
const manual = { generatedAt: new Date().toISOString(), classifier: 'global-style-purity-v6-office-vs-downtown-commercial', method: { office: 'explicit office evidence plus high-rise footprint >=0.5%, office footprint >=3%, residential footprint <=55%, coverage >=0.6%', commercial: 'retail/commercial evidence >=12% footprint, >=2 typed buildings, coverage >=6%, residential <=45%, high-rise <=25%, office <=20%' }, counts: { scanned: files.length, officeCandidates: office.length, commercialCandidates: commercial.length, officeSelected: selected.office.length, commercialSelected: selected.commercial.length }, samples: { office: selected.office.slice(0, 12).map((r) => ({ source: r.file, bbox: r.bbox, buildings: r.buildings.length, buildingCoverage: r.buildingCoverage, officeFootprintRatio: r.officeFootprintRatio, highRiseFootprintRatio: r.highRiseFootprintRatio, residentialFootprintRatio: r.residentialFootprintRatio })), commercial: selected.commercial.slice(0, 12).map((r) => ({ source: r.file, bbox: r.bbox, buildings: r.buildings.length, buildingCoverage: r.buildingCoverage, commercialFootprintRatio: r.commercialFootprintRatio, highRiseFootprintRatio: r.highRiseFootprintRatio, residentialFootprintRatio: r.residentialFootprintRatio })) } };
await fs.mkdir(path.join(root, 'process/qa/global'), { recursive: true });
await fs.writeFile(path.join(root, 'process/qa/global/global-employment-manual-audit.json'), JSON.stringify(manual, null, 2) + '\n');
console.log(JSON.stringify(manual.counts, null, 2));
