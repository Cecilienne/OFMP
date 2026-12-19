import fs from 'node:fs/promises';
import { fillSnapshot } from '../../src/editor/fill/snapshot.js';
import { fillOptions } from '../../src/editor/fill/options.js';
import { regionalIndex } from '../../src/editor/fill/regional-index.js';
import { parcelAt } from '../../src/editor/fill/parcels.js';
import { contains } from '../../src/editor/fill/geometry.js';
import { polygonCentroid } from '../../src/building/src/geometry.mjs';
const snapshot = fillSnapshot(
    JSON.parse(await fs.readFile('.desktop-test/fill-diversity-audit/cleared-generated.ofmp')),
  ),
  options = fillOptions({ ignoreLowRoads: false, excludeLand: false }),
  cache = new Map(),
  graphCache = new Map(),
  found = new Map();
for (let x = 14000; x <= 15536; x += 512)
  for (let y = 9500; y <= 11548; y += 512) {
    const index = regionalIndex(snapshot, options, 'building', { x, y }, { cache, graphCache });
    for (const face of index.faces) {
      if (face.centerlineAreaM2 < 1000 || face.centerlineAreaM2 > 24000) continue;
      const point = polygonCentroid(face.ring);
      if (point.x < 14000 || point.x > 15600 || point.y < 9500 || point.y > 11600 || !contains([face.ring], point))
        continue;
      const complete = regionalIndex(snapshot, options, 'building', point, { cache, graphCache });
      const target = parcelAt(complete, point);
      if (!target || target.area < 750 || target.area > 20000 || target.parts.length !== 1) continue;
      const key = point.x.toFixed(1) + ':' + point.y.toFixed(1) + ':' + Math.round(target.area);
      found.set(key, { point, area: target.area, rings: target.rings });
    }
    console.log(JSON.stringify({ x, y, found: found.size }));
  }
const all = [...found.values()].sort((a, b) => a.area - b.area),
  selected = [];
for (let i = 0; i < 24; i++) selected.push(all[Math.floor(((i + 0.5) * all.length) / 24)]);
if (selected.some((q) => !q)) throw Error('Not enough real free blocks');
await fs.writeFile(
  '.desktop-test/fill-diversity-audit/real-blocks.json',
  JSON.stringify({ found: all.length, selected }, null, 2),
);
