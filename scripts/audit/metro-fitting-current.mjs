import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
globalThis.crypto ??= webcrypto;
const directory = path.resolve('.desktop-test/metro-fit-2026-11-04');
if (!isMainThread) {
  const { fitRailway, prepareRailwaySketch } = await import('../../src/editor/geometry/alignment/fit.js');
  const { railwayTangentPartitions } = await import('../../src/editor/geometry/alignment/partition.js');
  const { railwayBendEvidence } = await import('../../src/editor/geometry/alignment/intent.js');
  const { validateAlignment } = await import('../../src/editor/geometry/alignment/alignment.js');
  const { nativeRailwayStats } = await import('../../src/geometry-native/index.mjs');
  const { source, options } = workerData,
    started = performance.now();
  const sketch = prepareRailwaySketch(source.points, options);
  parentPort.postMessage({
    analysis: {
      observations: sketch.observations.length,
      noise: sketch.noiseScale,
      bends: railwayBendEvidence(source.points, options, sketch.noiseScale).length,
      partitions: railwayTangentPartitions(source.points, options)?.map((b) => b.points.length),
      constraints: Object.fromEntries(
        Object.entries(source.constraints).map(([name, c]) => [
          name,
          { heading: c.heading, isEndpoint: c.host?.isEndpoint },
        ]),
      ),
    },
  });
  let count = 0;
  try {
    const result = fitRailway(source.points, {
      ...options,
      constraints: source.constraints,
      existingAlignment: source.existingAlignment,
      debug: true,
      onStage: (stage, info) => {
        if (++count < 100) parentPort.postMessage({ stage, info, ms: Math.round(performance.now() - started) });
      },
      onPartitionError: (error) =>
        parentPort.postMessage({ partitionError: error.message, ms: Math.round(performance.now() - started) }),
      onPartitionBlockError: (info) =>
        parentPort.postMessage({ blockError: info, ms: Math.round(performance.now() - started) }),
    });
    validateAlignment(result, result.options);
    parentPort.postMessage({ done: true, result, ms: performance.now() - started, native: { ...nativeRailwayStats } });
  } catch (error) {
    parentPort.postMessage({
      done: true,
      error: error.message,
      diagnostics: error.fitDiagnostics,
      ms: performance.now() - started,
      native: { ...nativeRailwayStats },
    });
  }
} else {
  const args = process.argv.slice(2),
    arg = (key, otherwise) => (args.includes(key) ? args[args.indexOf(key) + 1] : otherwise);
  const p = JSON.parse(await fs.readFile(arg('--map', path.join(directory, 'user-map.ofmp')), 'utf8'));
  const { railwaySelection, prepareRailwayApplication, applyRailwayApplication } =
    await import('../../src/editor/geometry/alignment/project.js');
  const { validateProject } = await import('../../src/editor/model/model.js');
  const { nearestOnPoints } = await import('../../src/editor/geometry/line-math.js');
  const features = p.features.filter((f) => f.category === 'metro' && f.geometry === 'line'),
    index = Number(arg('--case', 0)),
    f = features[index];
  const source = railwaySelection(p, [f.id])[0],
    options = {
      ...p.extensions.railwayTool,
      minimumRadius: Number(arg('--radius', p.extensions.railwayTool.minimumRadius)),
      overview: Number(arg('--overview', p.extensions.railwayTool.overview)),
      curvatureRate: Number(arg('--rate', p.extensions.railwayTool.curvatureRate)),
      minimumTangent: Number(arg('--tangent', p.extensions.railwayTool.minimumTangent)),
    };
  const label = `metro-${index}-r${options.minimumRadius}-o${options.overview}${arg('--suffix', '')}`;
  const row = { id: f.id, index, source, options, events: [] },
    file = path.join(directory, label + '.json');
  console.log('START', label, source.points.length);
  await new Promise((resolve) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { source, options } }),
      timer = setTimeout(
        async () => {
          row.error = 'audit time limit';
          await worker.terminate();
          await fs.writeFile(file, JSON.stringify(row));
          console.log('TIMEOUT', label);
          resolve();
        },
        Number(arg('--timeout', 60000)),
      );
    worker.on('message', async (data) => {
      if (data.done) {
        clearTimeout(timer);
        Object.assign(row, data);
        if (data.result) {
          try {
            const result = data.result;
            const deviations = source.points
              .map((point) => ({ point, distance: nearestOnPoints(result.points, point).d }))
              .sort((a, b) => a.distance - b.distance);
            row.metrics = {
              p95: deviations[Math.floor(deviations.length * 0.95)].distance,
              max: deviations.at(-1).distance,
              worst: deviations.at(-1).point,
            };
            const interior = new Set(f.nodes.slice(1, -1));
            const shared = new Set(
              p.features
                .filter((other) => other.id !== f.id)
                .flatMap((other) => other.nodes.filter((id) => interior.has(id))),
            );
            const spans = f.spans?.map(({ kind, level }) => ({ kind, level }));
            applyRailwayApplication(p, prepareRailwayApplication(p, [{ id: f.id, ...result }]));
            validateProject(p);
            assert.ok([...shared].every((id) => f.nodes.includes(id)));
            assert.deepEqual(
              f.spans?.map(({ kind, level }) => ({ kind, level })),
              spans,
            );
            row.application = {
              projectFeatures: p.features.length,
              sharedNodes: shared.size,
              spans: spans?.length || 0,
            };
          } catch (error) {
            row.error = error.message;
            process.exitCode = 1;
          }
        }
        await fs.writeFile(file, JSON.stringify(row));
        console.log('RESULT', label, {
          ms: Math.round(data.ms),
          error: row.error,
          pieces: data.result?.pieces.length,
          native: data.native,
          metrics: row.metrics,
          application: row.application,
        });
        await worker.terminate();
        resolve();
      } else {
        row.events.push(data);
        console.log(
          JSON.stringify(
            data.blockError
              ? {
                  blockError: {
                    index: data.blockError.index,
                    n: data.blockError.points.length,
                    error: data.blockError.error,
                  },
                  ms: data.ms,
                }
              : data,
          ),
        );
      }
    });
    worker.on('error', async (e) => {
      clearTimeout(timer);
      row.error = e.message;
      await fs.writeFile(file, JSON.stringify(row));
      console.error(e);
      resolve();
    });
  });
}
