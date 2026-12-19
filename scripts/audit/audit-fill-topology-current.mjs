import fs from 'node:fs/promises';
import path from 'node:path';
import { executeFill } from '../../src/editor/fill/worker.js';
import { fillSnapshot } from '../../src/editor/fill/snapshot.js';
import { contains, polygon, points, area, clip, lineBuffer } from '../../src/editor/fill/geometry.js';
import { majorRoads } from '../../src/editor/fill/options.js';
const directory = path.resolve('.desktop-test/fill-diversity-audit/topology');
await fs.mkdir(directory, { recursive: true });
const file = path.resolve('.desktop-test/fill-diversity-audit/cleared-generated.ofmp'),
  project = JSON.parse(await fs.readFile(file)),
  snapshot = fillSnapshot(project),
  rows = [],
  gallery = [];
for (const region of [
  {
    name: 'xuelin',
    bounds: { minX: 14550, maxX: 15350, minY: 9650, maxY: 10300 },
    queries: [
      { x: 14950, y: 9800 },
      { x: 15020, y: 9930 },
      { x: 14900, y: 9950 },
      { x: 15100, y: 10100 },
    ],
  },
  {
    name: 'dongning',
    bounds: { minX: 14700, maxX: 15400, minY: 9300, maxY: 9760 },
    queries: [
      { x: 15050, y: 9500 },
      { x: 14950, y: 9420 },
    ],
  },
])
  for (const point of region.queries)
    for (const mode of ['land', 'building'])
      for (const ignoreLowRoads of [true, false]) {
        const name = region.name + '-' + point.x + '-' + point.y + '-' + mode + '-' + ignoreLowRoads;
        let result;
        try {
          result = await executeFill({
            snapshot,
            revision: 'current-topology',
            mode,
            previewOnly: true,
            point,
            options: {
              buildingMode: 'block',
              style: 'china',
              ignoreLowRoads,
              excludeLand: false,
              randomness: 0,
              maxBlockArea: 1e7,
            },
          });
        } catch (error) {
          rows.push({ name, point, mode, ignoreLowRoads, blocked: true, error: error.message });
          continue;
        }
        const row = { name, point, mode, ignoreLowRoads };
        if (result) {
          const geometry = result.parts?.map(polygon) || [polygon(result.rings)];
          row.parts = geometry.length;
          row.area = area(geometry);
          row.overlap = 0;
          row.invalidEdges = 0;
          for (const feature of snapshot.features.filter(
            (f) =>
              f.geometry === 'line' &&
              ['road', 'path'].includes(f.role) &&
              (!ignoreLowRoads || majorRoads.has(f.category)),
          ))
            for (let i = 1; i < feature.rings[0].length; i++)
              if (feature.kinds[i - 1] !== 'tunnel')
                row.overlap += area(
                  clip.intersection(
                    geometry,
                    lineBuffer([feature.rings[0][i - 1], feature.rings[0][i]], feature.widthM / 2),
                  ),
                );
          for (const poly of points(geometry))
            for (const ring of poly)
              for (let i = 1; i < ring.length; i++) {
                const a = ring[i - 1],
                  b = ring[i],
                  length = Math.hypot(b.x - a.x, b.y - a.y);
                if (length < 0.01) continue;
                for (const t of [0.2, 0.5, 0.8]) {
                  const mid = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t },
                    normal = { x: (-(b.y - a.y) / length) * 0.01, y: ((b.x - a.x) / length) * 0.01 };
                  if (
                    contains(poly, { x: mid.x + normal.x, y: mid.y + normal.y }) ===
                    contains(poly, { x: mid.x - normal.x, y: mid.y - normal.y })
                  )
                    row.invalidEdges++;
                }
              }
          await fs.writeFile(path.join(directory, name + '.json'), JSON.stringify(result));
          if (
            point.x === 15100 ||
            !gallery.some((g) => g.name.startsWith(region.name + '-' + mode + '-' + ignoreLowRoads))
          ) {
            const settings = {
              buildingMode: 'block',
              style: 'china',
              ignoreLowRoads,
              excludeLand: false,
              randomness: 0,
              maxBlockArea: 1e7,
            };
            gallery.push({
              name: region.name + '-' + mode + '-' + ignoreLowRoads + '-' + point.x,
              pass: true,
              project: file,
              preview: { mode, point },
              bounds: region.bounds,
              fillSettings: { mode, landLayer: 'residential', buildingLayer: 'building', [mode]: settings },
            });
          }
        } else row.blocked = true;
        rows.push(row);
        console.log(JSON.stringify(row));
      }
await fs.writeFile(path.join(directory, 'report.json'), JSON.stringify(rows, null, 2));
await fs.writeFile(path.join(directory, 'cases.json'), JSON.stringify(gallery, null, 2));
