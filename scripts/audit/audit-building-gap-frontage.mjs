import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import fs from 'node:fs/promises';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import {
  generateSingleBuilding,
  generateBuildingsAlongLine,
  generateBuildingsInArea,
} from '../../src/building/src/individual-buildings.mjs';
import { sourceBuildings, isPrimaryBuilding } from '../../src/building/src/source-buildings.mjs';
import { createSeededRandom } from '../../src/building/src/ofmp-generator.mjs';
import { polygonArea, polygonCentroid, selfIntersects } from '../../src/building/src/geometry.mjs';
import { polygon, clip, area, pointDistance, close, lineBuffer } from '../../src/building/src/parcel-geometry.mjs';
import { fillSnapshot } from '../../src/editor/fill/snapshot.js';
import { buildingContext } from '../../src/editor/fill/building-context.js';
import { fillOptions } from '../../src/editor/fill/options.js';
import { createProject, addFeature } from '../../src/editor/model/model.js';
import { addGeneratedBuilding } from '../../src/editor/fill/result.js';
import { pathToFileURL } from 'node:url';
const out = path.resolve('.desktop-test/building-gap-audit');
await fs.mkdir(out, { recursive: true });
const old = await import(
  pathToFileURL(path.resolve('.desktop-test/building-gap-baseline/src/building/src/individual-buildings.mjs'))
);
const cases = [],
  report = { cases, benchmarks: [], trials: [] };
const bounds = (rings) => {
  const p = rings.flat();
  return {
    minX: Math.min(...p.map((q) => q.x)),
    minY: Math.min(...p.map((q) => q.y)),
    maxX: Math.max(...p.map((q) => q.x)),
    maxY: Math.max(...p.map((q) => q.y)),
  };
};
async function save(name, project, rings, detail = {}) {
  const row = { name, pass: true, bounds: bounds(rings), project: path.join(out, name + '.ofmp'), ...detail };
  await fs.writeFile(row.project, JSON.stringify(project));
  cases.push(row);
  await fs.writeFile(path.join(out, 'cases.json'), JSON.stringify(cases, null, 2));
}
const map = JSON.parse(await fs.readFile(path.join(out, 'source.ofmp'))),
  snapshot = fillSnapshot(map),
  japan = JSON.parse(gunzipSync(await fs.readFile('src/building/runtime-data/japan/templates-v1.json.gz'))),
  q = { x: 13965, y: 11566 },
  context = buildingContext(snapshot, fillOptions(), q);
const before = old.generateSingleBuilding(japan, {
    ...context,
    point: q,
    averageArea: 100,
    random: createSeededRandom('actual-gap'),
  }),
  after = generateSingleBuilding(japan, { ...context, point: q, random: createSeededRandom('actual-gap') });
for (const [name, made] of [
  ['gap-before', before],
  ['gap-after', after],
]) {
  const p = structuredClone(map);
  if (made) addGeneratedBuilding(p, made.ring, made.source, { style: 'japan', kind: 'single', seed: 'actual-gap' });
  await save(
    name,
    p,
    [
      [
        { x: 13940, y: 11532 },
        { x: 13984, y: 11587 },
      ],
    ],
    { area: made ? polygonArea(made.ring) : 0, vertices: made?.ring.length, matched: made?.matchedToGap || false },
  );
}
const pack = JSON.parse(gunzipSync(await fs.readFile('src/building/runtime-data/north-america/templates-v1.json.gz')));
// Find a real source block with a long frontage and detached houses on it.
let chosen = null;
for (let ti = 0; ti < Math.min(2500, pack.templates.length) && !chosen; ti++) {
  const t = pack.templates[ti],
    ring = t.ring_dm.map(([x, y]) => ({ x: x / 10, y: y / 10 }));
  for (let i = 1; i < ring.length; i++) {
    const a = ring[i - 1],
      b = ring[i],
      length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length < 140 || length > 400) continue;
    const houses = t.buildings
      .map((building, index) => ({
        building,
        index,
        ring: building.ring_dm.map(([x, y]) => ({ x: x / 10, y: y / 10 })),
      }))
      .filter((x) => isPrimaryBuilding(x.building, x.ring));
    const front = houses.filter((h) => {
      const c = polygonCentroid(h.ring),
        near = Math.min(...ring.slice(1).map((z, k) => pointDistance(c, ring[k], z)));
      return pointDistance(c, a, b) <= near + 0.01 && pointDistance(c, a, b) < 35;
    });
    if (front.length < 7 || front.filter((h) => h.building.tags.building === 'detached').length < 5) continue;
    chosen = { ti, t, ring, a, b, length, front, houses };
    break;
  }
}
if (!chosen) throw Error('No suitable real American source frontage');
const { ti, t, ring, a, b, length, front, houses } = chosen,
  box = bounds([ring]),
  dx = b.x - a.x,
  dy = b.y - a.y,
  ux = dx / length,
  uy = dy / length,
  center = polygonCentroid(ring),
  sign = (center.x - a.x) * -uy + (center.y - a.y) * ux > 0 ? 1 : -1,
  nx = -uy * sign,
  ny = ux * sign,
  move = (p) => ({ x: p.x - box.minX + 70, y: p.y - box.minY + 70 }),
  rr = ring.map(move),
  primary = front.map((h) => polygonArea(h.ring)).sort((a, b) => a - b),
  setbacks = front.map((h) => Math.min(...h.ring.map((q) => pointDistance(q, a, b))) - 4).sort((a, b) => a - b);
const scene = createProject();
scene.extent = { width: box.maxX - box.minX + 140, height: box.maxY - box.minY + 140 };
for (let i = 1; i < rr.length; i++) {
  const f = addFeature(scene, 'street', [rr[i - 1], rr[i]], { name: '住宅街道' });
  f.style.widthM = 8;
}
const original = structuredClone(scene);
for (const h of houses)
  addGeneratedBuilding(
    original,
    h.ring.map(move),
    { tags: h.building.tags, template: ti, building: h.index },
    { style: 'north-america', kind: 'source' },
  );
const obstacles = houses.filter((h) => !front.includes(h)).map((h) => polygon([h.ring.map(move)])),
  roads = [{ points: rr, widthM: 8, role: 'road' }],
  available = [polygon([rr])],
  guide = (distance) => [
    move({ x: a.x + ux * 8 + nx * distance, y: a.y + uy * 8 + ny * distance }),
    move({ x: b.x - ux * 8 + nx * distance, y: b.y - uy * 8 + ny * distance }),
  ],
  line = guide(5),
  base = {
    available,
    roads,
    obstacles,
    averageArea: 125,
    houseGap: 4,
    roadClearance: 6,
    sizeRandomness: 0.25,
    similarity: 0.75,
  };
report.realSource = {
  style: 'north-america',
  template: ti,
  originalHouses: front.length,
  length,
  medianArea: primary[primary.length >> 1],
  medianRoadEdgeSetback: setbacks[setbacks.length >> 1],
  license: pack.license,
  attribution: pack.attribution,
};
const frame = [move(a), move(b), ...front.flatMap((h) => h.ring.map(move))];
await save('american-source', original, [frame], report.realSource);
for (const [areaValue, gap, clearance] of [
  [100, 3, 4],
  [125, 4, 6],
  [150, 6, 8],
]) {
  const settings = {
    ...base,
    averageArea: areaValue,
    houseGap: gap,
    roadClearance: clearance,
    random: createSeededRandom('american-row'),
  };
  const start = performance.now(),
    made = generateBuildingsAlongLine(pack, line, settings),
    ms = performance.now() - start;
  assert.ok(made.buildings.length >= 5, `real American row produced only ${made.buildings.length} houses`);
  const p = structuredClone(scene);
  for (const h of houses.filter((h) => !front.includes(h)))
    addGeneratedBuilding(
      p,
      h.ring.map(move),
      { tags: h.building.tags, template: ti, building: h.index },
      { style: 'north-america', kind: 'source' },
    );
  for (let i = 0; i < made.buildings.length; i++)
    addGeneratedBuilding(p, made.buildings[i], made.source[i], { style: 'north-america', kind: 'line' });
  const areas = made.buildings.map(polygonArea),
    overlap = made.buildings.reduce((sum, r) => sum + area(clip.intersection([polygon([r])], obstacles)), 0);
  report.trials.push({
    area: areaValue,
    gap,
    clearance,
    count: made.buildings.length,
    meanArea: areas.reduce((a, b) => a + b, 0) / (areas.length || 1),
    ms,
    overlap,
  });
  await save('american-row-' + areaValue, p, [frame], report.trials.at(-1));
}
async function oldTiming(line, settings) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./building-row-baseline-worker.mjs', import.meta.url), {
      workerData: {
        root: path.resolve('.desktop-test/building-gap-baseline'),
        pack: path.resolve('src/building/runtime-data/north-america/templates-v1.json.gz'),
      },
    });
    let timer = setTimeout(() => {
      worker.terminate();
      resolve({ timeoutMs: 20000, stage: 'source preparation' });
    }, 20000);
    worker.on('error', reject);
    worker.on('message', (message) => {
      if (message.ready) {
        clearTimeout(timer);
        timer = setTimeout(() => {
          worker.terminate();
          resolve({ timeoutMs: 10000, stage: 'generation' });
        }, 10000);
        worker.postMessage({ line, settings });
      } else {
        clearTimeout(timer);
        worker.terminate();
        resolve(message);
      }
    });
  });
}
sourceBuildings(pack);
for (const [caseName, guideLine, settings] of [
  ['real-frontage', line, base],
  [
    '1km-near-road',
    [
      { x: 10, y: 6 },
      { x: 1010, y: 6 },
    ],
    {
      available: [
        polygon([
          [
            { x: 0, y: -20 },
            { x: 1020, y: -20 },
            { x: 1020, y: 80 },
            { x: 0, y: 80 },
            { x: 0, y: -20 },
          ],
        ]),
      ],
      roads: [
        {
          role: 'road',
          widthM: 10,
          points: [
            { x: 0, y: 0 },
            { x: 1020, y: 0 },
          ],
        },
      ],
      averageArea: 125,
      houseGap: 4,
    },
  ],
]) {
  const before = await oldTiming(guideLine, settings);
  report.benchmarks.push({ version: 'before', case: caseName, ...before });
  for (let i = 0; i < 3; i++) {
    const start = performance.now(),
      r = generateBuildingsAlongLine(pack, guideLine, { ...settings, random: createSeededRandom('bench') });
    report.benchmarks.push({
      version: 'after',
      case: caseName,
      ms: performance.now() - start,
      count: r.buildings.length,
    });
  }
}
await fs.writeFile(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
