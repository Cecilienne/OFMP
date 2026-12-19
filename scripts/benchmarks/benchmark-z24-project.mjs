import fs from 'node:fs/promises';
import { webcrypto } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { sceneWindow } from "../../src/editor/render/scene-window.js";

globalThis.crypto ??= webcrypto;
const [{ validateProject }, { drawing }, { VectorTileCache }, { deriveSmartProject }, { displayCarriageways }] = await Promise.all([
  import("../../src/editor/model/model.js"),
  import("../../src/editor/render/render.js"),
  import("../../src/editor/render/tiles.js"),
  import("../../src/smart-roads/model/derived-project.js"),
  import("../../src/smart-roads/model/display-carriageways.js"),
]);
const file = process.argv[2];
if (!file) throw new Error('Pass an .ofmp file');
const project = validateProject(JSON.parse(await fs.readFile(file, 'utf8')), { tolerant: true });
const zoom = Number(process.argv[3] ?? 24);
const scale = 2 ** zoom / 156543.033928;
const tiles = new Map();
for (const node of Object.values(project.nodes)) {
  const x = Math.floor(node.x / 10), y = Math.floor(node.y / 8);
  const key = `${x}:${y}`;
  tiles.set(key, (tiles.get(key) || 0) + 1);
}
const [tile, tileNodes] = [...tiles].sort((a, b) => b[1] - a[1])[0] || ['0:0', 0];
const [tileX, tileY] = tile.split(':').map(Number);
const center = { x: tileX * 10 + 5, y: tileY * 8 + 4 };
const viewport = { x: center.x - 700 / scale, y: center.y - 400 / scale, w: 1400 / scale, h: 800 / scale };
const buffer = Number(process.argv[4] ?? 0);
const renderViewport = sceneWindow(viewport, null, buffer);
const cache = new VectorTileCache();
const measure = (name, action) => {
  const start = performance.now();
  const result = action();
  return { name, ms: +(performance.now() - start).toFixed(1), result };
};
const source = measure('source view', () => cache.sourceView(project, 1, scale, viewport, () => true));
const stageCache = new VectorTileCache();
const stageSource = measure('stage source', () => stageCache.sourceView(project, 1, scale, viewport, () => true));
const smart = measure('derive smart', () => deriveSmartProject(stageSource.result.project, `1:${stageSource.result.key}`));
const carriageways = measure('carriageways', () => displayCarriageways(smart.result, scale));
const layout = measure('layout', () => stageCache.layout(carriageways.result, `1:${stageSource.result.key}`, scale, () => true, stageSource.result.bounds));
const query = measure('query', () => stageCache.query(layout.result, viewport));
const cold = measure('cold drawing', () => drawing(project, {
  scale, layoutScale: scale, viewport: renderViewport, cache, revision: 1, references: false, labels: true,
}));
const warm = measure('warm drawing', () => drawing(project, {
  scale, layoutScale: scale, viewport: renderViewport, cache, revision: 1, references: false, labels: true,
}));
const editedFeature = source.result.project.features.find((feature) =>
  feature.geometry === 'line' && feature.nodes.length > 1 && feature.nodes.length < 4096 &&
  !feature.extensions?.svgSource);
let edited = null;
if (editedFeature) {
  const id = editedFeature.nodes[0];
  project.nodes[id].x += 0.01;
  cache.markSourceDirty(project, 2, [editedFeature.id], [id]);
  edited = measure('edited drawing', () => drawing(project, {
    scale, layoutScale: scale, viewport: renderViewport, cache, revision: 2, references: false, labels: true,
  }));
}
console.log(JSON.stringify({
  zoom,
  buffer,
  features: project.features.length,
  nodes: Object.keys(project.nodes).length,
  tileNodes,
  viewport,
  source: { ms: source.ms, features: source.result.project.features.length },
  stages: {
    source: stageSource.ms, smart: smart.ms, carriageways: carriageways.ms,
    layout: layout.ms, query: query.ms, visibleFeatures: query.result.features.length,
    marks: query.result.marks.length,
  },
  cold: { ms: cold.ms, bytes: cold.result.length },
  warm: { ms: warm.ms, bytes: warm.result.length },
  edited: edited && { ms: edited.ms, bytes: edited.result.length },
  cache: cache.stats,
}, null, 2));
