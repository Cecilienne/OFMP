import fs from 'node:fs/promises';
import path from 'node:path';
import { webcrypto } from 'node:crypto';
import { fillSnapshot } from '../../src/editor/fill/snapshot.js';
import { parcelIndex, parcelAt } from '../../src/editor/fill/parcels.js';
import { polygonCentroid } from '../../src/building/src/geometry.mjs';
globalThis.crypto ??= webcrypto;
const source = process.argv[2] || 'C:/Users/18169/Downloads/玭城.ofmp',
  out = path.resolve('.desktop-test/fill-complex-audit');
await fs.mkdir(out, { recursive: true });
await fs.copyFile(source, path.join(out, 'source.ofmp'));
const p = JSON.parse(await fs.readFile(path.join(out, 'source.ofmp'), 'utf8')),
  start = performance.now(),
  snapshot = fillSnapshot(p, 0, 1);
const report = {
  source,
  features: p.features.length,
  nodes: Object.keys(p.nodes).length,
  snapshotFeatures: snapshot.features.length,
  snapshotMs: performance.now() - start,
  modes: {},
};
console.log('snapshot', JSON.stringify({ ...report, modes: undefined }));
for (const mode of ['land', 'building']) {
  const before = performance.now(),
    index = parcelIndex(snapshot, { ignoreLowRoads: mode === 'land', minArea: 100, minWidth: 8 }, mode, (stage) =>
      console.log(mode, stage, performance.now() - before),
    ),
    indexMs = performance.now() - before,
    candidates = [];
  const faces = index.faces
    .filter((f) => f.centerlineAreaM2 > 2000 && f.centerlineAreaM2 < 80000)
    .sort((a, b) => a.centerlineAreaM2 - b.centerlineAreaM2);
  for (const face of faces) {
    const q = polygonCentroid(face.ring),
      t = performance.now();
    let result;
    try {
      result = parcelAt(index, q);
    } catch (error) {
      console.error('PARCEL_ERROR', mode, q, error.stack);
      throw error;
    }
    if (result && result.area > 400) {
      candidates.push({ point: q, area: result.area, ms: performance.now() - t, rings: result.rings });
      if (candidates.length >= 8) break;
    }
  }
  report.modes[mode] = { faces: index.faces.length, indexMs, candidates };
  console.log(
    mode,
    JSON.stringify({
      faces: index.faces.length,
      indexMs,
      candidates: candidates.map(({ point, area, ms }) => ({ point, area, ms })),
    }),
  );
}
await fs.writeFile(path.join(out, 'candidates.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ out, features: report.features, nodes: report.nodes, snapshotMs: report.snapshotMs }));
