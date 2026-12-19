import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { createProject, addFeature, removeFeature, validateProject } from '../../src/editor/model/model.js';
import {
  platformRails,
  platformHostRails,
  reversePlatformTrack,
  previewPlatformPlan,
  applyPlatformPlan,
  syncPlatforms,
  platformEdit,
  commitPlatformEdit,
  platformBodyHandles,
} from '../../src/editor/model/platforms.js';
import { connectPaths, connectSelectedPaths } from '../../src/editor/geometry/connect-paths.js';
import { disconnectLineAt, insertAt } from '../../src/editor/geometry/geometry.js';
import { deleteNodes } from '../../src/editor/geometry/node-edit.js';
import { copyObjects, pasteObjects, transferObjects } from '../../src/editor/geometry/object-edit.js';
import { reverseDirection } from '../../src/editor/model/properties.js';
import { applySmoothing, smoothPreview } from '../../src/editor/geometry/smooth-line.js';
import { applySimplification, simplifyPreview } from '../../src/editor/geometry/simplify.js';
import { PLATFORM_DEFAULTS, platformPick, platformPlacement, transverseHit } from '../../src/editor/geometry/alignment/platform.js';
import { stationLayout } from '../../src/editor/geometry/alignment/station-layout.js';
import { measuredPath, pathPose, pathHit, pathLineSegments } from '../../src/editor/geometry/alignment/turnout.js';
import { validateAlignment } from '../../src/editor/geometry/alignment/alignment.js';

const fixture = (count = 6, length = 3000, nodes = 2) => {
  const p = createProject();
  for (let i = 0; i < count; i++)
    addFeature(
      p,
      'rail',
      Array.from({ length: nodes }, (_, j) => ({ x: (j / (nodes - 1)) * length, y: i * 4.8 })),
    );
  return p;
};
const coords = (p, f) => f.nodes.map((id) => ({ id, ...p.nodes[id] }));
const draw = (p, index = 0, x = 1500, options = {}) => {
  const rs = platformRails(p),
    a = rs[index],
    b = rs[index + 1],
    pa = transverseHit(a.path, { x, y: 0, angle: 0 }, 2200),
    pb = transverseHit(b.path, pa, 2200);
  const pick = platformPick(rs, { x, y: (pa.y + pb.y) / 2 }),
    preview = previewPlatformPlan(p, pick, { ...PLATFORM_DEFAULTS.island, length: 300, ...options });
  assert.ok(preview);
  return applyPlatformPlan(p, preview);
};
const railY = (p, id, x) =>
  transverseHit(platformRails(p).find((r) => r.id === id).path, { x, y: 0, angle: 0 }, 2200)?.y;

test('R600 short throats allow wider platform ends and commit the same bounded preview', () => {
  const p = fixture(7, 480);
  p.features[3].extensions.platformLocked = true;
  const before = coords(p, p.features[3]);
  const options = { ...PLATFORM_DEFAULTS.island, shape: 'belly', minWidth: 4, maxWidth: 12, bodyLength: 60, radius: 600, length: 105 };
  const rails = platformRails(p), pick = platformPick(rails, { x: 240, y: 16.8 });
  const preview = previewPlatformPlan(p, pick, options);
  assert.ok(preview?.points, preview?.blocked);
  assert.ok(preview.width[0] > options.minWidth + 1);
  assert.ok(Math.min(...preview.width) >= options.minWidth);
  const platform = applyPlatformPlan(p, preview);
  assert.deepEqual(coords(p, p.features[3]), before);
  assert.deepEqual(platform.nodes.map((id) => p.nodes[id]), preview.points);
  for (const rail of p.features.filter((f) => f.extensions?.stationRailSegments))
    for (const range of rail.extensions.stationRailSegments.ranges)
      assert.ok(validateAlignment(range, { minimumRadius: 600, curvatureRate: options.rate * 1e-6, minimumTangent: 0, variableRate: true }));
});

test('a narrow locked corridor fills the gap between both tracks regardless of platform design settings', () => {
  const p = fixture(2, 480);
  for (const rail of p.features) rail.extensions.platformLocked = true;
  const rails = platformRails(p), pick = platformPick(rails, { x: 240, y: 2.4 });
  const options = { ...PLATFORM_DEFAULTS.island, shape: 'belly', minWidth: 4, length: 140 };
  const preview = previewPlatformPlan(p, pick, options);
  assert.ok(preview?.points);
  assert.deepEqual(preview.changes, []);
  assert.ok(preview.width.every(width => Math.abs(width - 1.4) < 1e-5));
  assert.ok(preview.points.every(point => point.y >= 1.7 - 1e-5 && point.y <= 3.1 + 1e-5));
  const straight = previewPlatformPlan(p, pick, { ...options, shape: 'straight', width: 50, radius: 10000, rate: 1,
    bodyLength: 130, bodyShift: 40, simplifyTolerance: 0.2 });
  assert.deepEqual(straight?.points, preview.points);
  const edge = preview.points[0];
  assert.ok(Math.abs(pathHit(preview.pick.first.path, edge).d - options.clearance) < 1e-5);
  const before = p.features.map(f => coords(p, f));
  const platform = applyPlatformPlan(p, preview);
  assert.deepEqual(platform.nodes.map(id => p.nodes[id]), preview.points);
  assert.equal(platform.extensions.railwayPlatform.mode, 'island');
  assert.deepEqual(new Set(platform.extensions.railwayPlatform.tracks), new Set(rails.map(rail => rail.id)));
  assert.deepEqual(platformBodyHandles(p, platform), []);
  const edited = platformEdit(p, platform, { kind: 'end', index: 1, q: { x: 350, y: 2.4 } });
  assert.ok(edited?.surface.width.every(width => Math.abs(width - 1.4) < 1e-5));
  assert.ok(commitPlatformEdit(p, platform, edited));
  assert.deepEqual(p.features.slice(0, 2).map(f => coords(p, f)), before);
  validateProject(p);
});

test('an island request cannot be evaluated or committed with only one host', () => {
  const p = fixture(1, 480);
  const rails = platformRails(p);
  const options = PLATFORM_DEFAULTS.side;
  const pick = platformPick(rails, { x: 240, y: 1 }, 'side');
  const side = previewPlatformPlan(p, pick, options);
  assert.ok(side?.points);
  assert.equal(previewPlatformPlan(p, { ...pick, mode: 'island' }, options), null);
  assert.throws(() => applyPlatformPlan(p, { ...side, pick: { ...side.pick, mode: 'island' } }));
  assert.equal(p.features.length, 1);
});

test('an island request with no clearance between locked rails never creates an exterior platform', () => {
  const p = fixture(2, 480);
  for (const rail of p.features) rail.extensions.platformLocked = true;
  const rails = platformRails(p), pick = platformPick(rails, { x: 240, y: 2.4 }, 'island');
  assert.equal(previewPlatformPlan(p, pick, { ...PLATFORM_DEFAULTS.island, clearance: 2.5 }), null);
  assert.equal(p.features.length, 2);
});

test('a straight island corrects an over-wide gap on the unlocked track instead of clipping one face', () => {
  const p = createProject();
  const fixed = addFeature(p, 'rail', [{ x: 0, y: 0 }, { x: 1600, y: 0 }]);
  fixed.extensions.platformLocked = true;
  const movable = addFeature(p, 'rail', [{ x: 0, y: 15.3 }, { x: 1600, y: 15.3 }]);
  const rails = platformRails(p);
  const pick = { first: rails[0], second: rails[1], side: 1, hit: pathPose(rails[0].path, 800) };
  const options = { ...PLATFORM_DEFAULTS.island, width: 10, clearance: 1.7, length: 280, simplifyTolerance: 0.2 };
  const plan = previewPlatformPlan(p, pick, options);
  assert.ok(plan?.points && !plan.sideFallback);
  assert.deepEqual(plan.changes.map(change => change.id), [movable.id]);
  const before = coords(p, fixed);
  const platform = applyPlatformPlan(p, plan);
  assert.deepEqual(coords(p, fixed), before);
  assert.deepEqual(platform.nodes.map(id => p.nodes[id]), plan.points);
  const [first, second] = plan.request.tracks.map(id => platformRails(p).find(rail => rail.id === id));
  const half = plan.points.length / 2;
  for (const [rail, face] of [[first, plan.points.slice(0, half)], [second, plan.points.slice(half)]])
    for (const point of face) assert.ok(Math.abs(pathHit(rail.path, point).d - options.clearance) < 0.1);
  assert.ok(plan.width.every(width => Math.abs(width - options.width) < 1e-5));
});

test('a curved platform retries the lead fit with only one host track unlocked', () => {
  const p = createProject();
  for (let i = 0; i < 2; i++) {
    const radius = 700 + 4.5 * i;
    addFeature(p, 'rail', Array.from({ length: 80 }, (_, j) => {
      const angle = (j / 79 - 0.5) * 1.55;
      return { x: radius * Math.sin(angle), y: radius * Math.cos(angle) };
    }), { extensions: { platformLocked: i === 0 } });
  }
  const locked = coords(p, p.features[0]);
  const rails = platformRails(p);
  const pick = platformPick(rails, { x: 0, y: 702.25 });
  const options = { ...PLATFORM_DEFAULTS.island, shape: 'belly', minWidth: 4,
    maxWidth: 9, bodyLength: 25, radius: 560, length: 120 };
  const preview = previewPlatformPlan(p, pick, options);
  assert.ok(preview?.points, preview?.blocked);
  assert.deepEqual(preview.changes.map(change => change.id), [rails[1].id]);
  assert.ok(Math.min(...preview.width) >= options.minWidth);
  const platform = applyPlatformPlan(p, preview);
  assert.deepEqual(coords(p, p.features[0]), locked);
  assert.deepEqual(platform.nodes.map(id => p.nodes[id]), preview.points);
  validateProject(p);
});

test('an R600 island on a short R500 curve widens without letting adjacent rails cross', () => {
  const p = createProject();
  for (let i = 0; i < 7; i++) {
    addFeature(p, 'rail', Array.from({ length: 97 }, (_, j) => {
      const a = (j * 5 - 240) / 500;
      return { x: 240 + 500 * Math.sin(a), y: i * 4.5 + 500 * (1 - Math.cos(a)) };
    }));
  }
  const fixed = p.features[3];
  fixed.extensions.platformLocked = true;
  const before = coords(p, fixed);
  const options = { ...PLATFORM_DEFAULTS.island, shape: 'belly', minWidth: 4, maxWidth: 12, bodyLength: 60, radius: 600, length: 190 };
  const rails = platformRails(p);
  const preview = previewPlatformPlan(p, platformPick(rails, { x: 240, y: 15.75 }), options);
  assert.ok(preview?.points, preview?.blocked);
  assert.ok(Math.min(...preview.width) >= options.minWidth);
  assert.ok(Math.abs(Math.max(...preview.width) - options.maxWidth) < 1e-5);
  const platform = applyPlatformPlan(p, preview);
  assert.deepEqual(coords(p, fixed), before);
  const result = platformRails(p);
  const outline = platform.nodes.map(id => p.nodes[id]), half = outline.length / 2;
  for (let i = 0; i < half; i++) {
    const firstFace = pathHit(result.find(rail => rail.id === preview.request.tracks[0]).path, outline[i]),
      secondFace = pathHit(result.find(rail => rail.id === preview.request.tracks[1]).path, outline.at(-1 - i));
    assert.ok(firstFace.d <= options.clearance + 1 && secondFace.d <= options.clearance + 1,
      `the R600 fit must stay beside the R500 locked host: ${firstFace.d}/${secondFace.d}`);
  }
  for (let x = 30; x < 450; x += 5) {
    const ys = result.map((rail) => transverseHit(rail.path, { x, y: 0, angle: 0 }, 200)?.y);
    for (let i = 1; i < ys.length; i++) assert.ok(ys[i] - ys[i - 1] > 3.5, `x=${x} tracks ${i - 1}/${i}`);
  }
  for (const change of preview.changes)
    assert.ok(validateAlignment(change.alignment, change.alignment.options));
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  for (const change of preview.changes) {
    const { path } = result.find((rail) => rail.id === change.id);
    for (let station = 10; station <= path.length - 10; station += 5) {
      const a = pathPose(path, station - 10), b = pathPose(path, station), c = pathPose(path, station + 10);
      const cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
      const radius = distance(a, b) * distance(b, c) * distance(a, c) / (2 * Math.abs(cross));
      // The locked host is already R500. Keeping its partner beside it must
      // retain that existing curvature; R600 controls the added lead, not a
      // replacement of every existing curve with R600. Bound the additional
      // curvature rather than rewarding a wide, detached concentric arc.
      const existingCurvature = 1 / 500;
      assert.ok(1 / radius <= existingCurvature + 1 / options.radius + 2e-5,
        `excess added curvature at ${station}: sampled radius ${radius}`);
    }
  }
});

test('the railway creation preference locks new tracks without changing existing tracks or turnout selection', () => {
  const p = fixture(1), [original] = p.features;
  assert.equal(original.extensions.platformLocked, undefined);
  p.extensions.platformTool = { autoLockRailway: true };
  const points = [{ x: 100, y: 10 }, { x: 400, y: 10 }];
  const metro = addFeature(p, 'metro', points);
  const road = addFeature(p, 'primary', points);
  const pasted = pasteObjects(p, copyObjects(p, [original.id]), { x: 0, y: 12 });
  assert.equal(metro.extensions.platformLocked, true);
  assert.equal(metro.extensions.turnoutIgnored, undefined);
  assert.equal(road.extensions.platformLocked, undefined);
  assert.equal(original.extensions.platformLocked, undefined);
  assert.ok(pasted.every((rail) => rail.extensions.platformLocked));
  p.extensions.platformTool.autoLockRailway = false;
  assert.equal(addFeature(p, 'rail', points).extensions.platformLocked, undefined);
  assert.equal(metro.extensions.platformLocked, true);
});

test('a station on a long rail only replaces its local corridor, retaining far nodes exactly', () => {
  const p = fixture(4, 30000, 1201),
    before = p.features.map((f) => coords(p, f)),
    f = draw(p, 1, 15000, { shape: 'belly' });
  assert.equal(f.extensions.railwayPlatform.version, 2);
  for (let i = 0; i < 4; i++) {
    const rail = p.features[i],
      nodes = new Map(coords(p, rail).map((p) => [p.id, p]));
    for (const q of before[i].filter((q) => q.x < 14000 || q.x > 16000)) assert.deepEqual(nodes.get(q.id), q);
    const region = rail.extensions.stationRailSegments;
    if (region) assert.ok(region.to - region.from < 2000);
  }
});

test('deleting a platform retains every physical railway and the other platform exactly', () => {
  const p = fixture(),
    ids = p.features.map((f) => f.id),
    a = draw(p, 0),
    b = draw(p, 2);
  const before = new Map(ids.map(id => [id, coords(p, p.features.find(f => f.id === id))]));
  const beforePlatform = coords(p, b);
  removeFeature(p, a.id);
  assert.equal(syncPlatforms(p), false);
  for (const id of ids)
    assert.deepEqual(coords(p, p.features.find(f => f.id === id)), before.get(id));
  assert.deepEqual(coords(p, b), beforePlatform);
  removeFeature(p, b.id);
  syncPlatforms(p);
  for (const id of ids) assert.deepEqual(coords(p, p.features.find(f => f.id === id)), before.get(id));
  assert.equal(Object.keys(p.extensions.platformLayout.bases).length, 0);
});

test('locked rails remain fixed through another platform deletion and regeneration', () => {
  const p = fixture(),
    a = draw(p, 0),
    b = draw(p, 2),
    rail = p.features[0];
  rail.extensions.platformLocked = true;
  const before = coords(p, rail);
  removeFeature(p, a.id);
  syncPlatforms(p);
  assert.deepEqual(coords(p, rail), before);
  assert.ok(p.features.includes(b));
});

test('an edited zigzag and a straight source produce the same station body under the shared corridor rule', () => {
  const a = fixture(2),
    b = structuredClone(a),
    rail = b.features[0];
  const left = rail.nodes[0],
    right = rail.nodes[1],
    middle = 'manual-mid';
  b.nodes[middle] = { x: 1500, y: -16 };
  rail.nodes = [left, middle, right];
  // Keep the manual deformation local to the station, with unchanged leads.
  for (const [id, x, y] of [
    ['manual-in', 1250, 0],
    ['manual-out', 1750, 0],
  ])
    b.nodes[id] = { x, y };
  rail.nodes = [left, 'manual-in', middle, 'manual-out', right];
  draw(a, 0);
  draw(b, 0);
  for (let x = 1380; x <= 1620; x += 40)
    for (let i = 0; i < 2; i++)
      assert.ok(Math.abs(railY(a, a.features[i].id, x) - railY(b, b.features[i].id, x)) < 0.15, `${x} ${i}`);
});

test('fish-body handles change width plateau parameters and center dragging stays on the railway axis', () => {
  const p = fixture(2),
    f = draw(p, 0, 1500, { shape: 'belly', bodyLength: 80 }),
    data = f.extensions.railwayPlatform;
  const handles = platformBodyHandles(p, f);
  assert.equal(handles.length, 2);
  const edit = platformEdit(p, f, { kind: 'body', index: 0, q: { x: handles[0].x - 25, y: 500 } });
  assert.ok(edit.request.options.bodyLength > 100);
  commitPlatformEdit(p, f, edit);
  const initial = { ...data.constraint },
    origin = 1500;
  const moved = platformEdit(p, f, { kind: 'move', q: { x: 1600, y: 800 }, originStation: origin });
  assert.ok(Math.abs(moved.point.y) < 20, 'vertical mouse displacement cannot move the station off the rails');
  commitPlatformEdit(p, f, moved);
  assert.ok(data.constraint.start > initial.start + 0.02);
  assert.ok(Math.abs(data.constraint.end - data.constraint.start - (initial.end - initial.start)) < 1e-7);
});

test('separated stations on the same long pair preserve both local deformations', () => {
  const p = fixture(2, 12000, 121),
    a = draw(p, 0, 2000),
    b = draw(p, 0, 9000, { width: 8 });
  for (const [f, x, w] of [
    [a, 2000, 10],
    [b, 9000, 8],
  ]) {
    assert.ok(p.features.includes(f));
    const gap = railY(p, p.features[1].id, x) - railY(p, p.features[0].id, x);
    assert.ok(Math.abs(gap - (w + 3.4)) < 0.25, `${x}: ${gap}`);
  }
  for (const x of [100, 5500, 11900]) assert.ok(Math.abs(railY(p, p.features[0].id, x)) < 0.01);
});

test('station removal after save/reload preserves a rigid manual rail move exactly', () => {
  let p = fixture(2),
    f = draw(p);
  p = validateProject(structuredClone(p));
  f = p.features.find((q) => q.id === f.id);
  for (const rail of p.features.filter((f) => f.category === 'rail'))
    for (const id of rail.nodes) {
      p.nodes[id].x += 25;
      p.nodes[id].y += 40;
    }
  const before = p.features.filter(f => f.category === 'rail').map(f => coords(p, f));
  syncPlatforms(p, { settle: true });
  removeFeature(p, f.id);
  syncPlatforms(p);
  assert.deepEqual(p.features.filter(f => f.category === 'rail').map(f => coords(p, f)), before);
});

test('indexed nearest and transverse queries agree with exhaustive queries on dense, reversed and looping paths', () => {
  let seed = 17;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  const shapes = [
    Array.from({ length: 1500 }, (_, i) => ({ x: i * 3, y: 80 * Math.sin(i / 50) })),
    Array.from({ length: 900 }, (_, i) => ({
      x: 300 * Math.cos((i / 899) * Math.PI * 4),
      y: 200 * Math.sin((i / 899) * Math.PI * 4),
    })),
  ];
  for (const points of shapes)
    for (const ps of [points, [...points].reverse()]) {
      const path = measuredPath(ps);
      for (let j = 0; j < 120; j++) {
        const q = { x: random() * 4600 - 300, y: random() * 700 - 350 },
          actual = pathHit(path, q);
        let nearest = null;
        for (const s of path.segments) {
          const t = Math.max(
            0,
            Math.min(1, ((q.x - s.a.x) * (s.b.x - s.a.x) + (q.y - s.a.y) * (s.b.y - s.a.y)) / s.length ** 2),
          );
          const x = s.a.x + (s.b.x - s.a.x) * t,
            y = s.a.y + (s.b.y - s.a.y) * t,
            d = Math.hypot(q.x - x, q.y - y);
          if (!nearest || d < nearest.d) nearest = { x, y, d, station: s.station + t * s.length };
        }
        assert.ok(Math.abs(actual.d - nearest.d) < 1e-8);
        assert.ok(Math.abs(actual.station - nearest.station) < 1e-7);
        const pose = { ...q, angle: random() * Math.PI * 2 },
          n = { x: -Math.sin(pose.angle), y: Math.cos(pose.angle) },
          t = { x: Math.cos(pose.angle), y: Math.sin(pose.angle) },
          limit = 140;
        const candidates = new Set(pathLineSegments(path, pose, n, limit));
        for (const s of path.segments) {
          const den = (s.b.x - s.a.x) * t.x + (s.b.y - s.a.y) * t.y;
          if (Math.abs(den) < s.length * 0.45) continue;
          const u = ((q.x - s.a.x) * t.x + (q.y - s.a.y) * t.y) / den;
          if (u < 0 || u > 1) continue;
          const lateral = (s.a.x + (s.b.x - s.a.x) * u - q.x) * n.x + (s.a.y + (s.b.y - s.a.y) * u - q.y) * n.y;
          if (Math.abs(lateral) <= limit)
            assert.ok(candidates.has(s), 'no valid transverse intersection can be culled');
        }
      }
    }
});

test('layer locks are physical station constraints and cannot be bypassed by the layout solver', () => {
  const p = fixture(2),
    before = p.features.map((f) => coords(p, f));
  p.extensions.layers = { locked: ['rail'] };
  draw(p);
  for (let i = 0; i < 2; i++) assert.deepEqual(coords(p, p.features[i]), before[i]);
});

test('a manually inserted and moved railway node remains a base edit after removing its station', () => {
  const p = fixture(2),
    f = draw(p),
    rail = p.features[0],
    path = platformRails(p)[0].path,
    hit = pathHit(path, { x: 1500, y: 0 }),
    id = 'inserted-by-user';
  p.nodes[id] = { x: hit.x, y: hit.y + 15 };
  rail.nodes.splice(hit.index + 1, 0, id);
  syncPlatforms(p, { settle: true });
  removeFeature(p, f.id);
  syncPlatforms(p);
  assert.ok(rail.nodes.includes(id));
  assert.ok(Math.abs(p.nodes[id].y - (hit.y + 15)) < 0.02);
  assert.ok(Math.abs(p.nodes[id].x - hit.x) < 0.02);
});

test('moving a complete platform stops at the shorter host without shortening the platform', () => {
  const p = fixture(2),
    second = p.features[1];
  p.nodes[second.nodes.at(-1)].x = 1800;
  const f = draw(p),
    before = f.extensions.railwayPlatform.constraint,
    end = platformEdit(p, f, { kind: 'move', q: { x: 2900, y: 600 }, originStation: 1500 });
  assert.ok(Math.max(...end.surface.center.map((q) => q.x)) <= 1800.1, JSON.stringify(end.surface.center.at(-1)));
  assert.ok(
    Math.abs(end.request.end - end.request.start - (before.end - before.start)) < 1e-5,
    JSON.stringify([before, end.request]),
  );
  commitPlatformEdit(p, f, end);
  const handles = platformBodyHandles(p, f);
  assert.ok(handles.every((q) => q.x <= 1800.1));
});

test('an unrelated straight railway cannot flatten a curved platform corridor', () => {
  const p = createProject();
  for (const offset of [0, 4.8])
    addFeature(
      p,
      'rail',
      Array.from({ length: 101 }, (_, i) => {
        const a = (i / 100 - 0.5) * 1.2;
        return { x: 1500 + 1000 * Math.sin(a), y: 300 + 1000 * (1 - Math.cos(a)) + offset };
      }),
    );
  const remote = addFeature(p, 'rail', [
      { x: 0, y: 700 },
      { x: 3000, y: 700 },
    ]),
    before = coords(p, remote),
    rs = platformRails(p),
    pick = platformPick(rs, { x: 1500, y: 302.4 });
  const f = applyPlatformPlan(p, previewPlatformPlan(p, pick, { ...PLATFORM_DEFAULTS.island, length: 300 })),
    center = f.extensions.railwayPlatform.center;
  assert.ok(
    (center[0].y + center.at(-1).y) / 2 - center[Math.floor(center.length / 2)].y > 8,
    'station must retain the hosts circular bend',
  );
  assert.deepEqual(coords(p, remote), before);
});

test('fixed outer rails bound widening without reducing the requested width or crossing a rail', () => {
  const p = fixture(4),
    outer = [p.features[0], p.features[3]],
    before = outer.map((f) => coords(p, f));
  for (const f of outer) f.extensions.platformLocked = true;
  const rails = platformRails(p), pick = platformPick(rails, { x: 1500, y: 7.2 });
  const options = { ...PLATFORM_DEFAULTS.island, length: 300, width: 20 };
  assert.equal(previewPlatformPlan(p, pick, options), null, '14.4 m between fixed tracks cannot fit a 20 m island');
  assert.equal(p.features.length, 4);
  const f = draw(p, 1, 1500, { width: 2 });
  assert.equal(f.extensions.railwayPlatform.mode, 'island');
  for (let i = 0; i < 2; i++) assert.deepEqual(coords(p, outer[i]), before[i]);
  const ys = p.features.filter((f) => f.category === 'rail').map((f) => railY(p, f.id, 1500));
  for (let i = 1; i < ys.length; i++) assert.ok(ys[i] - ys[i - 1] > 4.25, JSON.stringify(ys));
});

test('a locked platform keeps both its position and the attachment of its host tracks', () => {
  const p = fixture(6),
    a = draw(p, 0),
    before = a.nodes.map((id) => ({ ...p.nodes[id] }));
  a.extensions.platformLocked = true;
  draw(p, 2);
  assert.deepEqual(
    a.nodes.map((id) => p.nodes[id]),
    before,
  );
  const data = a.extensions.railwayPlatform,
    center = data.center[Math.floor(data.center.length / 2)],
    ys = data.tracks.map((id) => railY(p, id, center.x));
  assert.ok(Math.abs((ys[0] + ys[1]) / 2 - center.y) < 0.2, JSON.stringify({ ys, center }));
});

test('indirect shared-node branches move during construction and stay put on platform deletion', () => {
  const p = fixture(2),
    main = p.features[0],
    junction = 'junction';
  p.nodes[junction] = { x: 1400, y: 0 };
  main.nodes.splice(1, 0, junction);
  const branch = addFeature(p, 'rail_branch', [
      { id: junction, x: 1400, y: 0 },
      { x: 1490, y: -30 },
      { x: 1690, y: -70 },
    ]),
    second = addFeature(p, 'rail_branch', [
      { id: branch.nodes[1], ...p.nodes[branch.nodes[1]] },
      { x: 1500, y: -100 },
      { x: 1700, y: -150 },
    ]);
  p.features = [second, branch, ...p.features.filter((f) => f !== branch && f !== second)];
  const originals = new Map(p.features.map((f) => [f.id, coords(p, f)]));
  const rails = platformRails(p),
    pick = platformPick(
      rails.filter((r) => r.id === main.id || r.id === p.features.at(-1).id),
      { x: 1500, y: 2.4 },
    );
  const f = applyPlatformPlan(p, previewPlatformPlan(p, pick, { ...PLATFORM_DEFAULTS.island, length: 300 }));
  assert.ok(Math.abs(p.nodes[second.nodes[0]].y - originals.get(second.id)[0].y) > 0.1);
  assert.ok(p.extensions.platformLayout.bases[second.id]);
  const constructed = new Map(p.features.filter(f => f.geometry === 'line').map(f => [f.id, coords(p, f)]));
  removeFeature(p, f.id);
  syncPlatforms(p);
  for (const feature of p.features) assert.deepEqual(coords(p, feature), constructed.get(feature.id), feature.id);
});

const platformShape = (project, feature) => ({
  outline: coords(project, feature), center: structuredClone(feature.extensions.railwayPlatform.center),
});

test('connecting a station railway in either selection order preserves its platform and transfers the baseline', () => {
  for (const extensionFirst of [false, true]) {
    const p = fixture(2), host = p.features[0];
    const f = draw(p, 0, 1500, { shape: 'belly', bodyLength: 74, bodyShift: 12 });
    const before = platformShape(p, f), other = addFeature(p, 'rail', [{ x: 3000, y: 0 }, { x: 4000, y: 0 }]);
    const [joined] = connectSelectedPaths(p, extensionFirst ? [other, host] : [host, other]);
    syncPlatforms(p, { settle: true });
    assert.equal(f.extensions.railwayPlatform.tracks[0], joined.id);
    if (extensionFirst) before.center.reverse();
    assert.deepEqual(platformShape(p, f), before);
    assert.ok(platformEdit(p, f, { kind: 'end', index: extensionFirst ? 0 : 1, q: { x: 1710, y: 2.4 } }));
    const saved = validateProject(structuredClone(p));
    syncPlatforms(saved, { settle: true });
    assert.deepEqual(platformShape(saved, saved.features.find((feature) => feature.id === f.id)), before);
    const joinedBeforeDeletion = coords(p, joined);
    removeFeature(p, f.id);
    syncPlatforms(p, { settle: true });
    assert.deepEqual(coords(p, joined), joinedBeforeDeletion, 'deleting the platform cannot restore or reshape its joined rail');
    assert.equal(Math.max(...coords(p, joined).map(({ x }) => x)), 4000);
  }
});

test('disconnecting inside a platform keeps both sections bound through reload, editing and rejoining', () => {
  let p = fixture(2, 3000, 81), [host] = p.features;
  let f = draw(p, 0, 1500, { shape: 'belly', bodyLength: 90 });
  const before = platformShape(p, f);
  const cut = host.nodes.reduce((best, id) => Math.abs(p.nodes[id].x - 1510) < Math.abs(p.nodes[best].x - 1510) ? id : best);
  let [, tail] = disconnectLineAt(p, host, cut);
  syncPlatforms(p, { settle: true });
  assert.notEqual(tail.nodes[0], cut);
  assert.deepEqual(platformShape(p, f), before);
  p = validateProject(structuredClone(p));
  [host, tail, f] = [host, tail, f].map(({ id }) => p.features.find((feature) => feature.id === id));
  syncPlatforms(p, { settle: true });
  assert.deepEqual(platformShape(p, f), before);
  const edit = platformEdit(p, f, { kind: 'end', index: 1, q: { x: 1700, y: 2.4 } });
  assert.ok(edit);
  assert.equal(commitPlatformEdit(p, f, edit), true);
  assert.ok(f.extensions.railwayPlatform.center.at(-1).x > 1680);
  assert.notEqual(host.nodes.at(-1), tail.nodes[0]);
  assert.deepEqual(p.nodes[host.nodes.at(-1)], p.nodes[tail.nodes[0]]);
  const adjusted = platformShape(p, f);
  connectPaths(p, host, tail, host.nodes.at(-1), tail.nodes[0]);
  syncPlatforms(p, { settle: true });
  assert.deepEqual(platformShape(p, f), adjusted);
  assert.equal(platformHostRails(p).find((rail) => rail.id === host.id).points.at(-1).x, 3000);
});

test('the platform stays bound through far node additions, removals, smoothing, simplification and layer changes', () => {
  const p = fixture(2, 3000, 81), [host] = p.features;
  const f = draw(p, 0, 1500, { shape: 'belly', bodyLength: 82, bodyShift: 13 });
  const before = platformShape(p, f), initial = f.extensions.railwayPlatform.tracks.slice();
  const unchanged = () => {
    syncPlatforms(p, { settle: true });
    assert.deepEqual(f.extensions.railwayPlatform.tracks, initial);
    assert.deepEqual(platformShape(p, f), before);
  };
  const added = insertAt(p, host, { x: 51, y: 0 }, { forceNew: true });
  p.nodes[added].y += 4;
  unchanged();
  let selection = { [host.id]: host.nodes.slice(1, 10) };
  const smooth = smoothPreview(p, [host.id], 8, selection);
  assert.ok(smooth.bends > 0);
  applySmoothing(p, smooth);
  unchanged();
  selection = { [host.id]: host.nodes.filter((id) => p.nodes[id].x < 330) };
  const simple = simplifyPreview(p, [host.id], 5, selection);
  assert.ok(simple.after < simple.before);
  applySimplification(p, simple);
  unchanged();
  const removed = host.nodes[3];
  deleteNodes(p, host, [removed]);
  unchanged();
  transferObjects(p, [host], 'rail_branch', { preserveAttributes: true });
  unchanged();
  transferObjects(p, [host], 'svg_path', { preserveAttributes: true });
  unchanged();
  transferObjects(p, [host], 'rail', { preserveAttributes: true });
  unchanged();
  reverseDirection(host);
  reversePlatformTrack(p, host);
  syncPlatforms(p, { settle: true });
  assert.deepEqual(coords(p, f), before.outline);
  assert.deepEqual(f.extensions.railwayPlatform.center, before.center.slice().reverse());
  assert.ok(platformEdit(p, f, { kind: 'body', index: 0, q: { x: 1560, y: 2.4 } }));
});


test('deleting a sampled node inside the station influence commits without replacing it with another sample', () => {
  const p = fixture(2), [host] = p.features;
  const f = draw(p, 0, 1500, { shape: 'belly', bodyLength: 70 });
  const removed = host.nodes.find((id) => p.nodes[id].x > 1370 && p.nodes[id].x < 1390);
  assert.ok(removed);
  const before = host.nodes.length;
  deleteNodes(p, host, [removed]);
  syncPlatforms(p, { settle: true });
  syncPlatforms(p);
  assert.equal(host.nodes.length, before - 1);
  assert.equal(p.nodes[removed], undefined);
  assert.equal(f.extensions.railwayPlatform.tracks[0], host.id);
  assert.ok(platformEdit(p, f, { kind: 'end', index: 1, q: { x: 1690, y: 2.4 } }));
});


test('connecting a branch at an interior node preserves the two original station approaches', () => {
  const p = fixture(2, 3000, 81), [host] = p.features;
  const f = draw(p, 0, 1500, { shape: 'belly', bodyLength: 80 });
  const before = platformShape(p, f);
  const cut = host.nodes.reduce((best, id) => Math.abs(p.nodes[id].x - 1550) < Math.abs(p.nodes[best].x - 1550) ? id : best);
  const branch = addFeature(p, 'rail', [p.nodes[cut], { x: 1940, y: -110 }]);
  connectPaths(p, host, branch, cut, branch.nodes[0]);
  syncPlatforms(p, { settle: true });
  assert.deepEqual(platformShape(p, f), before);
  const edit = platformEdit(p, f, { kind: 'end', index: 1, q: { x: 1700, y: 2.4 } });
  assert.ok(edit);
  commitPlatformEdit(p, f, edit);
  assert.ok(f.extensions.railwayPlatform.center.at(-1).x > 1680);
  assert.equal(p.nodes[host.nodes.at(-1)].y, -110, 'the joined branch outside the host interval is preserved');
});


test('joining the two host paths outside an island keeps their separate platform-facing sections', () => {
  const p = fixture(2, 3000, 81), [a,b] = p.features;
  const f = draw(p, 0, 1500, { shape: 'belly', bodyLength: 80 });
  const before = platformShape(p, f), tracks = f.extensions.railwayPlatform.tracks.slice();
  connectPaths(p, a, b, a.nodes.at(-1), b.nodes.at(-1));
  syncPlatforms(p, { settle: true });
  assert.deepEqual(platformShape(p, f), before);
  assert.deepEqual(f.extensions.railwayPlatform.tracks, tracks);
  assert.deepEqual(new Set(platformHostRails(p).map((rail) => rail.id)), new Set(tracks));
  const edit = platformEdit(p, f, { kind: 'end', index: 1, q: { x: 1710, y: 2.4 } });
  assert.ok(edit);
  commitPlatformEdit(p, f, edit);
  assert.ok(f.extensions.railwayPlatform.center.at(-1).x > 1690);
  assert.equal(p.features.filter((feature) => feature.geometry === 'line').length, 1);
  const adjusted = platformShape(p, f);
  const cut = a.nodes.find((id) => p.nodes[id].x > 1520 && p.nodes[id].x < 1560);
  assert.ok(cut);
  disconnectLineAt(p, a, cut);
  syncPlatforms(p, { settle: true });
  assert.deepEqual(platformShape(p, f), adjusted);
  assert.ok(platformEdit(p, f, { kind: 'end', index: 1, q: { x: 1750, y: 2.4 } }));
});

const falseSpacingMainTracks = [
  [[13102.853542764917, 9771.88054405965], [13641.701750812132, 10038.251730052321]],
  [[13100.911538753853, 9775.939930764685], [13639.759746801068, 10042.311116757357]],
  [[13098.96953474279, 9779.99931746972], [13637.817742790005, 10046.37050346239]],
  [[13097.027530731728, 9784.058704174755], [13635.875738778943, 10050.429890167426]],
];
const falseSpacingDistantTracks = [
  [[13291.624679289684, 9707.95053002313], [13566.219900733307, 9867.84268906733]],
  [[13289.360307572644, 9711.839311416712], [13687.332516779732, 9954.102690369853]],
  [[13280.30282070449, 9727.394436991044], [13910.675854743095, 10411.52692502688]],
  [[13278.038448987452, 9731.283218384626], [13561.989918950498, 9896.623362897983]],
];

function falseSpacingFixture() {
  const project = createProject();
  for (const points of falseSpacingMainTracks) addFeature(project, 'rail', points.map(([x, y]) => ({ x, y })));
  project.features[1].extensions.platformLocked = true;
  project.features[2].extensions.platformLocked = true;
  for (const points of falseSpacingDistantTracks) addFeature(project, 'rail_branch', points.map(([x, y]) => ({ x, y })));
  return project;
}

function falseSpacingRequestAt(project, fraction, pair = 0, optionOverrides = {}) {
  const rails = platformRails(project), first = rails[0], a = first.path.segments[0].a, b = first.path.segments.at(-1).b;
  const tangent = { x: (b.x - a.x) / first.path.length, y: (b.y - a.y) / first.path.length };
  const normal = { x: -tangent.y, y: tangent.x };
  const cursor = {
    x: a.x + (b.x - a.x) * fraction + normal.x * (pair + 0.5) * 4.5,
    y: a.y + (b.y - a.y) * fraction + normal.y * (pair + 0.5) * 4.5,
  };
  const pick = platformPick(rails, cursor, 'island', 65);
  const options = {
    ...PLATFORM_DEFAULTS.island,
    length: 256.2562356132635,
    shape: 'belly',
    minWidth: 4,
    maxWidth: 12,
    bodyLength: 60.37248934805348,
    bodyShift: -3.001281313898403,
    profileGap: 4.49999999999976,
    ...optionOverrides,
  };
  assert.ok(pick?.second, 'fixture should select the two adjacent tracks');
  const start = Math.max(0, pick.hit.station - options.length / 2);
  const end = Math.min(pick.first.path.length, pick.hit.station + options.length / 2);
  const request = {
    id: 'preview', tracks: [pick.first.id, pick.second.id], side: pick.side,
    start: start / pick.first.path.length, end: end / pick.first.path.length, options,
  };
  return { rails, pick, options, request };
}

test('a feasible full-width layout uses the original parameters before trying fallbacks', () => {
  const project = fixture(3), rails = platformRails(project);
  const pick = platformPick(rails, { x: 1500, y: 2.4 });
  const options = { ...PLATFORM_DEFAULTS.island, shape: 'belly', length: 350, bodyLength: 60, bodyShift: 10, radius: 600 };
  const placement = platformPlacement(pick, options);
  const request = { id: 'preview', tracks: [pick.first.id, pick.second.id], side: pick.side,
    start: placement.interval.start / pick.first.path.length, end: placement.interval.end / pick.first.path.length,
    options: placement.options };
  const original = stationLayout(rails, [request]);
  assert.equal(original.blocked, undefined);

  const preview = previewPlatformPlan(project, pick, options, null, rails);
  assert.ok(preview?.points);
  assert.ok(!preview.relaxed);
  assert.equal(preview.options.bodyLength, options.bodyLength);
  assert.equal(preview.options.bodyShift, options.bodyShift);
  assert.ok(Math.abs(Math.max(...preview.width) - options.maxWidth) < 1e-5);
  assert.deepEqual(preview.changes, original.changes);
  assert.deepEqual(preview.request.tracks, request.tracks);
});

test('a distant parallel railway group cannot create a false platform-spacing rejection', () => {
  const project = falseSpacingFixture(), { rails, pick, options, request } = falseSpacingRequestAt(project, 0.5);
  const broad = stationLayout(rails, [request]);
  assert.equal(broad.blocked, '当前引线空间无法保持相邻股道间距');

  const preview = previewPlatformPlan(project, pick, options, null, rails);
  assert.ok(preview?.points, preview?.blocked);
  assert.ok(Math.min(...preview.width) >= options.minWidth - 1e-5);
  assert.deepEqual(preview.changes.map((change) => change.id), [project.features[0].id]);
  const distantIds = new Set(project.features.slice(falseSpacingMainTracks.length).map((feature) => feature.id));
  assert.ok(preview.changes.every((change) => !distantIds.has(change.id)));
});

test('a preview accepted by the local retry also commits without the broad false rejection', () => {
  const project = falseSpacingFixture(), { rails, pick, options } = falseSpacingRequestAt(project, 0.5);
  const preview = previewPlatformPlan(project, pick, options, null, rails);
  assert.ok(preview?.points, preview?.blocked);

  const platform = applyPlatformPlan(project, preview);
  assert.equal(platform.geometry, 'polygon');
  assert.equal(platform.extensions.railwayPlatform.tracks.length, 2);
  assert.ok(platform.nodes.length >= 4);
});

for (const radius of [250, 300]) test(`unlocked curved island survives a strict lead rejection (R${radius})`, () => {
  const project = createProject();
  for (const trackRadius of [radius, radius - 10])
    addFeature(project, 'rail', Array.from({ length: 40 }, (_, i) => {
      const angle = (i / 39 - 0.5) * 1000 / radius;
      return { x: trackRadius * Math.sin(angle), y: radius - trackRadius * Math.cos(angle) };
    }));
  const [first, second] = platformRails(project);
  const pick = { first, second, side: 1, hit: pathPose(first.path, first.path.length / 2) };
  const options = { ...PLATFORM_DEFAULTS.island, shape: 'belly', length: 490,
    minWidth: 4, maxWidth: 20, radius: 600, rate: 12 };
  const placement = platformPlacement(pick, options);
  const request = { tracks: [first.id, second.id], side: 1,
    start: placement.interval.start / first.path.length, end: placement.interval.end / first.path.length,
    options: placement.options };
  assert.match(stationLayout([first, second], [request]).blocked, /引线半径/);
  const preview = previewPlatformPlan(project, pick, options);
  assert.ok(preview?.points, preview?.blocked);
  assert.ok(Math.min(...preview.width) >= options.minWidth - 1e-5);
  assert.ok(Math.abs(Math.max(...preview.width) - options.maxWidth) < 1e-5);
  const saved = applyPlatformPlan(project, preview);
  assert.equal(saved.geometry, 'polygon');
  assert.equal(saved.extensions.railwayPlatform.tracks.length, 2);
  validateProject(project);
});
