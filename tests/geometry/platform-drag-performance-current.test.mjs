import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { PlatformDragClient } from '../../src/editor/geometry/alignment/platform-drag-client.js';
import { dragPlanningContext } from '../../src/editor/ui/railway-platform.js';
import { platformHostRails, platformEdit, platformDragGuide, commitPlatformEdit, withPlatformNodeJournal } from '../../src/editor/model/platforms.js';
import { HistoryCodec } from '../../src/editor/state/history-codec.js';
import { isRail } from '../../src/editor/model/catalog.js';
import { savedFixture, trackPoints } from '../helpers/platform-complex.mjs';
import { nativeStationStats, nativeGeometryStats, setNativeGeometryEnabled } from '../../src/geometry-native/index.mjs';
import { eulerShift } from '../../src/editor/geometry/alignment/platform.js';

test('background drag coalesces pending positions, reuses context, and drops canceled replies', () => {
  const sent = [], completed = [], worker = { postMessage: data => sent.push(data), terminate() {} };
  const client = new PlatformDragClient(() => worker), context = {};
  const send = index => client.solve({ context, featureId: 'station', edit: { index } }, edit => completed.push(edit), () => { throw Error('unexpected synchronous solve'); });
  send(1); send(2); send(3);
  assert.equal(sent.length, 0);
  worker.onmessage({ data: { ready: true } });
  assert.equal(sent.length, 1); assert.equal(sent[0].edit.index, 3);
  send(4); send(5);
  worker.onmessage({ data: { id: sent[0].id, edit: 'third' } });
  assert.deepEqual(completed, ['third']); assert.equal(sent[1].edit.index, 5); assert.equal(sent[1].context, null);
  client.cancel(); send(6);
  worker.onmessage({ data: { id: sent[1].id, edit: 'canceled' } });
  assert.deepEqual(completed, ['third']); assert.equal(sent[2].edit.index, 6);
  worker.onmessage({ data: { id: sent[2].id, edit: 'sixth' } });
  assert.deepEqual(completed, ['third', 'sixth']);
});

test('worker failure falls back only to the newest uncanceled position', () => {
  const results = [], worker = { postMessage() {}, terminate() {} }, client = new PlatformDragClient(() => worker);
  client.warm(); worker.onmessage({ data: { ready: true } });
  client.solve({ context: {}, edit: {} }, result => results.push(result), () => 'old');
  client.solve({ context: {}, edit: {} }, result => results.push(result), () => 'latest');
  worker.onerror(); assert.deepEqual(results, ['latest']);
  const bad = new PlatformDragClient(() => { throw Error('worker unavailable'); });
  bad.solve({ context: {}, edit: {} }, result => results.push(result), () => 'fallback');
  assert.deepEqual(results, ['latest', 'fallback']);
});

test('platform mutation journal preserves exact full-map undo and redo geometry', {
  skip: !fs.existsSync(new URL('../../../OFMP-work/platform-nov18-remote/1.json', import.meta.url)),
}, () => {
  const p = JSON.parse(fs.readFileSync(new URL('../../../OFMP-work/platform-nov18-remote/1.json', import.meta.url)));
  const id = 'e1a36736-8940-4440-9d9b-1e523344ad27', feature = p.features.find(f => f.id === id);
  const rails = platformHostRails(p), guide = platformDragGuide(p, feature, rails), q = feature.extensions.railwayPlatform.center[0];
  const edit = platformEdit(p, feature, { kind: 'end', index: 0, q, guide, originStation: guide(q).baseStation + 7 }, rails);
  const codec = new HistoryCodec(), before = codec.capture(p), oldNodes = JSON.parse(JSON.stringify(p.nodes)), changed = new Set();
  assert.equal(withPlatformNodeJournal(p, changed, () => commitPlatformEdit(p, feature, edit)), true);
  for (const id of new Set([...Object.keys(oldNodes), ...Object.keys(p.nodes)]))
    if (JSON.stringify(oldNodes[id]) !== JSON.stringify(p.nodes[id])) assert.ok(changed.has(id), 'unrecorded node ' + id);
  const after = codec.capture(p, { nodeIds: changed,
    geometryFeatureIds: p.features.filter(f => isRail(f.category) || f.extensions?.railwayPlatform).map(f => f.id) });
  assert.deepEqual(codec.restore(before).nodes, oldNodes);
  assert.deepEqual(codec.restore(after).nodes, JSON.parse(JSON.stringify(p.nodes)));
  assert.deepEqual(codec.restore(after).features, JSON.parse(JSON.stringify(p.features)));
});

for (const fixture of ['platform-current-nov18-remote', 'platform-current-nov18-conflict', 'platform-current-terminal-bank'])
  test(`drag worker context reproduces complete model edits: ${fixture}`, () => {
    const project = savedFixture(fixture), rails = platformHostRails(project);
    const feature = project.features.find(f => f.id === project.extensions.stationReexecution?.platformEdit?.id) || project.features.find(f => f.extensions?.railwayPlatform);
    const guide = platformDragGuide(project, feature, rails), q = feature.extensions.railwayPlatform.center[0], origin = guide(q);
    const context = structuredClone(dragPlanningContext(project, rails, project.features.filter(f => f.extensions?.railwayPlatform)));
    const workerFeature = context.project.features.find(f => f.id === feature.id);
    for (const [kind, index, shift] of [['end', 0, 7], ['end', 1, -6], ['body', 0, 4], ['move', 0, 5]]) {
      const args = { kind, index, q, originStation: origin.baseStation + shift, guide };
      const complete = platformEdit(project, feature, args, rails);
      const worker = platformEdit(context.project, workerFeature, { ...args, guide: () => origin }, context.rails);
      // `rail` is an internal solver backlink to the original feature, not
      // part of the editable result. Compare every returned geometry field
      // and the full prepared source signature without that backlink.
      const result = edit => edit && ({ ...edit, changes: edit.changes.map(({ rail, ...change }) => change) });
      assert.deepEqual(result(worker), result(complete), `${kind} ${index}: worker must preserve geometry and source signature`);
      if (worker) {
        const p = structuredClone(project), f = p.features.find(f => f.id === feature.id);
        assert.equal(commitPlatformEdit(p, f, worker), true);
        const expected = structuredClone(project), ef = expected.features.find(f => f.id === feature.id);
        assert.equal(commitPlatformEdit(expected, ef, complete), true);
        // Generated node identities may differ, persisted geometry may not.
        for (const rail of expected.features) assert.deepEqual(trackPoints(p, rail.id), trackPoints(expected, rail.id));
      }
    }
  });

test('C++ fish-belly search matches pre-optimization geometry across saved drag positions', () => {
  assert.ok(nativeGeometryStats.enabled);
  const calls = nativeStationStats.narrowings;
  for (const name of ['platform-current-nov18-remote', 'platform-current-nov18-conflict']) {
    const baseline = JSON.parse(fs.readFileSync(new URL('../fixtures/platform-drag-approved-hashes.json', import.meta.url)))[name];
    const p = savedFixture(name), id = p.extensions.stationReexecution.platformEdit.id, f = p.features.find(f => f.id === id), rails = platformHostRails(p);
    const guide = platformDragGuide(p, f, rails), q = f.extensions.railwayPlatform.center[0], origin = guide(q);
    for (const [i, shift] of [2, 4, 6, 8, 10, 12, 9, 6].entries()) {
      const edit = platformEdit(p, f, { kind: 'end', index: 0, q, guide, originStation: origin.baseStation + shift }, rails);
      const result = { request: edit.request, surface: edit.surface, changes: edit.changes.map(({ id, points, local, alignment }) => ({ id, points, local, alignment })), handles: edit.handles };
      assert.equal(createHash('sha256').update(JSON.stringify(result)).digest('hex'), baseline[i]);
    }
  }
  assert.ok(nativeStationStats.narrowings > calls);
});

test('C++ throat search preserves JS shapes across radii, widths, terminals and reversed widening', async () => {
  const js = await import('../../src/editor/geometry/alignment/fish-bow.js?comparison-js');
  const native = await import('../../src/editor/geometry/alignment/fish-bow.js?comparison-native');
  const enabled = nativeGeometryStats.enabled, calls = nativeStationStats.narrowings;
  try {
    for (const radius of [80, 600, 1100, 10000]) for (const sign of [-1, 1]) for (const terminal of [false, true]) {
      const options = { radius, rate: 100, bodyLength: 60, bodyShift: 8, terminalStart: terminal, allowWiderEnds: true };
      setNativeGeometryEnabled(false);
      const expected = js.fishBow(100, 360, sign * 1.5, sign * 5, sign * 2, options, eulerShift);
      setNativeGeometryEnabled(true);
      const actual = native.fishBow(100, 360, sign * 1.5, sign * 5, sign * 2, options, eulerShift);
      assert.equal(actual.pieces.length, expected.pieces.length);
      for (const key of ['left', 'right']) assert.ok(Math.abs(actual[key] - expected[key]) < 1e-6);
      for (let x = 0; x <= 500; x += 2) assert.ok(Math.abs(actual.at(x) - expected.at(x)) < 1e-6);
    }
    assert.ok(nativeStationStats.narrowings > calls);
  } finally { setNativeGeometryEnabled(enabled); }
});
