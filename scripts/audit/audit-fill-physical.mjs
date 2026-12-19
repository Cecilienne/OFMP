import fs from 'node:fs/promises';
import path from 'node:path';
import { webcrypto, createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { executeFill } from '../../src/editor/fill/worker.js';
import { fillSnapshot } from '../../src/editor/fill/snapshot.js';
import { addGeneratedBuilding } from '../../src/editor/fill/result.js';
import { createProject, addFeature } from '../../src/editor/model/model.js';
import { parcelIndex, excludePhysicalRoads } from '../../src/editor/fill/parcels.js';
import { area, polygon, clip } from '../../src/editor/fill/geometry.js';
import { selfIntersects } from '../../src/building/src/geometry.mjs';
import { ringsOverlap } from '../../src/building/src/ofmp-generator.mjs';
globalThis.crypto ??= webcrypto;
const output = path.resolve('.desktop-test/fill-physical-audit');
await fs.mkdir(output, { recursive: true });
const bytes = await fs.readFile('.desktop-test/fill-generation-audit/source.ofmp'),
  original = JSON.parse(bytes),
  snapshot = fillSnapshot(original, 0, 1);
const candidates = JSON.parse(
  await fs.readFile('.desktop-test/fill-generation-audit/physical-candidates.json', 'utf8'),
);
const selected = candidates
  .filter((a) => a.area > 3000 && a.area < 12000 && a.occupied > 0)
  .filter((a, i) => i % 7 === 0)
  .slice(0, 9);
const baseline = await import(
  pathToFileURL(path.resolve('.desktop-test/fill-physical-baseline/src/editor/fill/worker.js'))
);
const performanceReport = {
  map: {
    features: original.features.length,
    nodes: Object.keys(original.nodes).length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  },
};
for (const [name, worker] of [
  ['before', baseline.executeFill],
  ['after', executeFill],
]) {
  const trace = [];
  for (const [i, row] of selected.entries()) {
    const started = performance.now();
    const target = await worker({
      ...(i === 0 ? { snapshot } : {}),
      revision: 'physical-hover-' + name,
      mode: 'building',
      options: { ignoreLowRoads: false },
      point: row.point,
      previewOnly: true,
    });
    trace.push({ point: row.point, ms: performance.now() - started, area: target?.area });
  }
  const warm = trace
    .slice(1)
    .map((r) => r.ms)
    .sort((a, b) => a - b);
  performanceReport[name] = { cold: trace[0].ms, p95: warm[Math.floor((warm.length - 1) * 0.95)], trace };
  console.log('PERFORMANCE', name, performanceReport[name].cold, performanceReport[name].p95);
}
await fs.writeFile(path.join(output, 'performance.json'), JSON.stringify(performanceReport, null, 2));
const cases = [
  { name: 'real-japan', style: 'japan', point: { x: 14634.720578906452, y: 10496.276877670824 } },
  { name: 'real-europe', style: 'europe', point: { x: 14357.8079487516, y: 10501.955687848484 } },
  { name: 'real-commercial', style: 'global-commercial', point: { x: 14574.863330427372, y: 10470.126688874181 } },
  { name: 'edge-straight', style: 'north-america', point: { x: 700, y: 640 }, edge: 'straight' },
  { name: 'edge-curve', style: 'japan', point: { x: 700, y: 660 }, edge: 'curve' },
];
for (const row of cases) {
  const project = row.edge ? createProject() : structuredClone(original);
  if (row.edge) {
    project.extent = { width: 2000, height: 1400 };
    addFeature(
      project,
      'tertiary',
      row.edge === 'curve'
        ? [
            { x: 100, y: 600 },
            { x: 500, y: 600 },
            { x: 760, y: 650 },
            { x: 1000, y: 780 },
            { x: 1600, y: 820 },
          ]
        : [
            { x: 100, y: 600 },
            { x: 1600, y: 600 },
          ],
      { extensions: { smartRoad: { enabled: false } }, style: { widthM: 20 } },
    );
  }
  const map = fillSnapshot(project, 0, 1),
    options = { ignoreLowRoads: false, style: row.style, maxBlockArea: row.edge ? 10000 : 90000 },
    index = parcelIndex(map, options, 'building');
  const request = {
    snapshot: map,
    revision: row.name,
    mode: 'building',
    options,
    point: row.point,
    seed: 'physical-' + row.name,
    targetSeed: 'physical-' + row.name,
  };
  const started = performance.now();
  try {
    const result = await executeFill(request);
    row.ms = performance.now() - started;
    row.count = result.buildings.length;
    row.kind = result.kind;
    row.area = result.area;
    row.adjustments = result.adjustments;
    row.deleted = result.deleted;
    const masks = result.buildings.map((r) => polygon([r])),
      allArea = masks.reduce((sum, ring) => sum + area([ring]), 0),
      clear = excludePhysicalRoads(index, masks);
    row.roadOverlapArea = allArea - area(clear);
    row.selfIntersections = result.buildings.filter(selfIntersects).length;
    row.buildingOverlaps = 0;
    for (let i = 0; i < result.buildings.length; i++)
      for (let j = 0; j < i; j++) if (ringsOverlap(result.buildings[i], result.buildings[j])) row.buildingOverlaps++;
    row.types = {};
    for (let i = 0; i < result.buildings.length; i++) {
      const f = addGeneratedBuilding(project, result.buildings[i], result.source[i], result);
      row.types[f.category] = (row.types[f.category] || 0) + 1;
    }
    const pts = result.buildings.flat();
    row.bounds = {
      minX: Math.min(...pts.map((p) => p.x)),
      maxX: Math.max(...pts.map((p) => p.x)),
      minY: Math.min(...pts.map((p) => p.y)),
      maxY: Math.max(...pts.map((p) => p.y)),
    };
    row.project = path.join(output, row.name + '.ofmp');
    await fs.writeFile(row.project, JSON.stringify(project));
    row.pass = row.count > 0 && row.roadOverlapArea < 0.05 && row.selfIntersections === 0 && row.buildingOverlaps === 0;
  } catch (error) {
    row.pass = false;
    row.error = error.stack;
  }
  console.log('GENERATION', JSON.stringify({ ...row, adjustments: row.adjustments?.length }));
  await fs.writeFile(path.join(output, 'cases.json'), JSON.stringify(cases, null, 2));
}
if (
  cases.some((r) => !r.pass) ||
  performanceReport.after.p95 >= 250 ||
  performanceReport.after.p95 > performanceReport.before.p95 / 2
)
  process.exitCode = 1;
