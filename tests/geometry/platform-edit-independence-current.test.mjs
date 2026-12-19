import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { createProject, addFeature, removeFeature } from '../../src/editor/model/model.js';
import { platformRails, previewPlatformPlan, applyPlatformPlan, syncPlatforms } from '../../src/editor/model/platforms.js';
import { PLATFORM_DEFAULTS, platformPick } from '../../src/editor/geometry/alignment/platform.js';
import { moveNodes, deleteNodes } from '../../src/editor/geometry/node-edit.js';
import { insertAt } from '../../src/editor/geometry/geometry.js';
import { moveObjects, transformObjects, transferObjects } from '../../src/editor/geometry/object-edit.js';
import { simplifyPreview, applySimplification } from '../../src/editor/geometry/simplify.js';
import { smoothPreview, applySmoothing } from '../../src/editor/geometry/smooth-line.js';
import { appendContinuation } from '../../src/smart-roads/model/continuation.js';
import { reverseDirection } from '../../src/editor/model/properties.js';
import { platformRailIntrudes } from '../../src/editor/geometry/alignment/platform-edit-policy.js';
import { measuredPath } from '../../src/editor/geometry/alignment/turnout.js';
import { savedFixture } from '../helpers/platform-complex.mjs';

globalThis.crypto ??= webcrypto;
const points = (p, f) => f.nodes.map(id => ({ ...p.nodes[id] }));
function fixture() {
  const p = createProject();
  const rails = [0, 16].map(y => addFeature(p, 'rail', [
    { x: 0, y }, { x: 250, y: y + .15 }, { x: 500, y },
    { x: 750, y: y + .15 }, { x: 1000, y },
  ]));
  for (const rail of rails) rail.extensions.platformLocked = true;
  const rs = platformRails(p), pick = platformPick(rs, { x: 500, y: 8 });
  const plan = previewPlatformPlan(p, pick, { ...PLATFORM_DEFAULTS.island, length: 200 });
  assert.ok(plan?.points, plan?.blocked);
  const platform = applyPlatformPlan(p, plan);
  for (const rail of rails) delete rail.extensions.platformLocked;
  syncPlatforms(p, { settle: true });
  return { p, rails, platform };
}
const edits = {
  'move nodes': (p, f) => moveNodes(p, f, [f.nodes[2]], { x: 2, y: 5 }),
  'insert node': (p, f) => {
    const a = p.nodes[f.nodes[0]], b = p.nodes[f.nodes[1]];
    const id = insertAt(p, f, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    moveNodes(p, f, [id], { x: 0, y: 1 });
  },
  'delete node': (p, f) => deleteNodes(p, f, [f.nodes[2]]),
  'continue': (p, f) => appendContinuation(p, f, [p.nodes[f.nodes.at(-1)], { x: 1100, y: 8 }]),
  'smooth': (p, f) => applySmoothing(p, smoothPreview(p, [f.id], 1)),
  'simplify': (p, f) => applySimplification(p, simplifyPreview(p, [f.id], .3)),
  'move object': (p, f) => moveObjects(p, [f.id], { x: 12, y: 5 }),
  'transform': (p, f) => transformObjects(p, [f.id], { center: { x: 500, y: 0 }, scaleX: 1.1, scaleY: 1.1, rotation: .3 }),
  'change layer': (p, f) => transferObjects(p, [f], f.geometry === 'line' ? 'tram' : 'building'),
  'reverse': (_p, f) => reverseDirection(f),
};
for (const subject of ['rail', 'platform']) for (const [name, edit] of Object.entries(edits)) {
  if (subject === 'platform' && name === 'continue') continue;
  test(`ordinary ${subject} ${name} has identical geometry with and without a station binding`, () => {
    const { p, rails, platform } = fixture();
    const f = subject === 'rail' ? rails[0] : platform;
    const plain = structuredClone(p), ordinary = plain.features.find(item => item.id === f.id);
    delete plain.extensions.platformLayout;
    for (const item of plain.features) delete item.extensions.railwayPlatform;
    const railBefore = rails.map(rail => points(p, rail));
    edit(plain, ordinary);
    edit(p, f);
    syncPlatforms(p, { settle: true }); syncPlatforms(p); syncPlatforms(p, { force: true });
    assert.deepEqual(points(p, f), points(plain, ordinary), 'station synchronization must not rewrite the edited geometry');
    assert.equal(f.category, ordinary.category);
    for (const [index, rail] of rails.entries())
      assert.deepEqual(points(p, rail), subject === 'rail' && rail.id === f.id ? points(plain, ordinary) : railBefore[index], 'an ordinary edit must not move any other railway');
    if (subject === 'platform') assert.notEqual(platform.extensions.platformLocked, true, 'manual editing must not silently change the station lock');
  });
}

test('moving railways away leaves an unlocked station at exactly the same position', () => {
  const { p, rails, platform } = fixture(), before = points(p, platform);
  moveObjects(p, rails.map(f => f.id), { x: 0, y: 40 });
  syncPlatforms(p, { settle: true });
  assert.deepEqual(points(p, platform), before);
});
test('deleting a platform leaves the displaced railways exactly unchanged', () => {
  const { p, rails, platform } = fixture(), before = rails.map(f => points(p, f));
  removeFeature(p, platform.id); syncPlatforms(p, { settle: true });
  assert.deepEqual(rails.map(f => points(p, f)), before);
});
test('invasion adapts only an unlocked station to the actual edited railway', () => {
  for (const locked of [false, true]) {
    const { p, rails, platform } = fixture(), before = points(p, platform);
    platform.extensions.platformLocked = locked;
    moveObjects(p, [rails[0].id], { x: 0, y: 4 });
    const edited = points(p, rails[0]);
    syncPlatforms(p, { settle: true });
    assert.deepEqual(points(p, rails[0]), edited);
    if (locked) assert.deepEqual(points(p, platform), before);
    else assert.notDeepEqual(points(p, platform), before, 'actual invasion must adapt the unlocked station');
  }
});
for (const direction of ['parallel', 'crossing', 'collapsed host gap']) {
  test(`ordinary ${direction} invasion refits the station without moving any railway`, () => {
    const { p, rails, platform } = fixture(), before = points(p, platform);
    let intruder;
    if (direction === 'collapsed host gap') {
      intruder = rails[0]; moveObjects(p, [intruder.id], { x: 0, y: 14 });
    } else intruder = addFeature(p, 'rail', direction === 'parallel'
      ? [{ x: 0, y: 8 }, { x: 1000, y: 8 }]
      : [{ x: 500.123, y: -1000 }, { x: 500.123, y: 1000 }]);
    const railBefore = p.features.filter(f => f.geometry === 'line').map(f => points(p, f));
    assert.equal(syncPlatforms(p), true);
    assert.notDeepEqual(points(p, platform), before);
    assert.deepEqual(p.features.filter(f => f.geometry === 'line').map(f => points(p, f)), railBefore);
    for (const rail of p.features.filter(f => f.geometry === 'line'))
      assert.equal(platformRailIntrudes(p, platform, { feature: rail, path: measuredPath(points(p, rail)) }), false, direction);
    const surface = points(p, platform);
    syncPlatforms(p); syncPlatforms(JSON.parse(JSON.stringify(p)));
    assert.deepEqual(points(p, platform), surface);
  });
}
for (const mode of ['side', 'island']) for (const structure of ['bridge', 'tunnel']) {
  test(`generated ${mode} platform immediately inherits the local railway ${structure} plane`, () => {
    const p = createProject(), rails = [0, 5].map(y => addFeature(p, 'rail', [{ x: 0, y }, { x: 1000, y }]));
    for (const rail of rails) rail.spans = [{ from: rail.nodes[0], to: rail.nodes[1], kind: structure, level: structure === 'bridge' ? 2 : -2 }];
    const rs = platformRails(p), pick = platformPick(rs, { x: 500, y: mode === 'side' ? -5 : 2.5 }, mode);
    const plan = previewPlatformPlan(p, pick, { ...PLATFORM_DEFAULTS[mode] });
    const platform = applyPlatformPlan(p, plan);
    assert.equal(platform.structure, structure);
    assert.equal(platform.level, structure === 'bridge' ? 2 : -2);
  });
}

test('invasion detection handles short crossings between distant vertices, holes, clearance, touching and different planes', () => {
  const p = createProject(), f = addFeature(p, 'platform_area', [
    { x: .123, y: 0 }, { x: .223, y: 0 }, { x: .223, y: 10 }, { x: .123, y: 10 },
  ]);
  f.extensions.railwayPlatform = { options: { clearance: 0 } };
  const make = (a, b, level = 0) => {
    const feature = addFeature(p, 'rail', [a, b], { level });
    return { feature, path: measuredPath(points(p, feature)) };
  };
  assert.equal(platformRailIntrudes(p, f, make({ x: -1000, y: 5 }, { x: 1000, y: 5 })), true);
  assert.equal(platformRailIntrudes(p, f, make({ x: -1000, y: 0 }, { x: 1000, y: 0 })), false);
  assert.equal(platformRailIntrudes(p, f, make({ x: -1000, y: 5 }, { x: 1000, y: 5 }, 2)), false);
  f.extensions.railwayPlatform.options.clearance = 1.7;
  assert.equal(platformRailIntrudes(p, f, make({ x: -.877, y: 2 }, { x: -.877, y: 8 })), true);
  assert.equal(platformRailIntrudes(p, f, make({ x: -1.577, y: 2 }, { x: -1.577, y: 8 })), false);
  const hole = addFeature(p, 'platform_area', [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }]);
  f.holes = [hole.nodes]; f.nodes = addFeature(p, 'platform_area', [{ x: -5, y: -5 }, { x: 15, y: -5 }, { x: 15, y: 15 }, { x: -5, y: 15 }]).nodes;
  assert.equal(platformRailIntrudes(p, f, make({ x: 3, y: 5 }, { x: 7, y: 5 })), false);
});

for (const fixtureName of ['platform-current-nov18-remote', 'platform-current-whole-bank']) {
  test(`ordinary edits remain independent through repeated save/reopen in ${fixtureName}`, () => {
    let p = savedFixture(fixtureName);
    let f = p.features.filter(item => item.extensions?.railwayPlatform).at(-1);
    f.extensions.platformLocked = false;
    syncPlatforms(p);
    let plain = structuredClone(p);
    delete plain.extensions.platformLayout;
    for (const feature of plain.features) delete feature.extensions.railwayPlatform;
    const hostId = f.extensions.railwayPlatform.tracks[0];
    const host = () => p.features.find(item => item.id === hostId);
    const otherHost = () => plain.features.find(item => item.id === hostId);
    const compare = () => {
      syncPlatforms(p, { settle: true });
      for (const rail of p.features.filter(item => item.geometry === 'line')) {
        const ordinary = plain.features.find(item => item.id === rail.id);
        if (ordinary) assert.deepEqual(points(p, rail), points(plain, ordinary));
      }
      p = JSON.parse(JSON.stringify(p)); plain = JSON.parse(JSON.stringify(plain));
      syncPlatforms(p);
      assert.deepEqual(points(p, host()), points(plain, otherHost()));
    };
    const center = f.extensions.railwayPlatform.center[Math.floor(f.extensions.railwayPlatform.center.length / 2)];
    const nearest = host().nodes.reduce((a, b) => Math.hypot(p.nodes[a].x - center.x, p.nodes[a].y - center.y) < Math.hypot(p.nodes[b].x - center.x, p.nodes[b].y - center.y) ? a : b);
    moveNodes(p, host(), [nearest], { x: .3, y: 2 });
    moveNodes(plain, otherHost(), [nearest], { x: .3, y: 2 }); compare();
    applySimplification(p, simplifyPreview(p, [hostId], .2));
    applySimplification(plain, simplifyPreview(plain, [hostId], .2)); compare();
    moveObjects(p, [hostId], { x: 10, y: -4 });
    moveObjects(plain, [hostId], { x: 10, y: -4 }); compare();
    f = p.features.find(item => item.id === f.id);
    const before = points(p, f), railBefore = p.features.filter(item => item.geometry === 'line').map(item => points(p, item));
    moveObjects(p, [f.id], { x: 8, y: -3 }); syncPlatforms(p);
    assert.deepEqual(points(p, f), before.map(q => ({ x: q.x + 8, y: q.y - 3 })));
    assert.deepEqual(p.features.filter(item => item.geometry === 'line').map(item => points(p, item)), railBefore);
    assert.equal(f.extensions.platformLocked, false);
  });
}
