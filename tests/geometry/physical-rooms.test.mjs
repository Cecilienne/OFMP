import test from 'node:test';
import assert from 'node:assert/strict';
import { physicalRooms, differenceInCells } from '../../src/editor/fill/physical-rooms.js';
import { area, clip, polygon, regularize, offset } from '../../src/editor/fill/geometry.js';
import { simplifyLandRings } from '../../src/editor/fill/land-simplification.js';
import { parcelIndex, physicalLandFaceAt } from '../../src/editor/fill/parcels.js';
import { localRegions, localRegionAt } from '../../src/editor/fill/local-regions.js';
import { prepareSegments, segmentsOnLine, containsPreparedPolygon } from '../../src/building/src/prepared-ring.mjs';
import { points, contains } from '../../src/editor/fill/geometry.js';
const rect = (x, y, w, h) =>
  polygon([
    [
      { x, y },
      { x: x + w, y },
      { x: x + w, y: y + h },
      { x, y: y + h },
    ],
  ]);
for (const origin of [
  { x: 0, y: 0 },
  { x: 123.456, y: 789.123 },
])
  test('partitioned physical rooms retain exact geometry, holes and connectivity ' + JSON.stringify(origin), () => {
    const masks = [];
    for (let i = 0; i < 50; i++)
      masks.push(rect(origin.x + (i % 10) * 10 - 1, origin.y + Math.floor(i / 10) * 13 - 5, 2, 42));
    masks.push(rect(origin.x + 20, origin.y + 75, 60, 2));
    const expected = clip.difference([rect(origin.x, origin.y, 100, 100)], masks),
      actual = physicalRooms(100, 100, masks, 16, origin);
    assert.ok(area(clip.xor(expected, actual)) < 0.005, 'partitioning changed the free room');
    assert.equal(actual.length, expected.length);
  });
test('an artificial regional frame can never become a selectable block', () => {
  const snapshot = { extent: { width: 1000, height: 1000 }, features: [] },
    index = parcelIndex(snapshot, { excludeBuildings: false, excludeLand: false }, 'land');
  index.faces = [];
  index.coverage = { minX: 100, minY: 100, maxX: 400, maxY: 400 };
  assert.equal(physicalLandFaceAt(index, { x: 200, y: 200 }), null);
  const complete = parcelIndex(snapshot, { excludeBuildings: false, excludeLand: false }, 'land');
  complete.faces = [];
  assert.ok(physicalLandFaceAt(complete, { x: 200, y: 200 }));
});
test('spatial subtraction preserves compound geometry and holes', () => {
  const subject = clip.difference([rect(0, 0, 100, 100), rect(120, 30, 20, 40)], [rect(20, 20, 60, 60)]),
    masks = Array.from({ length: 70 }, (_, i) => rect(i * 2, 10, 1, 85));
  const expected = clip.difference(subject, masks),
    actual = differenceInCells(subject, masks, 16);
  assert.ok(area(clip.xor(expected, actual)) < 0.005);
  assert.equal(actual.length, expected.length);
});
test('keeping already valid disconnected rooms does not clip each room against every other room', () => {
  const shapes = Array.from({ length: 250 }, (_, i) => rect((i % 25) * 20, Math.floor(i / 25) * 20, 10, 10));
  const previous = globalThis.ClipperLib.Clipper.prototype.Execute;
  let sweeps = 0;
  globalThis.ClipperLib.Clipper.prototype.Execute = function (...args) {
    sweeps++;
    return previous.apply(this, args);
  };
  try {
    const result = regularize(shapes, { minWidth: 0, minArea: 40, simplify: 0 });
    assert.equal(result.length, 250);
    assert.equal(area(result), 25000);
    assert.ok(sweeps <= 1, 'unnecessary complete-geometry sweeps: ' + sweeps);
  } finally {
    globalThis.ClipperLib.Clipper.prototype.Execute = previous;
  }
});
test('query search windows cannot be emitted as an arbitrary small parcel', () => {
  const geometry = [rect(0, 0, 10000, 10000)],
    result = localRegionAt(geometry, { x: 300, y: 300 });
  assert.equal(area(result.map(polygon)), 100000000);
  assert.equal(result.length, 1);
});
test('query-local passage analysis retains the same sealed room as complete analysis', () => {
  const geometry = clip.union([rect(0, 0, 60, 60), rect(60, 27, 120, 6), rect(180, 0, 80, 60)]),
    q = { x: 30, y: 30 },
    full = localRegions(geometry).find((r) => contains(r, q)),
    local = localRegionAt(geometry, q)[0];
  assert.ok(full && local);
  assert.ok(area(clip.xor([polygon(full)], [polygon(local)])) < 0.005);
});
test('indexed line and polygon queries agree with brute force around holes', () => {
  const geometry = clip.difference([rect(0, 0, 300, 200)], [rect(20, 30, 40, 60), rect(170, 10, 60, 120)]),
    rings = points(geometry)[0],
    edges = rings.flatMap((r) => r.slice(1).map((b, i) => ({ a: r[i], b }))),
    prepared = prepareSegments(edges);
  for (let i = 0; i < 300; i++) {
    const q = { x: ((i * 47.13) % 330) - 15, y: ((i * 31.77) % 230) - 15 },
      dx = Math.cos(i),
      dy = Math.sin(i);
    assert.equal(containsPreparedPolygon(prepared, q), contains(rings, q));
    const hit = new Set(segmentsOnLine(prepared, q, dx, dy).map((e) => e.index));
    for (const [e, { a, b }] of edges.entries())
      if (((a.x - q.x) * dy - (a.y - q.y) * dx) * ((b.x - q.x) * dy - (b.y - q.y) * dx) <= 0)
        assert.ok(hit.has(e), 'an intersecting edge was pruned');
  }
});
test('a recovered nearby parcel still receives sharp-edge simplification when the click was outside it', () => {
  const geometry = offset([rect(0, 0, 40, 30)], 3),
    rings = points(geometry)[0],
    result = simplifyLandRings(rings, 0.7, geometry, { point: { x: -20, y: 10 } });
  assert.ok(result[0].length <= 10, 'the outside click disabled all simplification');
  assert.ok(area(clip.difference([polygon(result)], geometry)) < 0.005);
});
