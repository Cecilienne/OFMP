import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fillSnapshot } from '../../src/editor/fill/snapshot.js';
import { fillOptions } from '../../src/editor/fill/options.js';
import { regionalIndex } from '../../src/editor/fill/regional-index.js';
import { parcelAt, excludePhysicalRoads } from '../../src/editor/fill/parcels.js';
import { executeFill } from '../../src/editor/fill/worker.js';
import { polygon, points, contains, clip, area, offset, pointDistance } from '../../src/editor/fill/geometry.js';
import { polygonArea, selfIntersects } from '../../src/building/src/geometry.mjs';
const out = path.resolve('.desktop-test/complex-fill-regions');
await fs.mkdir(out, { recursive: true });
const source = JSON.parse(await fs.readFile('.desktop-test/building-gap-audit/source.ofmp')),
  legacy = JSON.parse(await fs.readFile('.desktop-test/commercial-fill-baseline/commercial-0.ofmp')),
  filled = JSON.parse(await fs.readFile('.desktop-test/commercial-fill-audit/commercial-0.ofmp'));
const cases = [
    { name: 'haiching-L', project: source, point: { x: 14525.0063, y: 11386.8537 } },
    { name: 'nanfeng-gap', project: source, point: { x: 13965, y: 11566 } },
    { name: 'commercial-empty', project: source, point: { x: 14190, y: 10460 } },
    { name: 'commercial-legacy-dense', project: legacy, point: { x: 14190, y: 10460 }, findRoom: true },
    {
      name: 'commercial-new-courtyard',
      project: filled,
      point: { x: 14219.168871607719, y: 10442.926946015688 },
      findRoom: true,
    },
    { name: 'luolong-curved', project: source, point: { x: 14309.08, y: 11838.9803 } },
  ],
  gallery = [],
  report = [];
const boxOf = (g) => {
  const p = points(g).flat(2);
  return {
    minX: Math.min(...p.map((q) => q.x)),
    minY: Math.min(...p.map((q) => q.y)),
    maxX: Math.max(...p.map((q) => q.x)),
    maxY: Math.max(...p.map((q) => q.y)),
  };
};
const boundsRing = (r) => boxOf([polygon([r])]);
const graphCache = new Map(),
  snapshotCache = new WeakMap(),
  writtenDatasets = new Set();
let lastSnapshot = null;
for (const entry of cases) {
  let snapshot = snapshotCache.get(entry.project);
  if (!snapshot) {
    snapshot = fillSnapshot(entry.project);
    snapshotCache.set(entry.project, snapshot);
  }
  const dataset = entry.project === source ? 'source' : entry.project === legacy ? 'legacy' : 'filled',
    datasetPath = path.join(out, dataset + '.ofmp');
  if (!writtenDatasets.has(datasetPath)) {
    await fs.writeFile(datasetPath, JSON.stringify(entry.project));
    writtenDatasets.add(datasetPath);
  }
  const cache = new Map(),
    baseSettings = fillOptions({ ignoreLowRoads: false, excludeLand: false, randomness: 0 });
  let point = entry.point;
  const index = regionalIndex(snapshot, baseSettings, 'building', point, { graphCache }),
    face = index.faces
      .filter((f) => contains([f.ring], point))
      .sort((a, b) => a.centerlineAreaM2 - b.centerlineAreaM2)[0];
  if (!face) {
    report.push({ name: entry.name, error: 'reference has no real face' });
    continue;
  }
  if (entry.findRoom) {
    const bounds = boundsRing(face.ring),
      buildings = snapshot.features.filter((f) => f.role === 'building').map((f) => f.rings);
    let best = null;
    for (let x = bounds.minX + 8; x < bounds.maxX - 8; x += 3)
      for (let y = bounds.minY + 8; y < bounds.maxY - 8; y += 3) {
        const q = { x, y };
        if (!contains([face.ring], q) || buildings.some((p) => contains(p, q))) continue;
        let clearance = Infinity;
        for (const r of buildings)
          for (const ring of r)
            for (let i = 0; i < ring.length; i++)
              clearance = Math.min(clearance, pointDistance(q, ring[i], ring[(i + 1) % ring.length]));
        for (const r of index.roads)
          for (let i = 1; i < r.points.length; i++)
            clearance = Math.min(clearance, pointDistance(q, r.points[i - 1], r.points[i]) - r.widthM / 2);
        if (!best || clearance > best.clearance) best = { q, clearance };
      }
    assert.ok(best);
    point = best.q;
  }
  for (const ignoreLowRoads of [false, true])
    for (const mode of ['land', 'building']) {
      const name = entry.name + '-' + mode + (ignoreLowRoads ? '-major' : '-all'),
        options = fillOptions({ ...baseSettings, buildingMode: 'block', style: 'global-commercial', ignoreLowRoads }),
        start = performance.now(),
        result = await executeFill({
          ...(snapshot !== lastSnapshot ? { snapshot } : {}),
          revision: 'complex-' + dataset,
          mode,
          previewOnly: true,
          options,
          point,
        }),
        row = { name, mode, ignoreLowRoads, point, ms: performance.now() - start, warnings: [] };
      lastSnapshot = snapshot;
      if (!result) {
        row.error = 'no preview at physically free reference';
        report.push(row);
        console.log(JSON.stringify(row));
        continue;
      }
      const g = result.parts ? result.parts.map(polygon) : [polygon(result.rings)],
        chosen = points(g),
        b = boxOf(g);
      row.area = area(g);
      row.kind = result.kind || 'land';
      row.parts = chosen.length;
      row.nodes = chosen.reduce((sum, p) => sum + p.reduce((sum, r) => sum + r.length - 1, 0), 0);
      assert.ok(
        chosen.some((p) => contains(p, point)),
        name + ': query point outside preview',
      );
      assert.ok(
        chosen.flat().every((r) => !selfIntersects(r)),
        name + ': self intersection',
      );
      assert.notEqual(row.kind, 'local', name + ': arbitrary local rectangle');
      const local = regionalIndex(snapshot, options, mode, point, {
          cache,
          cacheKey: mode + ignoreLowRoads,
          graphCache,
        }),
        raw = parcelAt(local, point);
      if (row.kind === 'block') assert.ok(area(clip.xor(raw.geometry, g)) < 0.05, name + ': hidden target crop');
      const f = local.faces
        .filter((f) => contains([f.ring], point))
        .sort((a, b) => a.centerlineAreaM2 - b.centerlineAreaM2)[0];
      let free = [polygon([f.ring])];
      if (local.wet.length) free = clip.difference(free, local.wet);
      if (local.groups.length) free = clip.difference(free, local.groups);
      if (local.existing.length) free = clip.difference(free, ...local.existing);
      free = excludePhysicalRoads(local, free, { land: mode === 'land' });
      const room = points(free).find((p) => contains(p, point));
      if (room) {
        const radius = Math.min(...room.flatMap((r) => r.slice(1).map((p, i) => pointDistance(point, r[i], p))));
        row.rawClearance = radius;
        const disk = Array.from({ length: 32 }, (_, i) => ({
          x: point.x + Math.cos((i * Math.PI) / 16) * radius * 0.65,
          y: point.y + Math.sin((i * Math.PI) / 16) * radius * 0.65,
        }));
        row.nearbyRoomRetention =
          area(clip.intersection(g, [polygon([disk])])) / Math.max(0.001, polygonArea([...disk, disk[0]]));
        if (row.kind !== 'city-edge' && row.nearbyRoomRetention < 0.85)
          row.warnings.push('nearby open room may have been fragmented');
        const r = Math.max(1.5, Math.min(4, radius * 0.45)),
          core = offset(g, -r),
          reconstructed = core.length ? clip.intersection(g, offset(core, r)) : [],
          lost = clip.difference(g, reconstructed);
        row.thinAppendages = [];
        for (const piece of points(lost)) {
          const a = polygonArea(piece[0]);
          if (a < 3) continue;
          let shape = null;
          for (let i = 1; i < piece[0].length; i++) {
            const e = piece[0],
              angle = Math.atan2(e[i].y - e[i - 1].y, e[i].x - e[i - 1].x),
              c = Math.cos(angle),
              s = Math.sin(angle),
              p = e.map((q) => ({ x: q.x * c + q.y * s, y: -q.x * s + q.y * c })),
              xs = p.map((q) => q.x),
              ys = p.map((q) => q.y),
              w = Math.max(...xs) - Math.min(...xs),
              h = Math.max(...ys) - Math.min(...ys);
            if (!shape || w * h < shape.cost) shape = { cost: w * h, long: Math.max(w, h), short: Math.min(w, h) };
          }
          if (shape.long > Math.max(15, radius * 2) && shape.long > shape.short * 4 && shape.short < r * 2.1)
            row.thinAppendages.push({ ...shape, area: a });
        }
        if (row.thinAppendages.length) row.warnings.push('thin protrusion requires visual review');
      }
      const file = datasetPath;
      gallery.push({
        name,
        pass: true,
        project: file,
        bounds: b,
        preview: { mode, point },
        fillSettings: { mode, landLayer: 'residential', buildingLayer: 'building', [mode]: options },
      });
      report.push(row);
      console.log(JSON.stringify(row));
      await fs.writeFile(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
      await fs.writeFile(path.join(out, 'cases.json'), JSON.stringify(gallery, null, 2));
    }
}
await fs.writeFile(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
console.log(
  'Cases',
  report.length,
  'errors',
  report.filter((r) => r.error).length,
  'review warnings',
  report.filter((r) => r.warnings.length).length,
);
assert.equal(report.filter((r) => r.error).length, 0);
