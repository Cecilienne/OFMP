import fs from 'node:fs';
import inspector from 'node:inspector';
import { performance } from 'node:perf_hooks';
import { savedFixture } from '../../tests/helpers/platform-complex.mjs';
import { platformHostRails, platformDragGuide, platformEdit } from '../../src/editor/model/platforms.js';
import { nativeStationStats } from '../../src/geometry-native/index.mjs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';

const output = process.argv[2] || '.desktop-test/platform-drag-before';
fs.mkdirSync(output, { recursive: true });
const inputs = ['platform-current-nov18-remote', 'platform-current-nov18-conflict'];
const full = '../OFMP-work/platform-nov18-remote/1.json';
if (fs.existsSync(full)) inputs.push(full);
const rows = [];
const snapshot = edit => ({ request: edit.request, surface: edit.surface,
  changes: edit.changes.map(({ id, points, local, alignment }) => ({ id, points, local, alignment })), handles: edit.handles });
const baselineModel = process.env.OFMP_PLATFORM_MODEL_ROOT && await import(pathToFileURL(path.resolve(process.env.OFMP_PLATFORM_MODEL_ROOT, 'src/editor/model/platforms.js')).href);
const session = new inspector.Session(); session.connect();
const post = (name, values = {}) => new Promise((resolve, reject) => session.post(name, values, (error, result) => error ? reject(error) : resolve(result)));
await post('Profiler.enable'); await post('Profiler.start');
for (const input of inputs) {
  const p = input.endsWith('.json') ? JSON.parse(fs.readFileSync(input)) : savedFixture(input);
  p.extensions.stationReexecution ||= savedFixture('platform-current-nov18-remote').extensions.stationReexecution;
  const id = p.extensions.stationReexecution.platformEdit.id, feature = p.features.find(f => f.id === id);
  const rails = platformHostRails(p), guide = platformDragGuide(p, feature, rails);
  const q = feature.extensions.railwayPlatform.center[0], origin = guide(q);
  const samples = [], snapshots = [];
  const baseRails = baselineModel?.platformHostRails(p), baseGuide = baselineModel?.platformDragGuide(p, feature, baseRails);
  for (const [i, shift] of [2, 4, 6, 8, 10, 12, 9, 6].entries()) {
    let baselineMs, previous;
    if (baselineModel) {
      const start = performance.now();
      previous = baselineModel.platformEdit(p, feature, { kind: 'end', index: 0, q, guide: baseGuide, originStation: origin.baseStation + shift }, baseRails);
      baselineMs = performance.now() - start;
      if (!previous?.surface) throw Error('Missing baseline');
    }
    const fits = nativeStationStats.fits, start = performance.now();
    const edit = platformEdit(p, feature, { kind: 'end', index: 0, q, guide, originStation: origin.baseStation + shift }, rails);
    samples.push({ ms: performance.now() - start, fits: nativeStationStats.fits - fits, ...(baselineModel ? { baselineMs } : {}) });
    if (!edit?.surface) throw Error('Missing preview: ' + input);
    if (previous) assert.deepEqual(snapshot(edit), snapshot(previous), `${input} position ${i}: baseline geometry changed`);
    snapshots.push(snapshot(edit));
    console.log(input, i, JSON.stringify(samples.at(-1)));
  }
  const name = input.endsWith('.json') ? 'full' : input;
  fs.writeFileSync(output + '/' + name + '.json', JSON.stringify(snapshots));
  const sorted = samples.slice(1).map(s => s.ms).sort((a, b) => a - b);
  rows.push({ name, objects: p.features.length, median: sorted[3], maximum: sorted.at(-1), samples });
}
const { profile } = await post('Profiler.stop'); session.disconnect();
fs.writeFileSync(output + '/cpu.cpuprofile', JSON.stringify(profile));
fs.writeFileSync(output + '/metrics.json', JSON.stringify(rows, null, 2));
console.log(JSON.stringify(rows));
