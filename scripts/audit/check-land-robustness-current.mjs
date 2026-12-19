import fs from 'node:fs';
import { polygon, clip, area, offset, pointDistance, close, contains } from '../../src/editor/fill/geometry.js';
import { selfIntersects } from '../../src/building/src/geometry.mjs';
const base = '.desktop-test/fill-robustness-2026-10-30';
const snapshot = JSON.parse(fs.readFileSync(`${base}/snapshot.json`));
const boxes = (rs) => {
  const ps = rs.flat();
  return {
    minX: Math.min(...ps.map((p) => p.x)),
    minY: Math.min(...ps.map((p) => p.y)),
    maxX: Math.max(...ps.map((p) => p.x)),
    maxY: Math.max(...ps.map((p) => p.y)),
  };
};
const buildings = snapshot.features.filter((f) => f.role === 'building').map((f) => ({ ...f, box: boxes(f.rings) }));
const report = [];
for (const name of fs.readdirSync(base).filter((n) => n.endsWith('-matrix.json'))) {
  const d = JSON.parse(fs.readFileSync(`${base}/${name}`));
  if (!d.after) {
    report.push({ name, error: 'no fill' });
    continue;
  }
  const shape = [polygon(d.after)],
    box = boxes(d.after),
    margin = d.options.buildingClearance || 0;
  let overlap = 0,
    minDistance = Infinity;
  for (const b of buildings) {
    if (
      b.box.minX > box.maxX + margin + 1 ||
      b.box.maxX < box.minX - margin - 1 ||
      b.box.minY > box.maxY + margin + 1 ||
      b.box.maxY < box.minY - margin - 1
    )
      continue;
    const mask = offset([polygon(b.rings)], Math.max(0, margin - 0.015));
    overlap += area(clip.intersection(shape, mask));
    for (const r of d.after)
      for (const raw of b.rings) {
        const bs = close(raw),
          lr = close(r);
        for (let i = 1; i < lr.length; i++)
          for (let j = 1; j < bs.length; j++)
            minDistance = Math.min(
              minDistance,
              pointDistance(lr[i], bs[j - 1], bs[j]),
              pointDistance(lr[i - 1], bs[j - 1], bs[j]),
              pointDistance(bs[j], lr[i - 1], lr[i]),
              pointDistance(bs[j - 1], lr[i - 1], lr[i]),
            );
      }
  }
  report.push({
    name,
    ms: d.ms,
    area: area(shape),
    nodes: d.after.reduce((s, r) => s + r.length - 1, 0),
    rings: d.after.length,
    selfIntersection: d.after.some(selfIntersects),
    outside: area(clip.difference(shape, d.available)),
    containsClick: contains(d.after, d.point),
    buildingClearance: margin,
    minDistance: Number.isFinite(minDistance) ? minDistance : null,
    clearanceOverlap: overlap,
  });
}
fs.writeFileSync(`${base}/quality.json`, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
