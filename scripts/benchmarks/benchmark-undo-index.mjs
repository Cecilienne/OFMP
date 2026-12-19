import { readFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { webcrypto } from 'node:crypto';
import { HistoryCodec } from "../../src/editor/state/history-codec.js";
import { VectorTileCache } from "../../src/editor/render/tiles.js";

globalThis.crypto ??= webcrypto;
const file = process.argv[2];
if (!file) throw Error('Usage: node scripts/benchmarks/benchmark-undo-index.mjs <project.ofmp>');
const timed = async (label, fn) => {
  const start = performance.now();
  const value = await fn();
  return { label, ms: +(performance.now() - start).toFixed(1), value };
};
const parsed = await timed('parse', async () => JSON.parse(await readFile(file, 'utf8')));
const project = parsed.value;
const codec = new HistoryCodec();
const captured = await timed('capture', () => codec.capture(project));
const restored = await timed('restore cold', () => codec.restore(captured.value));
const first = restored.value;
const point = Object.values(first.nodes).find((q) => Number.isFinite(q?.x) && Number.isFinite(q?.y));
const view = { x: point.x - 500, y: point.y - 500, w: 1000, h: 1000 };
const tiles = new VectorTileCache();
const indexed = await timed('source index cold', () => tiles.sourceView(first, 1, 1, view));
const repeat = await timed('restore cached', () => codec.restore(captured.value));
const secondTiles = new VectorTileCache();
const repeatIndex = await timed('source index after undo', () => secondTiles.sourceView(repeat.value, 2, 1, view));
const sample = repeat.value.features.find((f) => !f.extensions?.svgSource && f.nodes?.length);
const dirty = await timed('local dirty update', () => {
  if (!sample) return false;
  repeat.value.nodes[sample.nodes[0]].x += 1;
  return secondTiles.markSourceDirty(repeat.value, 3, [sample.id], [sample.nodes[0]]);
});
const queried = await timed('local query', () => secondTiles.querySource(repeat.value, 3, 1, {
  x: view.x, y: view.y, x2: view.x + view.w, y2: view.y + view.h,
}));
for (const item of [parsed, captured, restored, indexed, repeat, repeatIndex, dirty, queried])
  console.log(`${item.label}: ${item.ms} ms`);
console.log(`features: ${project.features.length}; nodes: ${Object.keys(project.nodes).length}; captured chars: ${captured.value.length}`);
