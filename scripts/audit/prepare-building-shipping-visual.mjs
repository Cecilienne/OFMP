import fs from 'node:fs/promises';
import path from 'node:path';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { createProject, addFeature } from '../../src/editor/model/model.js';
import { fillSnapshot } from '../../src/editor/fill/snapshot.js';
import { regionalIndex } from '../../src/editor/fill/regional-index.js';
import { contains, close, pointDistance } from '../../src/building/src/parcel-geometry.mjs';
const out = path.resolve('.desktop-test/building-shipping-visual-audit');
await fs.mkdir(out, { recursive: true });
const base = JSON.parse(await fs.readFile('.desktop-test/building-gap-audit/cases.json')),
  commercial = JSON.parse(await fs.readFile('.desktop-test/commercial-fill-audit/cases.json')),
  before = JSON.parse(await fs.readFile('.desktop-test/commercial-fill-baseline/cases.json'));
const cases = base.filter((c) => ['gap-before', 'gap-after', 'american-source', 'american-row-150'].includes(c.name));
cases.push(
  {
    ...before[0],
    name: 'commercial-before',
    project: path.resolve('.desktop-test/commercial-fill-baseline/commercial-0.ofmp'),
  },
  { ...commercial[0], name: 'commercial-after' },
);
const save = async (name, p, bounds, preview) => {
  const file = path.join(out, name + '.ofmp');
  await fs.writeFile(file, JSON.stringify(p));
  cases.push({ name, pass: true, project: file, bounds, preview });
};
const triangle = createProject();
triangle.extent = { width: 300, height: 220 };
addFeature(
  triangle,
  'tertiary',
  [
    { x: 20, y: 20 },
    { x: 240, y: 20 },
    { x: 160, y: 170 },
    { x: 20, y: 20 },
  ],
  { style: { widthM: 8 } },
);
triangle.extensions.smartFill = {
  mode: 'land',
  landLayer: 'residential',
  land: { ignoreLowRoads: false, randomness: 0, setback: 1, simplify: 0.7, minWidth: 8 },
};
await save(
  'land-straight-polygon',
  triangle,
  { minX: 20, minY: 20, maxX: 240, maxY: 170 },
  { mode: 'land', point: { x: 150, y: 70 } },
);
const whole = createProject();
whole.extent = { width: 300, height: 200 };
addFeature(whole, 'residential', [
  { x: 50, y: 50 },
  { x: 250, y: 50 },
  { x: 250, y: 150 },
  { x: 50, y: 150 },
]);
whole.extensions.smartFill = {
  mode: 'building',
  buildingLayer: 'building',
  building: { buildingMode: 'land', maxBlockArea: 10000, style: 'japan' },
};
await save(
  'whole-block-not-5000',
  whole,
  { minX: 50, minY: 50, maxX: 250, maxY: 150 },
  { mode: 'building', point: { x: 150, y: 100 } },
);
const remaining = JSON.parse(await fs.readFile(commercial[0].project)),
  snapshot = fillSnapshot(remaining),
  settings = { ignoreLowRoads: false, style: 'global-commercial', buildingMode: 'block' },
  index = regionalIndex(snapshot, settings, 'building', { x: 14190, y: 10460 }),
  face = index.faces
    .filter((f) => contains([f.ring], { x: 14190, y: 10460 }))
    .sort((a, b) => a.centerlineAreaM2 - b.centerlineAreaM2)[0],
  buildings = snapshot.features.filter((f) => f.role === 'building').map((f) => f.rings),
  roads = index.roads;
let selected = null;
for (let x = commercial[0].bounds.minX + 10; x < commercial[0].bounds.maxX - 10; x += 4)
  for (let y = commercial[0].bounds.minY + 10; y < commercial[0].bounds.maxY - 10; y += 4) {
    const q = { x, y };
    if (!contains([face.ring], q) || buildings.some((r) => contains(r, q))) continue;
    let distance = Infinity;
    for (const r of buildings)
      for (const chain of r) {
        const ring = close(chain);
        for (let i = 1; i < ring.length; i++) distance = Math.min(distance, pointDistance(q, ring[i - 1], ring[i]));
      }
    for (const road of roads)
      for (let i = 1; i < road.points.length; i++)
        distance = Math.min(distance, pointDistance(q, road.points[i - 1], road.points[i]) - road.widthM / 2);
    if (!selected || distance > selected.distance) selected = { q, distance };
  }
if (!selected) throw Error('No free courtyard point');
remaining.extensions.smartFill = { mode: 'building', buildingLayer: 'building', building: settings };
await save('remaining-empty-pocket', remaining, commercial[0].bounds, { mode: 'building', point: selected.q });
console.log('Remaining empty pocket', selected);
await fs.writeFile(path.join(out, 'cases.json'), JSON.stringify(cases, null, 2));
console.log('Prepared', cases.length, 'native visual cases');
