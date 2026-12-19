import fs from 'node:fs/promises';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { fillSnapshot } from '../../src/editor/fill/snapshot.js';
import { parcelIndex, parcelAt } from '../../src/editor/fill/parcels.js';
import { executeFill } from '../../src/editor/fill/worker.js';
import { preparePack } from '../../src/building/src/ofmp-generator.mjs';
import { polygonCentroid, polygonArea } from '../../src/building/src/geometry.mjs';
import { contains, polygon, area, clip } from '../../src/editor/fill/geometry.js';
import { addGeneratedBuilding } from '../../src/editor/fill/result.js';
const dir = path.resolve('.desktop-test/commercial-fill-audit');
await fs.mkdir(dir, { recursive: true });
const p = JSON.parse(await fs.readFile('.desktop-test/building-gap-audit/source.ofmp')),
  q = { x: 14190, y: 10460 },
  settings = { ignoreLowRoads: false, style: 'global-commercial', buildingMode: 'block' };
const logFile = path.join(dir, 'progress.txt');
await fs.writeFile(logFile, '');
const oldLog = console.log;
console.log = (...items) => {
  oldLog(...items);
  fs.appendFile(logFile, items.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ') + '\n');
};
console.log('INDEX');
let start = performance.now();
const s = fillSnapshot(p),
  index = parcelIndex(s, settings, 'building'),
  face = index.faces.filter((f) => contains([f.ring], q)).sort((a, b) => a.centerlineAreaM2 - b.centerlineAreaM2)[0];
console.log('INDEX ms', performance.now() - start, 'face', face.centerlineAreaM2);
const removed = s.features
  .filter((f) => f.role === 'building' && contains([face.ring], polygonCentroid([...f.rings[0], f.rings[0][0]])))
  .map((f) => f.id);
p.features = p.features.filter((f) => !removed.includes(f.id));
await fs.writeFile(path.join(dir, 'empty.ofmp'), JSON.stringify(p));
console.log('removed buildings', removed.length);
const snapshot = fillSnapshot(p),
  report = { removed: removed.length, cases: [], timings: [] };
let templates;
async function loadPack() {
  if (templates) return templates;
  const t = performance.now();
  templates = JSON.parse(gunzipSync(await fs.readFile('src/building/runtime-data/global-commercial/templates-v1.json.gz')));
  console.log('DECODE', performance.now() - t);
  preparePack(templates);
  console.log('PREPARED', performance.now() - t);
  return templates;
}
for (let i = 0; i < 2; i++) {
  const start = performance.now();
  console.log('START', i);
  const result = await executeFill(
    { snapshot, revision: 'commercial-test', mode: 'building', options: settings, point: q, seed: 'commercial-' + i },
    {
      loadPack,
      onPlan: (p) => console.log('PLAN', p.area, p.kind, 'ms', performance.now() - start),
      onStage: (s) => console.log('STAGE', s, performance.now() - start),
    },
  );
  const values = result.buildings.map(polygonArea).sort((a, b) => a - b),
    detail = {
      seed: i,
      ms: performance.now() - start,
      kind: result.kind,
      strategy: result.strategy,
      count: values.length,
      minArea: values[0],
      medianArea: values[values.length >> 1],
      coverage: values.reduce((s, a) => s + a, 0) / result.area,
      sources: [...new Set(result.source.map((s) => s.template))],
      adjustments: result.adjustments.length,
      deleted: result.deleted,
    };
  console.log('RESULT', JSON.stringify(detail));
  const project = structuredClone(p);
  for (let j = 0; j < result.buildings.length; j++)
    addGeneratedBuilding(project, result.buildings[j], result.source[j], result);
  const file = path.join(dir, 'commercial-' + i + '.ofmp');
  await fs.writeFile(file, JSON.stringify(project));
  const pts = face.ring;
  report.cases.push({
    name: 'commercial-' + i,
    pass: true,
    project: file,
    count: values.length,
    bounds: {
      minX: Math.min(...pts.map((q) => q.x)),
      minY: Math.min(...pts.map((q) => q.y)),
      maxX: Math.max(...pts.map((q) => q.x)),
      maxY: Math.max(...pts.map((q) => q.y)),
    },
  });
  report.timings.push(detail);
  await fs.writeFile(path.join(dir, 'report.json'), JSON.stringify(report, null, 2));
  await fs.writeFile(path.join(dir, 'cases.json'), JSON.stringify(report.cases, null, 2));
}
