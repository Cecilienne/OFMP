import fs from 'node:fs';
import path from 'node:path';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { webcrypto } from 'node:crypto';
import { pathToFileURL } from 'node:url';
globalThis.crypto ??= webcrypto;
const base = path.resolve('.desktop-test/performance-2026-10-30');
if (!isMainThread) {
  const { executeFill } = await import(
    pathToFileURL(path.resolve(workerData.implementationRoot || '.', 'src/editor/fill/worker.js'))
  );
  const snapshot = JSON.parse(fs.readFileSync(path.join(base, 'snapshot.json'))),
    start = performance.now();
  let last = '';
  try {
    const result = await executeFill(
      { ...workerData, snapshot, revision: 'performance-round', seed: 'performance-baseline' },
      {
        onStage: (stage) => {
          if (last !== stage) {
            last = stage;
            parentPort.postMessage({ stage, ms: performance.now() - start });
          }
        },
      },
    );
    parentPort.postMessage({
      done: true,
      ms: performance.now() - start,
      area: result?.area,
      kind: result?.kind,
      edge: result?.edge,
      buildings: result?.buildings?.length,
      nodes: result?.rings?.map((r) => r.length),
    });
  } catch (error) {
    parentPort.postMessage({ done: true, error: error.stack, ms: performance.now() - start });
  }
} else {
  const rect = (x, y, w, h) => [
      [
        { x, y },
        { x: x + w, y },
        { x: x + w, y: y + h },
        { x, y: y + h },
      ],
    ],
    cases = [
      {
        id: 'draw-preview-open',
        mode: 'building',
        previewOnly: true,
        point: { x: 13900, y: 12100 },
        rings: rect(13850, 12060, 100, 80),
        options: { buildingMode: 'draw', style: 'japan', excludeLand: false },
      },
      {
        id: 'draw-generate-open',
        mode: 'building',
        point: { x: 13900, y: 12100 },
        rings: rect(13850, 12060, 100, 80),
        options: { buildingMode: 'draw', style: 'japan', excludeLand: false },
      },
      {
        id: 'land-preview',
        mode: 'building',
        previewOnly: true,
        point: { x: 14352.55158684, y: 10921.12573243 },
        options: { buildingMode: 'land', style: 'japan', excludeLand: false },
      },
      {
        id: 'land-generate',
        mode: 'building',
        point: { x: 14352.55158684, y: 10921.12573243 },
        options: { buildingMode: 'land', style: 'japan', excludeLand: false },
      },
      {
        id: 'city-edge-preview',
        mode: 'building',
        previewOnly: true,
        point: { x: 19012.393363543266, y: 16913.066759856203 },
        options: { buildingMode: 'block', style: 'china', ignoreLowRoads: true, excludeLand: false },
      },
      {
        id: 'blocked-urban-preview',
        mode: 'building',
        previewOnly: true,
        point: { x: 13900, y: 12100 },
        options: { buildingMode: 'block', style: 'china', ignoreLowRoads: true, excludeLand: false },
      },
      {
        id: 'land-fill-dense',
        mode: 'land',
        previewOnly: true,
        point: { x: 13900, y: 12100 },
        options: {
          ignoreLowRoads: false,
          excludeLand: false,
          excludeBuildings: true,
          buildingGap: 10,
          setback: 1,
          minWidth: 8,
        },
      },
      {id:'land-city-edge',mode:'land',previewOnly:true,point:{x:19012.393363543266,y:16913.066759856203},options:{ignoreLowRoads:true,excludeLand:false,excludeBuildings:true}},
      {
        id: 'row-generate',
        mode: 'building',
        point: { x: 13900, y: 12100 },
        line: [
          { x: 13860, y: 12120 },
          { x: 13920, y: 12120 },
          { x: 13980, y: 12105 },
        ],
        options: { buildingMode: 'line', style: 'north-america', excludeLand: false },
      },
    ].filter((c) => !process.env.OFMP_FILL_CASE || c.id === process.env.OFMP_FILL_CASE),
    results = [];
  for (const item of cases) {
    console.log('START ' + item.id);
    let finished = false;
    await new Promise((resolve) => {
      const worker = new Worker(new URL(import.meta.url), {
          workerData: { ...item, implementationRoot: process.env.OFMP_FILL_IMPL || '.' },
        }),
        stages = [],
        timer = setTimeout(() => {
          if (finished) return;
          finished = true;
          results.push({ id: item.id, timeout: true, stages });
          worker.terminate().then(resolve);
        }, 120000);
      worker.on('message', (m) => {
        if (m.stage) {
          stages.push(m);
          console.log(item.id, JSON.stringify(m));
        }
        if (m.done) {
          finished = true;
          clearTimeout(timer);
          results.push({ id: item.id, ...m, stages });
          worker.terminate().then(resolve);
        }
      });
      worker.on('error', (e) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        results.push({ id: item.id, error: e.stack, stages });
        resolve();
      });
    });
    fs.writeFileSync(
      path.join(base, (process.env.OFMP_FILL_REPORT || 'fill-baseline') + '.json'),
      JSON.stringify(results, null, 2),
    );
  }
  console.log(JSON.stringify(results.map(({ stages, ...r }) => r)));
}
