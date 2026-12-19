import fs from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { validateProject } from '../../src/editor/model/model.js';
import { fillSnapshot } from '../../src/editor/fill/snapshot.js';
import { builtUpArea } from '../../src/editor/scatter/built-up.js';
import { scatterBusStops, BUS_SCATTER_DATA } from '../../src/editor/scatter/bus.js';
import { seededRandom } from '../../src/editor/scatter/generator.js';
import { bounds } from '../../src/editor/geometry/line-math.js';
import { BoundsIndex } from '../../src/editor/render/bounds-index.js';
import { segmentDistanceSquared } from '../../src/editor/scatter/segment.js';
const out = '.desktop-test/editor-mobile-style-2026-11-01';
const project = validateProject(
  JSON.parse(await fs.readFile('.desktop-test/editor-round-2026-10-31/source.ofmp', 'utf8')),
);
const snapshot = fillSnapshot(project, 1, 0.5),
  region = builtUpArea(snapshot, { x: 14500, y: 10900 });
assert.ok(region);
const previousFile = path.resolve('.desktop-test/editor-mobile-style-2026-11-01/before/src/editor/scatter/bus.js');
let previousCode = await fs.readFile(previousFile, 'utf8');
previousCode = previousCode.replace(
  /from\s+(["'])(\.[^"']+)\1/g,
  (_, quote, spec) => 'from ' + quote + pathToFileURL(path.resolve('src/editor/scatter', spec)).href + quote,
);
const previous = await import('data:text/javascript;base64,' + Buffer.from(previousCode).toString('base64'));
const byId = new Map(snapshot.features.map((f) => [f.id, f]));
const roadsIndex = new BoundsIndex();
for (const road of snapshot.features)
  if (road.role === 'road' && road.geometry === 'line' && road.kinds.every((k) => k === 'ground'))
    for (let i = 1; i < road.rings[0].length; i++) {
      const a = road.rings[0][i - 1],
        b = road.rings[0][i];
      roadsIndex.insert(
        { a, b, feature: road },
        bounds([a, b], road.widthM / 2 + BUS_SCATTER_DATA.spatialStatistics.curb.q50),
      );
    }
const summarize = (result) => {
  const placements = result.diagnostics.placements,
    groups = new Map();
  let closeSameDirection = 0,
    mixedStreetPairs = 0,
    junctionClearance = 0;
  for (const p of placements) {
    if (!groups.has(p.group)) groups.set(p.group, []);
    groups.get(p.group).push(p);
  }
  for (const points of groups.values()) {
    const names = new Set(points.map((p) => byId.get(p.roadId)?.name).filter(Boolean));
    if (names.size > 1) mixedStreetPairs++;
  }
  for (let i = 0; i < placements.length; i++)
    for (let j = 0; j < i; j++) {
      const a = placements[i],
        b = placements[j];
      if (a.group === b.group) continue;
      if (
        Math.hypot(a.x - b.x, a.y - b.y) < BUS_SCATTER_DATA.stationSpacing10 &&
        a.direction.x * b.direction.x + a.direction.y * b.direction.y > Math.SQRT1_2
      )
        closeSameDirection++;
    }
  for (const p of placements)
    if (
      roadsIndex
        .query({ x: p.x, y: p.y, x2: p.x, y2: p.y })
        .some(
          (s) =>
            s.feature.id !== p.roadId &&
            segmentDistanceSquared(s, p) <
              (s.feature.widthM / 2 + BUS_SCATTER_DATA.spatialStatistics.curb.q50 - 1e-6) ** 2,
        )
    )
      junctionClearance++;
  return {
    count: placements.length,
    groups: groups.size,
    mixedStreetPairs,
    closeSameDirection,
    junctionClearance,
    groupSizes: result.diagnostics.groupSizes,
  };
};
const comparisons = [];
for (let i = 0; i < 12; i++) {
  const seed = 'bus-refinement-' + i,
    request = { snapshot, rings: region.rings, parts: region.parts, seed, density: 1 };
  const old = previous.scatterBusStops({ ...request, random: seededRandom(seed) }),
    start = performance.now();
  const current = scatterBusStops({ ...request, random: seededRandom(seed) }),
    elapsed = performance.now() - start;
  const before = summarize(old),
    after = summarize(current);
  assert.equal(after.mixedStreetPairs, 0);
  assert.equal(after.closeSameDirection, 0);
  assert.equal(after.junctionClearance, 0);
  assert.equal(scatterBusStops({ ...request, existing: current.points, random: seededRandom(seed) }).points.length, 0);
  comparisons.push({ seed, before, after, elapsedMs: elapsed });
  if (!i)
    await fs.writeFile(
      out + '/bus-city-example.json',
      JSON.stringify({ snapshot, region, before: old, after: current }),
    );
  console.log(JSON.stringify(comparisons.at(-1)));
}
await fs.writeFile(
  out + '/bus-city-comparison.json',
  JSON.stringify({ sourceFeatures: project.features.length, seeds: comparisons.length, comparisons }, null, 2),
);
