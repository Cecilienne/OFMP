import fs from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { webcrypto } from 'node:crypto';
import { polygon, points, area, clip, contains, close } from '../../src/editor/fill/geometry.js';
import { simplifyLandRings } from '../../src/editor/fill/land-simplification.js';
import { generateBuildingsAlongLine } from '../../src/building/src/individual-buildings.mjs';
import { createSeededRandom } from '../../src/building/src/ofmp-generator.mjs';
globalThis.crypto ??= webcrypto;
const base = '.desktop-test/infill-shapes-2026-10-30/',
  references = JSON.parse(fs.readFileSync(base + 'osm-samples.json'));
const stats = [];
for (const sample of references.samples) {
  const buildings = sample.buildings.map((f) => polygon([f.ring])),
    available = clip.difference([polygon([sample.ring])], buildings),
    parts = points(available);
  if (!parts.length) continue;
  const coords = parts.flat(2),
    b = {
      x: Math.min(...coords.map((p) => p.x)),
      y: Math.min(...coords.map((p) => p.y)),
      x2: Math.max(...coords.map((p) => p.x)),
      y2: Math.max(...coords.map((p) => p.y)),
    };
  let point;
  for (let i = 1; i < 20 && !point; i++)
    for (let j = 1; j < 20 && !point; j++) {
      const q = { x: b.x + ((b.x2 - b.x) * i) / 20, y: b.y + ((b.y2 - b.y) * j) / 20 };
      if (parts.some((r) => contains(r, q))) point = q;
    }
  if (!point) continue;
  const selected = parts.find((r) => contains(r, point)),
    roads = sample.roads.map((r) => ({
      points: r.ring,
      widthM: ['footway', 'path', 'steps'].includes(r.tags.highway) ? 1.5 : 5,
    })),
    start = performance.now(),
    result = simplifyLandRings(selected, 0.7, [polygon(selected)], {
      point,
      buildings,
      roads,
      minWidth: 8,
      buildingFit: 0.5,
    }),
    ms = performance.now() - start;
  const outside = area(clip.difference([polygon(result)], [polygon(selected)]));
  stats.push({
    site: sample.site,
    id: sample.id,
    url: sample.url,
    kind: sample.kind,
    before: selected,
    after: result,
    point,
    ms,
    areaRetention: area([polygon(result)]) / area([polygon(selected)]),
    outside,
    valid: outside < 0.005 && contains(result, point),
  });
}
const box = (x, y, w, h) =>
    close([
      { x, y },
      { x: x + w, y },
      { x: x + w, y: y + h },
      { x, y: y + h },
    ]),
  pack = JSON.parse(gunzipSync(fs.readFileSync('src/building/runtime-data/north-america/templates-v1.json.gz'))),
  line = [
    { x: 15, y: 20 },
    { x: 230, y: 20 },
    { x: 480, y: 65 },
  ],
  road = {
    points: [
      { x: 0, y: 0 },
      { x: 220, y: 0 },
      { x: 500, y: 57 },
    ],
    widthM: 10,
    role: 'road',
  },
  settings = {
    available: [polygon([box(-20, -20, 550, 200)])],
    roads: [road],
    houseGap: 6,
    averageArea: 150,
    roadClearance: 8,
    sizeRandomness: 0.25,
  };
const old =
  await import('../../.desktop-test/performance-2026-10-30/baseline-runtime/src/building/src/individual-buildings.mjs');
const rows = [];
for (const [version, generate] of [
  ['before', old.generateBuildingsAlongLine],
  ['after', generateBuildingsAlongLine],
]) {
  const start = performance.now(),
    result = generate(pack, line, { ...settings, random: createSeededRandom('same-row-sources') }),
    ms = performance.now() - start;
  rows.push({ version, ms, ...result });
}
const result = { references: stats, rows, line, road };
fs.writeFileSync(base + 'audit-results.json', JSON.stringify(result, null, 2));
console.log(
  JSON.stringify(
    {
      references: stats.map(({ before, after, point, ...s }) => s),
      rows: rows.map((r) => ({
        version: r.version,
        ms: r.ms,
        count: r.buildings.length,
        templates: new Set(r.source.map((s) => s.template)).size,
      })),
    },
    null,
    2,
  ),
);
if (stats.some((s) => !s.valid)) process.exitCode = 1;
