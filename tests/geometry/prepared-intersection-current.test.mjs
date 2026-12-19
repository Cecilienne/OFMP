import test from "node:test";
import assert from "node:assert/strict";
import {
  clip,
  area,
  polygon,
  points,
  polygonArea,
} from "../../src/editor/fill/geometry.js";
import { prepareCanonicalIntersection } from "../../src/editor/fill/prepared-intersection.js";
import {
  nativeGeometryStats,
  setNativeGeometryEnabled,
} from "../../src/geometry-native/index.mjs";
const box = (x, y, w, h) => [
  [x, y],
  [x + w, y],
  [x + w, y + h],
  [x, y + h],
  [x, y],
];
test("prepared intersections preserve holes, islands, disconnected rooms and boundary crossings", () => {
  const outline = Array.from({ length: 120 }, (_, i) => {
      const a = (i * Math.PI) / 60;
      return [
        Math.round((100 + 100 * Math.cos(a)) * 1000) / 1000,
        Math.round((100 + 100 * Math.sin(a)) * 1000) / 1000,
      ];
    }),
    mask = clip.union(
      [[outline, box(70, 70, 60, 60)]],
      [[box(90, 90, 20, 20)]],
      [[box(400, 0, 50, 50)]],
    );
  const before = nativeGeometryStats.indices;
  for (const enabled of [true, false]) {
    setNativeGeometryEnabled(enabled);
    const prepared = prepareCanonicalIntersection(mask);
    try {
      const subjects = [
        [[box(20, 90, 10, 10)]],
        [[box(80, 80, 5, 5)]],
        [[box(95, 95, 5, 5)]],
        [[box(410, 10, 10, 10)]],
        [[box(-1, -1, 500, 300)]],
        [[box(200.001, 90, 1, 1)]],
        [[box(198, 90, 10, 10)]],
      ];
      let seed = 74;
      const random = () =>
        (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
      for (let i = 0; i < 180; i++)
        subjects.push(
          clip.union([
            [
              box(
                Math.round(random() * 500),
                Math.round(random() * 200),
                5 + Math.round(random() * 60),
                5 + Math.round(random() * 60),
              ),
            ],
          ]),
        );
      subjects.push([[box(20, 90, 10, 10)], [box(300, 90, 10, 10)]]);
      for (const subject of subjects) {
        const actual = prepared.intersection(subject),
          expected = clip.intersection(subject, mask);
        assert.ok(area(clip.xor(actual, expected)) < 1e-7);
      }
    } finally {
      prepared.dispose();
      prepared.dispose();
      setNativeGeometryEnabled(true);
    }
    assert.throws(() => prepared.intersection([box(0, 0, 1, 1)]), /released/);
  }
  assert.equal(nativeGeometryStats.indices, before);
});
test("area measurement matches the existing point-ring arithmetic exactly without constructing point arrays", () => {
  let seed = 49;
  const random = () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (let i = 0; i < 200; i++) {
    const x = i % 2 ? 1e8 : 0,
      poly = [
        box(x + random() * 20, 20, 100 + random(), 200 + random()),
        box(x + 25, 25, 5, 9),
      ];
    if (i % 3 === 0) poly.forEach((r) => r.pop());
    if (i % 4 === 0) poly.forEach((r) => r.reverse());
    const g = [poly, [box(x + 300, 300, 5, 7)]],
      expected = points(g).reduce(
        (s, r) =>
          s +
          polygonArea(r[0]) -
          r.slice(1).reduce((a, h) => a + polygonArea(h), 0),
        0,
      );
    assert.equal(area(g), expected);
  }
});
