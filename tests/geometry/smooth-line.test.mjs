import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { createProject, addFeature, validateProject } from '../../src/editor/model/model.js';
import { nearestOnPoints } from '../../src/editor/geometry/line-math.js';
import { ringCrossings } from '../../src/editor/geometry/topology.js';
import { smoothPreview, applySmoothing } from '../../src/editor/geometry/smooth-line.js';
import { simplifyPreview, applySimplification } from '../../src/editor/geometry/simplify.js';

globalThis.crypto ??= webcrypto;

test('partial polygon edits wrap across the ring seam and preserve unselected rings and vertices', () => {
  for (const operation of ['simplify', 'smooth']) {
    const p = createProject(),
      f = addFeature(p, 'park', points([0, 40], [0, 20], [0, 0], [20, 0], [40, 0], [100, 0], [100, 100], [0, 100]));
    const hole = addFeature(p, 'building', points([40, 40], [50, 40], [60, 40], [60, 60], [40, 60]));
    f.holes = [hole.nodes];
    p.features.pop();
    const ring = f.nodes.slice(),
      untouched = ring.slice(4, 6),
      saved = structuredClone(p.nodes),
      holeIds = hole.nodes.slice();
    const selection = {
      [f.id]: [ring[6], ring[7], ring[0], ring[1], ring[2], ring[3]],
    };
    if (operation === 'simplify') applySimplification(p, simplifyPreview(p, [f.id], 0.5, selection));
    else {
      const result = smoothPreview(p, [f.id], 4, selection);
      assert.ok(result.bends > 0);
      const applied = applySmoothing(p, result);
      assert.ok(applied.selected[f.id].length > 0);
    }
    for (const id of untouched) {
      assert.ok(f.nodes.includes(id));
      assert.deepEqual(p.nodes[id], saved[id]);
    }
    assert.deepEqual([...new Set(f.holes[0])], holeIds);
    for (const id of holeIds) assert.deepEqual(p.nodes[id], saved[id]);
    validateProject(p);
  }
});
const points = (...pairs) => pairs.map(([x, y]) => ({ x, y }));

function sampledDistance(from, to) {
  let maximum = 0;
  for (let i = 1; i < from.length; i++) {
    const a = from[i - 1],
      b = from[i];
    for (let j = 0; j <= 20; j++) {
      const t = j / 20;
      const sample = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      maximum = Math.max(maximum, nearestOnPoints(to, sample).d);
    }
  }
  return maximum;
}

test('smooth line replaces rough same-turn corners with one tangent bend', () => {
  const project = createProject();
  const original = points([0, 0], [100, 0], [140, 10], [190, 80], [280, 210]);
  const feature = addFeature(project, 'primary', original);
  const preview = smoothPreview(project, [feature.id], 10);
  assert.equal(preview.bends, 1);
  const result = preview.features[0].points;
  assert.equal(result[0].id, feature.nodes[0]);
  assert.equal(result.at(-1).id, feature.nodes.at(-1));
  assert.ok(result.length > original.length);
  assert.ok(sampledDistance(original, result) <= 10.01);
  assert.ok(sampledDistance(result, original) <= 10.01);
  assert.equal(ringCrossings([result], false).length, 0);
  applySmoothing(project, preview);
  assert.equal(project.features[0].nodes.length, result.length);
  validateProject(project);
});

test('smaller maximum deviation preserves more of the original shape', () => {
  const project = createProject();
  const feature = addFeature(project, 'primary', points([0, 0], [100, 0], [140, 10], [190, 80], [280, 210]));
  const tight = smoothPreview(project, [feature.id], 2);
  const loose = smoothPreview(project, [feature.id], 10);
  assert.ok(tight.bends >= loose.bends);
  assert.ok(
    sampledDistance(
      tight.features[0].points,
      feature.nodes.map((id) => project.nodes[id]),
    ) <= 2.01,
  );
});

test('smooth line keeps shared junctions and span anchors unchanged', () => {
  const project = createProject();
  const line = addFeature(project, 'primary', points([0, 0], [100, 0], [140, 10], [190, 80], [280, 210]));
  const branch = addFeature(project, 'secondary', points([140, 10], [140, -50]));
  branch.nodes[0] = line.nodes[2];
  line.spans = [{ from: line.nodes[3], to: line.nodes[4], kind: 'bridge', id: 'test-span' }];
  const preview = smoothPreview(project, [line.id], 20);
  assert.ok(preview.features[0].points.some((point) => point.id === line.nodes[2]));
  assert.ok(preview.features[0].points.some((point) => point.id === line.nodes[3]));
  applySmoothing(project, preview);
  assert.ok(line.nodes.includes(branch.nodes[0]));
  assert.ok(line.nodes.includes(line.spans[0].from));
});

test('smoothing is independent of line direction', () => {
  const base = points([0, 0], [100, 0], [140, 10], [190, 80], [280, 210]);
  const project = createProject();
  const forward = addFeature(project, 'primary', base);
  const reverse = addFeature(
    project,
    'primary',
    [...base].reverse().map((p) => ({ x: p.x, y: p.y + 500 })),
  );
  const a = smoothPreview(project, [forward.id], 10).features[0].points;
  const b = smoothPreview(project, [reverse.id], 10).features[0].points;
  assert.equal(a.length, b.length);
  for (let i = 0; i < a.length; i++) {
    assert.ok(Math.hypot(a[i].x - b.at(-i - 1).x, a[i].y + 500 - b.at(-i - 1).y) < 1e-5);
  }
});

test('increasing deviation never reduces output nodes, including changes from several bends to one', () => {
  for (const original of [
    points([0, 0], [100, 0], [140, 10], [190, 80], [280, 210]),
    points([0, 0], [100, 0], [150, 50], [200, 50], [250, 100], [350, 100]),
    points([0, 0], [150, 0], [250, 100], [400, 100], [500, 0], [650, 0]),
    points([0, 0], [300, 0], [301, 1], [500, 200], [700, 210]),
  ]) {
    const project = createProject(),
      feature = addFeature(project, 'primary', original);
    let previous = 0;
    for (const tolerance of [0.1, 0.2, 0.5, 1, 2, 3, 5, 8, 10, 15, 20, 30, 50, 100]) {
      const preview = smoothPreview(project, [feature.id], tolerance);
      assert.ok(preview.after >= previous, `${tolerance} m: ${previous} → ${preview.after}`);
      if (preview.bends) {
        const result = preview.features[0].points;
        assert.ok(sampledDistance(original, result) <= tolerance + 1e-6);
        assert.ok(sampledDistance(result, original) <= tolerance + 1e-6);
        assert.equal(result[0].id, feature.nodes[0]);
        assert.equal(result.at(-1).id, feature.nodes.at(-1));
      }
      previous = preview.after;
    }
    const first = smoothPreview(project, [feature.id], 5);
    smoothPreview(project, [feature.id], 100);
    assert.deepEqual(smoothPreview(project, [feature.id], 5), first, 'slider order does not change the result');
  }
});

test('coincident tangent joins are deduplicated without decreasing the sample allocation', () => {
  const project = createProject();
  const feature = addFeature(
    project,
    'primary',
    points([0, 0], [100, 0], [100, 100], [200, 100], [200, 200], [300, 200]),
  );
  let previous = 0;
  for (const tolerance of [1, 2, 5, 10, 20, 40, 80, 160]) {
    const preview = smoothPreview(project, [feature.id], tolerance);
    assert.ok(preview.after >= previous);
    for (const item of preview.features)
      for (let i = 1; i < item.points.length; i++)
        assert.ok(Math.hypot(item.points[i].x - item.points[i - 1].x, item.points[i].y - item.points[i - 1].y) >= 1e-7);
    previous = preview.after;
  }
});

test('smoothing keeps both endpoint segment directions and supports closed rings', () => {
  const project = createProject();
  const line = addFeature(project, 'primary', points([0, 0], [100, 0], [140, 10], [190, 80], [280, 210]));
  const preview = smoothPreview(project, [line.id], 10).features[0].points;
  const original = line.nodes.map((id) => project.nodes[id]);
  const direction = (a, b) => ({ x: b.x - a.x, y: b.y - a.y });
  const cross = (a, b) => a.x * b.y - a.y * b.x;
  assert.ok(Math.abs(cross(direction(original[0], original[1]), direction(preview[0], preview[1]))) < 1e-7);
  assert.ok(
    Math.abs(cross(direction(original.at(-2), original.at(-1)), direction(preview.at(-2), preview.at(-1)))) < 1e-7,
  );

  const ring = addFeature(project, 'primary', points([0, 0], [100, 0], [100, 100], [0, 100], [0, 0]));
  const closed = smoothPreview(project, [ring.id], 10);
  assert.ok(closed.bends > 0);
  const pointsAfter = closed.features[0].points;
  assert.ok(Math.hypot(pointsAfter[0].x - pointsAfter.at(-1).x, pointsAfter[0].y - pointsAfter.at(-1).y) < 1e-7);
  assert.equal(ringCrossings([pointsAfter.slice(0, -1)], true).length, 0);
});

test('smoothing also applies to polygon outer and hole boundaries', () => {
  const project = createProject();
  const polygon = addFeature(project, 'park', [
    { x: 0, y: 0 },
    { x: 120, y: 0 },
    { x: 120, y: 120 },
    { x: 0, y: 120 },
    { x: 0, y: 0 },
  ]);
  const hole = addFeature(project, 'park', [
    { x: 35, y: 35 },
    { x: 85, y: 35 },
    { x: 85, y: 85 },
    { x: 35, y: 85 },
    { x: 35, y: 35 },
  ]);
  polygon.holes = [hole.nodes];
  project.features = project.features.filter((feature) => feature !== hole);
  const before = polygon.nodes.length;
  const preview = smoothPreview(project, [polygon.id], 10);
  assert.ok(preview.features[0].rings.length === 2);
  assert.ok(preview.features[0].rings.every((ring) => ring.length > 4));
  applySmoothing(project, preview);
  assert.ok(polygon.nodes.length > before);
  assert.equal(polygon.holes.length, 1);
  assert.equal(polygon.holes[0][0], polygon.holes[0].at(-1));
});

test('whole polygon smoothing rounds every unprotected corner, including both sides of the ring seam', () => {
  const project = createProject();
  const feature = addFeature(project, 'park', points([0, 0], [200, 0], [200, 140], [0, 140]));
  const hole = addFeature(project, 'park', points([50, 45], [150, 45], [150, 95], [50, 95]));
  feature.holes = [hole.nodes];
  project.features.pop();
  const original = [...feature.nodes, ...hole.nodes].map(id => project.nodes[id]);
  const preview = smoothPreview(project, [feature.id], 8);
  assert.equal(preview.bends, 8);
  for (const ring of preview.features[0].rings) {
    assert.deepEqual(ring[0], ring.at(-1));
    assert.ok(ring.every(p => !original.some(q => Math.hypot(p.x - q.x, p.y - q.y) < 1e-7)));
  }
  const allSelected = smoothPreview(project, [feature.id], 8, { [feature.id]: [...feature.nodes, ...hole.nodes] });
  const applied = applySmoothing(project, allSelected);
  assert.equal(applied.selected[feature.id].length, feature.nodes.length + feature.holes[0].length - 2);
});

test('partial line node selection smooths and simplifies only the selected run', () => {
  const project = createProject();
  const feature = addFeature(project, 'street', points([0, 0], [30, 0], [60, 35], [90, -35], [120, 0], [150, 0]));
  const selected = feature.nodes.slice(2, 4),
    smooth = smoothPreview(project, [feature.id], 10, {
      [feature.id]: selected,
    });
  assert.ok(smooth.features.length);
  const smoothIds = new Set(smooth.features[0].points.filter((point) => point.id).map((point) => point.id));
  assert.ok(smoothIds.has(feature.nodes[0]) && smoothIds.has(feature.nodes.at(-1)));
  assert.equal(smooth.features[0].points[1].id, feature.nodes[1], 'the leading unselected node stays fixed');
  assert.equal(smooth.features[0].points.at(-2).id, feature.nodes.at(-2), 'the trailing unselected node stays fixed');
  const simplified = simplifyPreview(project, [feature.id], 50, {
    [feature.id]: selected,
  });
  assert.ok(simplified.after < simplified.before);
  assert.equal(simplified.features[0].nodes[1], feature.nodes[1]);
  assert.equal(simplified.features[0].nodes.at(-2), feature.nodes.at(-2));
});
test('a partial smooth keeps a usable node selection for the following simplify', () => {
  const project = createProject();
  const feature = addFeature(project, 'street', points([0, 0], [30, 0], [60, 35], [90, -35], [120, 0], [150, 0]));
  const sourceSelection = feature.nodes.slice(2, 4);
  const smooth = smoothPreview(project, [feature.id], 10, {
    [feature.id]: sourceSelection,
  });
  const applied = applySmoothing(project, smooth);
  const selectedAfterSmooth = applied.selected[feature.id];
  assert.ok(selectedAfterSmooth?.length, 'the fitted replacement curve must stay selected');
  const simplified = simplifyPreview(project, [feature.id], 50, {
    [feature.id]: selectedAfterSmooth,
  });
  assert.ok(
    simplified.after < simplified.before,
    'the next simplify operation must receive the restored local selection',
  );
  assert.ok(simplified.features[0].selectedNodes?.length, 'the surviving simplify node must remain selected');
});
