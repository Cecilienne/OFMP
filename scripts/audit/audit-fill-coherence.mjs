import fs from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { webcrypto, createHash } from 'node:crypto';
import { fillSnapshot } from '../../src/editor/fill/snapshot.js';
import { parcelIndex, parcelAt } from '../../src/editor/fill/parcels.js';
import { localRegions } from '../../src/editor/fill/local-regions.js';
import { executeFill } from '../../src/editor/fill/worker.js';
import { polygon, points, area, contains, close } from '../../src/editor/fill/geometry.js';
import { polygonCentroid, selfIntersects } from '../../src/building/src/geometry.mjs';
import { createProject, addFeature } from '../../src/editor/model/model.js';
import { addGeneratedBuilding } from '../../src/editor/fill/result.js';
globalThis.crypto ??= webcrypto;
const output = path.resolve('.desktop-test/fill-coherence-audit');
await fs.mkdir(output, { recursive: true });
const bytes = await fs.readFile('C:/Users/18169/Downloads/玭城.ofmp'),
  source = JSON.parse(bytes);
await fs.writeFile(path.join(output, 'source.ofmp'), bytes);
const snapshot = fillSnapshot(source, 0, 1),
  baselineRoot = path.resolve('.desktop-test/fill-coherence-baseline'),
  oldLocal = (await import(pathToFileURL(path.join(baselineRoot, 'src/editor/fill/local-regions.js')))).localRegions,
  oldWorker = (await import(pathToFileURL(path.join(baselineRoot, 'src/editor/fill/worker.js')))).executeFill;
const cases = [],
  report = {
    features: source.features.length,
    nodes: Object.keys(source.nodes).length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    geometry: [],
    cases,
  };
function bbox(rings) {
  const pts = rings.flat();
  return {
    minX: Math.min(...pts.map((p) => p.x)),
    minY: Math.min(...pts.map((p) => p.y)),
    maxX: Math.max(...pts.map((p) => p.x)),
    maxY: Math.max(...pts.map((p) => p.y)),
  };
}
async function save(name, project, rings, detail = {}) {
  const row = { name, pass: true, bounds: bbox(rings), project: path.join(output, name + '.ofmp'), ...detail };
  await fs.writeFile(row.project, JSON.stringify(project));
  cases.push(row);
  await fs.writeFile(path.join(output, 'cases.json'), JSON.stringify(cases, null, 2));
  console.log('CASE', JSON.stringify(row));
}
const opts = { ignoreLowRoads: false, excludeLand: true, excludeBuildings: true, seed: 'coherent-land' };
const index = parcelIndex(snapshot, opts, 'land');
let reviewed = 0,
  land = null;
for (const face of index.faces) {
  const q = polygonCentroid(face.ring);
  if (q.x < 13400 || q.x > 14600 || q.y < 10800 || q.y > 12350) continue;
  const t = parcelAt(index, q);
  if (!t || t.area < 150 || t.area > 20000) continue;
  reviewed++;
  for (const ring of t.rings)
    if (selfIntersects(ring)) report.geometry.push({ point: q, problem: 'self-intersection' });
  if (!land && t.rings[0].length > 8) {
    const old = oldLocal(t.geometry, opts),
      part = old.find((p) => contains(p, q));
    if (part && area([polygon(part)]) < t.area * 0.6) land = { q, target: t, before: part };
  }
  if (reviewed >= 160 && land) break;
}
report.reviewed = reviewed;
if (land) {
  const before = structuredClone(source),
    after = structuredClone(source);
  addFeature(before, 'residential', land.before[0].slice(0, -1));
  addFeature(after, 'residential', land.target.rings[0].slice(0, -1));
  await save('land-before-fragment', before, land.target.rings, {
    point: land.q,
    area: area([polygon(land.before)]),
    count: 1,
  });
  await save('land-after-whole', after, land.target.rings, { point: land.q, area: land.target.area, count: 1 });
  const map = structuredClone(source),
    made = await executeFill({
      snapshot,
      revision: 'real-single-context',
      mode: 'building',
      options: { buildingMode: 'single', style: 'japan' },
      point: land.q,
      seed: 'real-single',
    });
  for (let i = 0; i < made.buildings.length; i++) addGeneratedBuilding(map, made.buildings[i], made.source[i], made);
  await save('single-real-gap', map, land.target.rings, { point: land.q, count: made.buildings.length });
} else report.geometry.push({ problem: 'could not locate a real formerly fragmented land region' });
// Same small China plot, same seed, before and after. Its old source contains
// two 5 m² round tower footprints; the new result must contain a main building.
const tiny = createProject();
tiny.extent = { width: 260, height: 220 };
const tinySnap = fillSnapshot(tiny),
  china = JSON.parse(gunzipSync(await fs.readFile('src/building/runtime-data/china/templates-v1.json.gz'))),
  ring = close(china.templates[84].ring_dm.map(([x, y]) => ({ x: 110 + x / 10, y: 120 + y / 10 }))),
  tinyPoint = polygonCentroid(ring);
let oldTiny = null,
  seed = '';
for (let i = 0; i < 40; i++) {
  seed = 'china-small-' + i;
  try {
    const r = await oldWorker({
      snapshot: tinySnap,
      revision: 'tiny-china',
      mode: 'building',
      options: { buildingMode: 'draw', style: 'china' },
      rings: [ring],
      point: tinyPoint,
      seed,
    });
    if (r.buildings.length === 2 && r.buildings.every((b) => area([polygon([b])]) < 12)) {
      oldTiny = r;
      break;
    }
  } catch {}
}
const made = await executeFill({
  snapshot: tinySnap,
  revision: 'tiny-china-new',
  mode: 'building',
  options: { buildingMode: 'draw', style: 'china' },
  rings: [ring],
  point: tinyPoint,
  seed,
});
for (const [name, result] of [...(oldTiny ? [['china-small-before', oldTiny]] : []), ['china-small-after', made]]) {
  const p = structuredClone(tiny);
  for (let i = 0; i < result.buildings.length; i++)
    addGeneratedBuilding(p, result.buildings[i], result.source[i], result);
  await save(name, p, [ring], {
    count: result.buildings.length,
    areas: result.buildings.map((b) => area([polygon([b])])),
  });
}
// Real street geometry and its existing buildings: offset a guide line onto
// either side, keeping all original obstacles.
const street = source.features.find((f) => f.name === '罗龙路' && f.nodes.length > 100),
  pathPoints = street?.nodes.map((n) => source.nodes[n]).filter(Boolean) || [];
let rowDone = false;
for (const sign of [1, -1]) {
  if (rowDone) break;
  for (let start = 10; start < Math.min(pathPoints.length - 12, 90); start += 15) {
    const chain = pathPoints.slice(start, start + 12),
      line = chain.map((p, i) => {
        const a = chain[Math.max(0, i - 1)],
          b = chain[Math.min(chain.length - 1, i + 1)],
          len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        return { x: p.x - ((b.y - a.y) / len) * sign * 15, y: p.y + ((b.x - a.x) / len) * sign * 15 };
      });
    try {
      const r = await executeFill({
        snapshot,
        revision: 'real-along-line',
        mode: 'building',
        options: { buildingMode: 'line', style: 'japan', houseArea: 85, houseGap: 4, houseSimilarity: 0.6 },
        line,
        point: line[0],
        seed: 'real-row',
      });
      if (r.buildings.length < 5) continue;
      const p = structuredClone(source);
      for (let i = 0; i < r.buildings.length; i++) addGeneratedBuilding(p, r.buildings[i], r.source[i], r);
      await save('line-real-street', p, r.buildings, { count: r.buildings.length, line });
      rowDone = true;
      break;
    } catch {}
  }
}
if (!rowDone) report.geometry.push({ problem: 'no useful along-line result on the real street' });
// Check a compact fringe near the same road without collecting detached bits.
let edgeDone = false;
for (let i = 20; i < Math.min(pathPoints.length - 2, 140) && !edgeDone; i += 7) {
  for (const sign of [-1, 1]) {
    const a = pathPoints[i],
      b = pathPoints[i + 1],
      len = Math.hypot(b.x - a.x, b.y - a.y) || 1,
      q = { x: a.x - ((b.y - a.y) / len) * sign * 24, y: a.y + ((b.x - a.x) / len) * sign * 24 },
      request = {
        snapshot,
        revision: 'real-edge-small',
        mode: 'building',
        options: { buildingMode: 'block', style: 'japan', maxBlockArea: 3000 },
        point: q,
        targetSeed: 'small-edge',
        seed: 'small-edge',
      };
    try {
      const preview = await executeFill({ ...request, previewOnly: true });
      if (preview?.kind !== 'city-edge' || preview.area > 9000) continue;
      const r = await executeFill(request);
      if (!r.buildings.length) continue;
      const p = structuredClone(source);
      for (let k = 0; k < r.buildings.length; k++) addGeneratedBuilding(p, r.buildings[k], r.source[k], r);
      await save('city-edge-real', p, preview.rings, { count: r.buildings.length, area: preview.area, point: q });
      edgeDone = true;
      break;
    } catch {}
  }
}
if (!edgeDone) report.geometry.push({ problem: 'could not obtain a compact real fringe' });
await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
console.log('AUDIT', JSON.stringify({ reviewed, errors: report.geometry, cases: cases.length }));
if (report.geometry.length) process.exitCode = 1;
