import { parentPort, workerData } from 'node:worker_threads';
import fs from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
const root = workerData.root;
const { generateBuildingsAlongLine } = await import(
  pathToFileURL(path.join(root, 'src/building/src/individual-buildings.mjs'))
);
const { sourceBuildings } = await import(pathToFileURL(path.join(root, 'src/building/src/source-buildings.mjs')));
const { createSeededRandom } = await import(pathToFileURL(path.join(root, 'src/building/src/ofmp-generator.mjs')));
const pack = JSON.parse(gunzipSync(fs.readFileSync(workerData.pack)));
sourceBuildings(pack);
parentPort.postMessage({ ready: true });
parentPort.once('message', ({ line, settings }) => {
  const start = performance.now();
  const r = generateBuildingsAlongLine(pack, line, { ...settings, random: createSeededRandom('bench') });
  parentPort.postMessage({ ms: performance.now() - start, count: r.buildings.length });
});
