import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { measuredPath, pathHit } from '../../src/editor/geometry/alignment/turnout.js';
import { savedFixture, explicitPick, surfaceMetrics, trackPoints, curvedBank, addCurvedPlatform, bankGaps } from '../helpers/platform-complex.mjs';
import { platformRails, previewPlatformPlan, applyPlatformPlan, platformEdit, commitPlatformEdit, syncPlatforms } from '../../src/editor/model/platforms.js';
import { validateProject } from '../../src/editor/model/model.js';
import { removeFeature } from '../../src/editor/model/model.js';
import { selfIntersects } from '../../src/editor/geometry/engineering-connector.js';

function attached(project, feature) {
  const metrics = surfaceMetrics(project, feature), clearance = feature.extensions.railwayPlatform.options.clearance;
  for (const [side, values] of metrics.clearance.entries()) {
    assert.ok(values.min >= clearance - 0.05, `face ${side} intersects clearance: ${values.min}`);
    assert.ok(values.max <= clearance + 1, `face ${side} floats away from its host: ${values.max}m`);
  }
  const options = feature.extensions.railwayPlatform.options;
  assert.ok(metrics.minWidth >= (options.shape === 'belly' ? options.minWidth : options.width) - 1e-5,
    `${options.shape} width ${metrics.minWidth}, expected ${options.shape === 'belly' ? options.minWidth : options.width}`);
  assert.ok(metrics.maxWidth <= (options.shape === 'belly' ? options.maxWidth : options.width) + 1e-5);
  const points = feature.nodes.map(id => project.nodes[id]);
  assert.equal(selfIntersects([...points, points[0]]), false);
  for (const rail of project.features) {
    const pieces = rail.extensions?.stationRailSegments?.pieces;
    if (!pieces) continue;
    const runs = [];
    for (const piece of pieces) {
      const curvature = (piece.k0 + piece.k1) / 2;
      if (Math.abs(curvature) <= 1e-6) continue;
      if (!runs.length || runs.at(-1).sign * curvature < 0)
        runs.push({ sign: curvature, length: 0, turn: 0 });
      runs.at(-1).length += piece.length;
      runs.at(-1).turn += curvature * piece.length;
    }
    // An internal short reverse curve has a change of sign on BOTH sides.
    // The first/last run can be the necessary connection to the existing
    // railway; treating that connection as an internal ripple falsely
    // rejects the bank whose appearance the user explicitly approved.
    for (const { length, turn } of runs.slice(1, -1))
      assert.ok(length >= 30 || length * Math.abs(turn) < 0.05,
        `${rail.id}: a ${length}m internal reverse bend deflects by ${turn} radians`);
  }
}

function separated(project, ids) {
  // Include host pairs outside their platform, not only the followers.
  for (let i = 1; i < ids.length; i++) {
    const gap = bankGaps(project, ids[i - 1], ids[i]);
    assert.ok(gap.min > 4.45, `adjacent tracks ${i - 1}/${i}: ${JSON.stringify(gap)}`);
  }
}

test('the user-approved three-platform bank retains its attached geometry and two broad curvature reversals', () => {
  const project = savedFixture('platform-current-whole-bank');
  for (const id of ['d014eedc-237e-4974-84ed-7eed65cbd13e', 'a95408a8-0edd-406f-a48e-c6dd40a39c0c']) {
    const data = structuredClone(project.features.find(f => f.id === id).extensions.railwayPlatform);
    removeFeature(project, id);
    const rails = platformRails(project), pick = explicitPick(rails, data.tracks, data.center[Math.floor(data.center.length / 2)]);
    const plan = previewPlatformPlan(project, pick, data.options, null, rails);
    assert.ok(plan?.points);
    for (const change of plan.changes) {
      let previous = 0, reversals = 0;
      for (const piece of change.alignment.pieces) {
        const curvature = (piece.k0 + piece.k1) / 2;
        if (Math.abs(curvature) < 1e-6) continue;
        if (previous && previous * curvature < 0) reversals++;
        previous = curvature;
      }
      assert.ok(reversals <= 2, `${change.id}: ${reversals} curvature reversals`);
    }
    attached(project, applyPlatformPlan(project, plan));
  }
  const gap = bankGaps(project, '01862d96-ac7c-4c25-b782-7109e2918c71', '82a4bf42-87a8-4d20-8258-22293da77e68');
  assert.ok(gap.min > 4.95 && gap.max < 5.05, JSON.stringify(gap));
  // Pin the complete geometry behind the image the user approved, rather
  // than accepting another merely feasible solution. Ignore generated IDs
  // and sub-micrometre floating-point differences only.
  const geometry = project.features.map(feature => ({
    key: feature.extensions?.railwayPlatform?.tracks.join('/') || feature.id,
    points: trackPoints(project, feature.id).map(q => [q.x, q.y].map(value => Math.round(value * 1e6) / 1e6)),
  })).sort((a, b) => a.key.localeCompare(b.key));
  const approved = JSON.parse(fs.readFileSync(new URL('../fixtures/platform-approved-geometry.json', import.meta.url)));
  // Keep the approved baseline fingerprint immutable. Automatic simplification
  // now removes rail vertices too, so compare the resulting curves in both
  // directions instead of requiring the old redundant vertex list verbatim.
  assert.equal(createHash('sha256').update(JSON.stringify(approved)).digest('hex'),
    'b25934241c73ef8f6c4bfcb142f99c721866f12284f3ab1e48060ef3c3f248bc');
  assert.deepEqual(geometry.map(g => g.key), approved.map(g => g.key));
  for (let i = 0; i < geometry.length; i++) {
    const actual = geometry[i].points.map(([x,y]) => ({x,y}));
    const expected = approved[i].points.map(([x,y]) => ({x,y}));
    const a = measuredPath(actual), b = measuredPath(expected);
    assert.ok(Math.max(...actual.map(p => pathHit(b,p).d), ...expected.map(p => pathHit(a,p).d)) < .011,
      `approved geometry changed beyond the 1cm rail sampling tolerance: ${geometry[i].key}`);
  }
});

test('the exact saved state before terminal creation generates an attached platform and a parallel outer bank', () => {
  const project = savedFixture('platform-terminal-before-create'), data = project.extensions.stationReexecution.platform;
  const rails = platformRails(project), first = rails.find(r => r.id === data.tracks[0]);
  const interval = { start: data.constraint.start * first.path.length, end: data.constraint.end * first.path.length };
  const pick = explicitPick(rails, data.tracks, (interval.start + interval.end) / 2);
  const locked = new Map(rails.filter(r => r.feature.extensions.platformLocked).map(r => [r.id, trackPoints(project, r.id)]));
  const plan = previewPlatformPlan(project, pick, data.options, interval, rails);
  assert.ok(plan?.points, plan?.blocked);
  const feature = applyPlatformPlan(project, plan);
  assert.deepEqual(trackPoints(project, feature.id), plan.points);
  attached(project, feature);
  for (const [id, before] of locked) assert.deepEqual(trackPoints(project, id), before);
  const gap = bankGaps(project, data.tracks[0], 'b386c119-979b-41fe-91f0-04f38da0594e');
  assert.ok(gap.samples > 20);
  assert.ok(gap.min > 4.95 && gap.max < 5.05, JSON.stringify(gap));
});

for (const curve of ['arc', 'reverse']) for (const shape of ['belly', 'straight'])
  for (const placement of ['terminal', 'near']) for (const reversed of [false, true]) {
    test(`${curve} ${shape} ${placement} reversed=${reversed}: preview, commit and reload stay attached`, () => {
      const { project, ids } = curvedBank({ curve, reversed });
      const { plan, feature } = addCurvedPlatform(project, ids, { shape, placement, reversed });
      assert.deepEqual(trackPoints(project, feature.id), plan.points);
      attached(project, feature);
      separated(project, ids);
      for (const [a, b] of [[ids[0], ids[1]], [ids[2], ids[3]]]) {
        const gap = bankGaps(project, a, b);
        assert.ok(gap.samples > 50);
        assert.ok(gap.min > 4.95 && gap.max < 5.05, JSON.stringify(gap));
      }
      const loaded = validateProject(structuredClone(project));
      syncPlatforms(loaded, { settle: true });
      assert.deepEqual(trackPoints(loaded, feature.id), trackPoints(project, feature.id));
      attached(loaded, loaded.features.find(f => f.id === feature.id));
    });
  }

test('both locked hosts allow endpoint resizing without moving any railway', () => {
  const project = savedFixture('platform-current-terminal-bank');
  const feature = project.features.find(f => f.id === '301681d9-8c33-419c-9351-25346c86a0ef');
  for (const id of feature.extensions.railwayPlatform.tracks)
    project.features.find(f => f.id === id).extensions.platformLocked = true;
  const before = new Map(platformRails(project).map(r => [r.id, trackPoints(project, r.id)]));
  const end = feature.extensions.railwayPlatform.center.at(-1), start = feature.extensions.railwayPlatform.center[0];
  const q = { x: end.x * 0.85 + start.x * 0.15, y: end.y * 0.85 + start.y * 0.15 };
  const edit = platformEdit(project, feature, { kind: 'end', index: 1, q });
  assert.ok(edit, 'locked railway geometry must not disable platform length editing');
  assert.deepEqual(edit.changes, []);
  assert.equal(commitPlatformEdit(project, feature, edit), true);
  for (const [id, points] of before) assert.deepEqual(trackPoints(project, id), points);
  assert.ok(feature.extensions.railwayPlatform.center.length > 2);
  assert.ok(Math.hypot(feature.extensions.railwayPlatform.center.at(-1).x - end.x,
    feature.extensions.railwayPlatform.center.at(-1).y - end.y) > 10);
  const loaded = validateProject(structuredClone(project));
  syncPlatforms(loaded, { settle: true });
  assert.deepEqual(trackPoints(loaded, feature.id), trackPoints(project, feature.id));
  for (const [id, points] of before) assert.deepEqual(trackPoints(loaded, id), points);
});

for (const index of [0, 1]) test(`both locked hosts keep an attached island while shortening endpoint ${index}`, () => {
  const project = savedFixture('platform-current-whole-bank');
  const feature = project.features.find(f => f.id === '68c9ff95-0b54-47ce-96e9-f433aceaad3c');
  const before = new Map(platformRails(project).map(r => [r.id, trackPoints(project, r.id)]));
  const center = feature.extensions.railwayPlatform.center;
  const q = center[Math.round((center.length - 1) * (index ? 0.8 : 0.2))];
  const edit = platformEdit(project, feature, { kind: 'end', index, q });
  assert.ok(edit);
  assert.deepEqual(edit.changes, []);
  assert.equal(commitPlatformEdit(project, feature, edit), true);
  attached(project, feature);
  for (const [id, points] of before) assert.deepEqual(trackPoints(project, id), points);
  const loaded = validateProject(structuredClone(project));
  syncPlatforms(loaded, { settle: true });
  assert.deepEqual(trackPoints(loaded, feature.id), trackPoints(project, feature.id));
});

for (const curve of ['arc', 'reverse']) for (const reversed of [false, true])
  for (const shapes of [['belly', 'straight'], ['straight', 'belly'], ['belly', 'belly'], ['straight', 'straight']]) {
    test(`shared ${curve} bank ${shapes.join('+')} reversed=${reversed}: two platforms remain attached`, () => {
      const { project, ids } = curvedBank({ curve, reversed, radius: 700, count: 6 });
      const first = addCurvedPlatform(project, ids, { shape: shapes[0], placement: 'near', reversed }).feature;
      separated(project, ids);
      const second = addCurvedPlatform(project, ids.slice(2), { shape: shapes[1], placement: 'terminal', reversed }).feature;
      attached(project, first);
      attached(project, second);
      separated(project, ids);
      // The ordinary running-track gap between the two platforms stays 5m.
      const gap = bankGaps(project, ids[2], ids[3]);
      assert.ok(gap.min > 4.95 && gap.max < 5.05, JSON.stringify(gap));
      const loaded = validateProject(structuredClone(project));
      syncPlatforms(loaded, { settle: true });
      for (const feature of [first, second]) {
        assert.deepEqual(trackPoints(loaded, feature.id), trackPoints(project, feature.id));
        attached(loaded, loaded.features.find(f => f.id === feature.id));
      }
    });
  }
