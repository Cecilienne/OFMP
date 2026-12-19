import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { createProject, addFeature } from '../../src/editor/model/model.js';
import { fillSnapshot } from '../../src/editor/fill/snapshot.js';
import { executeFill } from '../../src/editor/fill/worker.js';
import { HistoryCodec } from '../../src/editor/state/history-codec.js';
import { localCityEdge } from '../../src/editor/fill/city-edge-index.js';
import { fillOptions } from '../../src/editor/fill/options.js';
import { parcelIndex, parcelAt } from '../../src/editor/fill/parcels.js';
import { previewGenerationTarget } from '../../src/editor/fill/generation-target.js';
import { area, clip } from '../../src/editor/fill/geometry.js';
import { simplifyLandRings } from '../../src/editor/fill/land-simplification.js';
import { joinedRoadEnds } from '../../src/editor/render/junction-terminals.js';
import { FeatureSpatialIndex } from '../../src/editor/geometry/spatial-index.js';
import { FillClient } from '../../src/editor/fill/client.js';
import { cleanLandCollinear } from '../../src/editor/fill/land-linear-cleanup.js';
import { close, pointDistance } from '../../src/editor/fill/geometry.js';
import { createSeededRandom } from '../../src/building/src/ofmp-generator.mjs';
globalThis.crypto ??= webcrypto;
const ring = (a) => a.map(([x, y]) => ({ x, y }));

test('local collinear cleanup preserves the old corner removal order, including wraparound cascades', () => {
  const reference = (ring) => {
    const r = close(ring).slice(0, -1);
    for (let changed = true; changed && r.length > 3;) {
      changed = false;
      for (let i = 0; i < r.length; i++) {
        const a = r[(i + r.length - 1) % r.length],
          b = r[i],
          c = r[(i + 1) % r.length];
        if (pointDistance(b, a, c) < 0.005 && (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y) >= 0) {
          r.splice(i, 1);
          changed = true;
          break;
        }
      }
    }
    return close(r);
  };
  const random = createSeededRandom('ordered-cleanup');
  for (let sample = 0; sample < 500; sample++) {
    const vertices = Array.from({ length: 40 }, (_, i) => ({
      x: i < 20 ? i : 39 - i,
      y: (i < 20 ? 0 : 10) + (random() - 0.5) * 0.012,
    }));
    if (sample % 3 === 0) vertices.push(vertices[0]);
    assert.deepEqual(cleanLandCollinear(vertices), reference(vertices));
  }
});
test('land with all roads enabled resolves a complex open urban void without repeated global expansion', async () => {
  const p = createProject();
  p.extent = { width: 16000, height: 16000 };
  addFeature(
    p,
    'primary',
    ring([
      [1000, 1300],
      [2000, 1300],
    ]),
    { style: { widthM: 12 } },
  );
  for (const [x, y] of [
    [1420, 1450],
    [1530, 1400],
    [1550, 1550],
    [1400, 1550],
  ])
    addFeature(
      p,
      'building',
      ring([
        [x, y],
        [x + 25, y],
        [x + 25, y + 30],
        [x, y + 30],
      ]),
    );
  const stages = [],
    result = await executeFill(
      {
        snapshot: fillSnapshot(p),
        revision: 'open-urban-land',
        mode: 'land',
        previewOnly: true,
        point: { x: 1500, y: 1500 },
        options: { ignoreLowRoads: false, excludeLand: false },
      },
      { onStage: (s) => stages.push(s) },
    );
  assert.ok(result?.area > 1000, 'an open urban void became a tiny fallback fragment');
  assert.ok(
    stages.filter((s) => s === 'boundary').length <= 2,
    'open urban land repeatedly rebuilt progressively larger neighbourhoods',
  );
});
test('committing a city-edge preview reuses its exact target and local constraints without tracing the entire block again', async () => {
  const p = createProject();
  p.extent = { width: 16000, height: 16000 };
  addFeature(
    p,
    'primary',
    ring([
      [1000, 1000],
      [2000, 1000],
    ]),
    { style: { widthM: 12 } },
  );
  const common = {
      revision: 'edge-preview-commit',
      mode: 'building',
      point: { x: 1500, y: 1025 },
      options: { buildingMode: 'block', style: 'china', excludeLand: false },
    },
    preview = await executeFill({ ...common, snapshot: fillSnapshot(p), previewOnly: true });
  assert.ok(preview?.edge);
  const stages = [];
  await assert.rejects(
    executeFill(
      { ...common, seed: 'commit', selectionToken: preview.selectionToken },
      {
        onStage: (s) => stages.push(s),
        loadPack: () => {
          throw Error('matching reached');
        },
      },
    ),
    /matching reached/,
  );
  assert.ok(
    !stages.includes('boundary'),
    'commit discarded the accepted city-edge constraints and rebuilt street topology',
  );
});
test('interrupting fill retains only an exact document/scale snapshot, and later edits refresh it', async () => {
  const original = globalThis.Worker,
    workers = [];
  globalThis.Worker = class {
    constructor() {
      workers.push(this);
    }
    postMessage(m) {
      this.message = m;
    }
    terminate() {
      this.terminated = true;
    }
  };
  const client = new FillClient(),
    p = createProject(),
    payload = { mode: 'building', previewOnly: true, options: { buildingMode: 'block' }, point: { x: 50, y: 50 } },
    request = (project = p, revision = 1, scale = 1) =>
      client.request(project, revision, payload, scale).catch((e) => e.message);
  try {
    addFeature(
      p,
      'primary',
      ring([
        [0, 0],
        [100, 0],
      ]),
    );
    const first = request(),
      snapshot = workers[0].message.snapshot;
    assert.ok(client.cancelPreview());
    await first;
    const second = request();
    assert.equal(workers[1].message.snapshot, snapshot, 'cancelling a hover recomputed the unchanged full map');
    client.cancelPreview();
    await second;
    const scaled = request(p, 1, 2);
    assert.notEqual(workers[2].message.snapshot, snapshot, 'scale-dependent physical widths used an old snapshot');
    const secondSnapshot = workers[2].message.snapshot;
    client.cancelPreview();
    await scaled;
    const changed = request(p, 2, 2);
    assert.notEqual(workers[3].message.snapshot, secondSnapshot);
    client.cancelPreview();
    await changed;
    const copy = structuredClone(p),
      loaded = request(copy, 2, 2);
    assert.ok(workers[4].message.snapshot);
    client.close();
    await loaded;
    assert.equal(client.snapshotCache, null);
  } finally {
    client.close();
    globalThis.Worker = original;
  }
});
test('terminal distance reuse follows paint widths, geometry revisions and the visible road set', () => {
  const p = createProject(),
    through = addFeature(
      p,
      'primary',
      ring([
        [0, 0],
        [100, 0],
      ]),
      { id: 'through' },
    ),
    branch = addFeature(
      p,
      'street',
      ring([
        [50, 4],
        [50, 30],
      ]),
      { id: 'branch' },
    );
  let width = 12,
    queries = 0;
  const query = FeatureSpatialIndex.prototype.query;
  FeatureSpatialIndex.prototype.query = function (...args) {
    queries++;
    return query.apply(this, args);
  };
  const run = (revision, features = p.features) =>
    joinedRoadEnds(
      p,
      features,
      () => width,
      () => true,
      revision,
    );
  try {
    assert.equal(run(1).find((f) => f.id === 'branch').style.startCap, 'butt');
    const first = queries;
    width = 6;
    assert.notEqual(
      run(
        1,
        p.features.map((f) => ({ ...f, style: { ...f.style } })),
      ).find((f) => f.id === 'branch').style.startCap,
      'butt',
    );
    assert.equal(queries, first, 'zooming into the same geometry repeated segment searches');
    joinedRoadEnds(
      { ...p },
      p.features,
      () => width,
      () => true,
      1,
      p,
    );
    assert.equal(queries, first, 'a new viewport scene with the same road geometry repeated terminal searches');
    width = 14;
    assert.equal(run(1).find((f) => f.id === 'branch').style.startCap, 'butt');
    assert.ok(queries > first, 'a larger paint radius failed to refresh candidates');
    p.nodes[branch.nodes[0]].x = 150;
    assert.notEqual(run(2).find((f) => f.id === 'branch').style.startCap, 'butt');
    assert.equal(run(2, [branch])[0], branch);
  } finally {
    FeatureSpatialIndex.prototype.query = query;
  }
});
test('explicit building areas never search for a surrounding street block', async () => {
  const p = createProject();
  p.extent = { width: 30000, height: 20000 };
  addFeature(
    p,
    'residential',
    ring([
      [900, 900],
      [1150, 900],
      [1150, 1150],
      [900, 1150],
    ]),
  );
  for (let i = 0; i < 100; i++)
    addFeature(
      p,
      'building',
      ring([
        [10000 + i * 20, 10000],
        [10010 + i * 20, 10000],
        [10010 + i * 20, 10010],
        [10000 + i * 20, 10010],
      ]),
    );
  for (const buildingMode of ['draw', 'land']) {
    const stages = [],
      result = await executeFill(
        {
          snapshot: fillSnapshot(p),
          revision: 'explicit-' + buildingMode,
          mode: 'building',
          point: { x: 1000, y: 1000 },
          rings:
            buildingMode === 'draw'
              ? [
                  ring([
                    [950, 950],
                    [1050, 950],
                    [1050, 1050],
                    [950, 1050],
                  ]),
                ]
              : undefined,
          previewOnly: true,
          options: { buildingMode, excludeLand: false },
        },
        { onStage: (s) => stages.push(s) },
      );
    assert.ok(result);
    assert.ok(!stages.includes('road-input'), 'explicit target entered global street topology');
    assert.ok(!stages.includes('intersections'), 'explicit target computed road intersections');
  }
});
test('land prefers broad straight-ended corners while preserving the clicked region and its constraints', () => {
  const rings = [
      ring([
        [0, 0],
        [100, 0],
        [105, -30],
        [110, 0],
        [200, 0],
        [200, 100],
        [0, 100],
      ]),
    ],
    geometry = [rings.map((r) => [...r, r[0]].map((p) => [p.x, p.y]))],
    q = { x: 65, y: 25 },
    acute = (r) =>
      r.slice(0, -1).filter((b, i, a) => {
        const p = a[(i + a.length - 1) % a.length],
          n = a[(i + 1) % a.length],
          u = { x: p.x - b.x, y: p.y - b.y },
          v = { x: n.x - b.x, y: n.y - b.y };
        return (
          Math.acos(
            Math.max(-1, Math.min(1, (u.x * v.x + u.y * v.y) / (Math.hypot(u.x, u.y) * Math.hypot(v.x, v.y)))),
          ) <
          Math.PI / 3
        );
      }).length,
    result = simplifyLandRings(rings, 0.7, geometry, { point: q });
  assert.ok(acute(result[0]) < acute([...rings[0], rings[0][0]]), 'generated land kept every acute tip');
  assert.ok(
    area([result.map((r) => r.map((p) => [p.x, p.y]))]) > 18000,
    'corner preference removed too much usable land',
  );
  assert.ok(area(clip.difference([result.map((r) => r.map((p) => [p.x, p.y]))], geometry)) < 0.005);
});
test('an unsupported city-edge query resolves the complete topology once instead of rebuilding every larger window', async () => {
  const p = createProject();
  p.extent = { width: 16000, height: 16000 };
  addFeature(
    p,
    'primary',
    ring([
      [1000, 1000],
      [1800, 1000],
    ]),
    { style: { widthM: 10 } },
  );
  const stages = [];
  await executeFill(
    {
      snapshot: fillSnapshot(p),
      revision: 'no-fringe',
      mode: 'building',
      previewOnly: true,
      point: { x: 1400, y: 1090 },
      options: { buildingMode: 'block', ignoreLowRoads: true, excludeLand: false },
    },
    { onStage: (s) => stages.push(s) },
  );
  assert.ok(
    stages.filter((s) => s === 'boundary').length <= 3,
    'the same failed fringe repeatedly rebuilt distant geometry',
  );
});
test('physical road edges can close a building block even when its centre lines do not intersect', async () => {
  const p = createProject();
  p.extent = { width: 16000, height: 16000 };
  for (const [a, b] of [
    [
      [1005, 1000],
      [1095, 1000],
    ],
    [
      [1100, 1005],
      [1100, 1095],
    ],
    [
      [1095, 1100],
      [1005, 1100],
    ],
    [
      [1000, 1095],
      [1000, 1005],
    ],
  ])
    addFeature(p, 'primary', ring([a, b]), { style: { widthM: 20 } });
  const stages = [],
    result = await executeFill(
      {
        snapshot: fillSnapshot(p),
        revision: 'physical-room',
        mode: 'building',
        previewOnly: true,
        point: { x: 1050, y: 1050 },
        options: { buildingMode: 'block', ignoreLowRoads: false, excludeLand: false },
      },
      { onStage: (s) => stages.push(s) },
    );
  assert.ok(result);
  assert.ok(result.area > 6000 && result.area < 7000, 'the true enclosed block was replaced by a search rectangle');
  assert.ok(
    stages.filter((s) => s === 'boundary').length <= 2,
    'physical closure unnecessarily expanded to the whole map',
  );
});
test('a pointer in a soft building exclusion does not repeatedly expand street topology', async () => {
  const p = createProject();
  p.extent = { width: 16000, height: 16000 };
  for (const x of [1000, 1024])
    addFeature(
      p,
      'building',
      ring([
        [x, 1000],
        [x + 20, 1000],
        [x + 20, 1100],
        [x, 1100],
      ]),
    );
  const stages = [];
  await executeFill(
    {
      snapshot: fillSnapshot(p),
      revision: 'soft-exclusion',
      mode: 'building',
      previewOnly: true,
      point: { x: 1022, y: 1050 },
      options: { buildingMode: 'block', ignoreLowRoads: true, excludeLand: false },
    },
    { onStage: (s) => stages.push(s) },
  ).catch((e) => assert.match(e.message, /占用/));
  assert.ok(
    stages.filter((s) => s === 'boundary').length <= 1,
    'an already excluded pointer triggered repeated graph expansion',
  );
});
test('local city-edge proof agrees with the complete closed block and never exposes its search frame', () => {
  const p = createProject();
  p.extent = { width: 5000, height: 5000 };
  for (const [a, b] of [
    [
      [1000, 1000],
      [1500, 1000],
    ],
    [
      [1500, 1000],
      [1500, 1500],
    ],
    [
      [1500, 1500],
      [1000, 1500],
    ],
    [
      [1000, 1500],
      [1000, 1000],
    ],
  ])
    addFeature(p, 'primary', ring([a, b]), { style: { widthM: 10 } });
  const snapshot = fillSnapshot(p),
    options = fillOptions({ ignoreLowRoads: false, excludeLand: false, maxBlockArea: 90000 }),
    q = { x: 1020, y: 1250 },
    seed = 'unchanged-city-edge',
    early = localCityEdge(snapshot, options, q, seed);
  assert.ok(early?.plan.edge, 'large connected room failed its early area proof');
  const full = parcelIndex(snapshot, options, 'building'),
    target = parcelAt(full, q),
    plan = previewGenerationTarget(full, target, q, seed);
  assert.ok(plan.edge);
  assert.ok(
    area(clip.xor(early.plan.target.geometry, plan.target.geometry)) < 0.01,
    'local proof changed the final city-edge geometry',
  );
  assert.ok(early.plan.target.area < 10000, 'temporary proof frame became the output');
});
test('local proof cannot replace a normal small closed block with a fringe', () => {
  const p = createProject();
  p.extent = { width: 5000, height: 5000 };
  for (const [a, b] of [
    [
      [1000, 1000],
      [1100, 1000],
    ],
    [
      [1100, 1000],
      [1100, 1100],
    ],
    [
      [1100, 1100],
      [1000, 1100],
    ],
    [
      [1000, 1100],
      [1000, 1000],
    ],
  ])
    addFeature(p, 'primary', ring([a, b]), { style: { widthM: 10 } });
  assert.equal(
    localCityEdge(
      fillSnapshot(p),
      fillOptions({ ignoreLowRoads: false, excludeLand: false }),
      { x: 1050, y: 1050 },
      'small-room',
    ),
    null,
  );
});
test('ordinary curved roads share their medium node chains across history snapshots', () => {
  const p = createProject();
  for (let i = 0; i < 40; i++)
    addFeature(
      p,
      'custom_line',
      Array.from({ length: 64 }, (_, j) => ({ x: i * 100 + j, y: j % 8 })),
    );
  const c = new HistoryCodec(),
    raw = c.capture(p);
  assert.ok(raw.length < 40000, 'medium road chains are still repeated in every snapshot');
  const restored = c.restore(raw);
  assert.deepEqual(
    restored.features.map((f) => f.nodes),
    p.features.map((f) => f.nodes),
  );
  assert.deepEqual(restored.nodes, p.nodes);
});
test('point-only history updates do not inspect every unchanged line node, and ordinary edits invalidate that shortcut', () => {
  const p = createProject(),
    f = addFeature(
      p,
      'custom_line',
      Array.from({ length: 5000 }, (_, i) => ({ x: i, y: i % 17 })),
    ),
    ids = new Set(f.nodes),
    c = new HistoryCodec();
  let reads = 0;
  p.nodes = new Proxy(p.nodes, {
    get(t, k) {
      if (ids.has(k)) reads++;
      return t[k];
    },
  });
  const first = c.capture(p);
  reads = 0;
  const point = addFeature(p, 'custom_point', [{ x: 20, y: 40 }]);
  const second = c.capture(p, { pointOnly: true });
  assert.ok(reads < 100, 'point insertion reread the entire unrelated line geometry: ' + reads);
  assert.equal(c.restore(first).features.length, 1);
  assert.equal(c.restore(second).features.length, 2);
  p.nodes[f.nodes[20]].x = 123;
  f.name = 'changed';
  const third = c.capture(p);
  assert.equal(c.restore(third).nodes[f.nodes[20]].x, 123);
  assert.equal(c.restore(third).features[0].name, 'changed');
  assert.equal(c.restore(second).nodes[f.nodes[20]].x, 20);
  p.features = p.features.filter((f) => f.id !== point.id);
  delete p.nodes[point.nodes[0]];
  const fourth = c.capture(p, { pointOnly: true });
  assert.equal(c.restore(fourth).features.length, 1);
  assert.ok(!c.restore(fourth).nodes[point.nodes[0]]);
});
test('history snapshots share large alignment metadata and preserve nested edits independently', () => {
  const p = createProject(),
    f = addFeature(
      p,
      'primary',
      ring([
        [0, 0],
        [100, 0],
      ]),
    );
  f.extensions.smartEndTargets = {
    end: { targetPath: Array.from({ length: 4000 }, (_, i) => ({ x: i, y: i * 0.5 })) },
  };
  p.extensions.engineeringGuides = {
    road: Array.from({ length: 1200 }, (_, i) => ({
      id: 'g' + i,
      type: 'line',
      a: { x: i, y: 0 },
      b: { x: i, y: 100 },
    })),
    rail: [],
  };
  const c = new HistoryCodec(),
    before = c.capture(p);
  assert.ok(before.length < 20000, 'every point edit still duplicates large road and engineering metadata');
  f.extensions.smartEndTargets.end.targetPath[12].x = 99;
  p.extensions.engineeringGuides.road[0].a.x = 7;
  const after = c.capture(p),
    old = c.restore(before),
    now = c.restore(after);
  assert.equal(old.features[0].extensions.smartEndTargets.end.targetPath[12].x, 12);
  assert.equal(now.features[0].extensions.smartEndTargets.end.targetPath[12].x, 99);
  assert.equal(old.extensions.engineeringGuides.road[0].a.x, 0);
  assert.equal(now.extensions.engineeringGuides.road[0].a.x, 7);
});
