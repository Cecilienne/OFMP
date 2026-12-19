import test from "node:test";
import assert from "node:assert/strict";
import {
  polygonCentroid,
  signedArea,
} from "../../src/building/src/geometry.mjs";
import { ringCrossesRoad } from "../../src/building/src/ofmp-generator.mjs";
import {
  nativePrepareRoads,
  nativeRoadCollision,
  nativeDisposeRoads,
  nativeGeometryStats,
} from "../../src/geometry-native/index.mjs";
import { postMatchBuildings } from "../../src/editor/fill/post-match.js";
import { polygon, contains } from "../../src/editor/fill/geometry.js";
import {
  relativeRoadWidthRanks,
  routePreferenceWeights,
  classifyRouteBackbone,
} from "../../src/editor/scatter/route-backbone.js";
import { builtUpArea } from "../../src/editor/scatter/built-up.js";
import { joinedRoadEnds } from "../../src/editor/render/junction-terminals.js";
import { engineeringDesign } from "../../src/editor/geometry/engineering-alignment.js";
import {
  engineeringConstraints,
  setEngineeringConstraints,
} from "../../src/editor/model/engineering-constraints.js";
import { scatterFacilities } from "../../src/editor/scatter/generator.js";
import {transformEngineering} from '../../src/editor/model/engineering-storage.js';
const box = (x, y, w, h) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
];
const road = (id, x, y, w = 10, length = 1000) => ({
  id,
  role: "road",
  geometry: "line",
  category: "tertiary",
  widthM: w,
  rings: [
    [
      { x, y },
      { x: x + length, y },
    ],
  ],
  kinds: ["ground"],
});

test("open and closed building rings have identical areas and centres, including translated coordinates", () => {
  for (const shift of [0, 10000, 1e9])
    for (const reverse of [false, true]) {
      const open = box(shift + 100, shift + 200, 40, 20);
      if (reverse) open.reverse();
      for (const ring of [open, [...open, open[0]]]) {
        assert.equal(Math.abs(signedArea(ring)), 800);
        assert.deepEqual(polygonCentroid(ring), {
          x: shift + 120,
          y: shift + 210,
        });
      }
    }
});
test("a translated open building achieves full road setback before any shrink or relaxed fallback", () => {
  const ring = box(16100, 8105.02, 30, 40),
    roads = [
      {
        points: [
          { x: 16000, y: 8100 },
          { x: 16300, y: 8100 },
        ],
        widthM: 10,
      },
    ],
    target = [polygon([box(16080, 8105, 100, 100)])];
  const result = postMatchBuildings([ring], target, roads, [], {
    roadClearance: 2.5,
  });
  assert.equal(result.buildings.length, 1);
  assert.ok(
    Math.min(...result.buildings[0].map((p) => p.y)) - 8105 >= 2.5 - 1e-7,
  );
  assert.equal(Math.abs(signedArea(result.buildings[0])), 1200);
  assert.ok(result.adjustments.every((a) => !a.relaxedRoadClearance));
});
test("a dead-end road retains the road setback and adds the configured alley spacing", () => {
  const rect = (x, y, w, h) => [{x,y},{x:x+w,y},{x:x+w,y:y+h},{x,y:y+h}];
  const ring = rect(10, 5.04, 10, 10), target = [polygon([rect(0, 5, 60, 40)])];
  const road = { points: [{x:0,y:0},{x:60,y:0}], widthM: 10, role: "road", deadEnd: true };
  for (const alleyClearance of [0, 1.5]) {
    const result = postMatchBuildings([ring], target, [road], [], {roadClearance:2.5, alleyClearance});
    assert.equal(result.buildings.length, 1);
    assert.ok(Math.min(...result.buildings[0].map(p => p.y)) >= 7.5 + alleyClearance - 1e-6);
    assert.equal(result.adjustments.at(-1).factor, 1);
  }
});

test("impossible setback still takes the largest available inward translation", () => {
  const ring = box(10, 5.01, 30, 20),
    target = [polygon([box(0, 5, 80, 21)])],
    roads = [
      {
        points: [
          { x: -100, y: 0 },
          { x: 200, y: 0 },
        ],
        widthM: 10,
      },
    ];
  const result = postMatchBuildings(
    [ring],
    target,
    roads,
    [],
    { roadClearance: 2.5 },
    { preserveDirection: true, minimumBuildingArea: 600 },
  );
  assert.equal(result.buildings.length, 1);
  const gap = Math.min(...result.buildings[0].map((p) => p.y)) - 5;
  assert.ok(gap > 0.98 && gap < 1.01, String(gap));
  assert.ok(
    result.adjustments.some(
      (a) => a.relaxedRoadClearance && a.achievedClearanceRatio > 0.39,
    ),
  );
});
test("indexed C++ road collision matches the reference on open/closed polygons and releases all allocations", () => {
  let seed = 61;
  const random = () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const roads = Array.from({ length: 180 }, (_, i) => ({
    widthM: i % 13,
    points: [
      { x: random() * 2000, y: random() * 2000 },
      { x: random() * 2000, y: random() * 2000 },
    ],
  }));
  const before = nativeGeometryStats.indices,
    index = nativePrepareRoads(roads);
  assert.ok(index);
  try {
    for (let i = 0; i < 400; i++) {
      let ring = box(
        random() * 2400,
        random() * 2400,
        random() * 80 + 1,
        random() * 80 + 1,
      );
      if (i % 2) ring = [...ring, ring[0]];
      const extra = i % 4;
      assert.equal(
        nativeRoadCollision(index, ring, extra),
        ringCrossesRoad([ring], roads, extra),
        "query " + i,
      );
    }
  } finally {
    nativeDisposeRoads(index);
    nativeDisposeRoads(index);
  }
  assert.equal(nativeGeometryStats.indices, before);
  assert.ok(nativeGeometryStats.roadQueries >= 400);
});
test("relative width preference is invariant to uniform width changes and splitting street objects", () => {
  const features = [
    road("small", 0, 0, 4),
    road("medium", 0, 100, 10),
    road("wide", 0, 200, 20),
  ];
  const ranks = relativeRoadWidthRanks(features),
    scaled = relativeRoadWidthRanks(
      features.map((f) => ({ ...f, widthM: f.widthM * 3 })),
    );
  assert.deepEqual(ranks, scaled);
  const split = relativeRoadWidthRanks([
    ...features.slice(0, 2),
    road("wide-a", 0, 200, 20, 250),
    road("wide-b", 250, 200, 20, 750),
  ]);
  assert.equal(split.get("medium"), ranks.get("medium"));
  assert.equal(split.get("wide-a"), ranks.get("wide"));
  const junctions = [{ id: "j", roads: features.map((f) => f.id) }],
    roles = new Map(features.map((f) => [f.id, "through"])),
    weights = routePreferenceWeights(features, junctions, roles);
  assert.ok(weights.get("wide") > weights.get("medium"));
  assert.ok(weights.get("medium") > weights.get("small"));
});
test("bus sampling favours two-way streets and relatively wide one-way streets over ordinary one-way streets", (t) => {
  const features = [
      { ...road("two", 20, 200, 10, 4900), oneway: "no" },
      { ...road("one", 20, 600, 10, 4900), oneway: "yes" },
      { ...road("wide", 20, 1000, 30, 4900), oneway: "yes" },
      { ...road("narrow", 20, 1400, 3, 4900), oneway: "yes" },
    ],
    counts = { two: 0, one: 0, wide: 0, narrow: 0 };
  for (let i = 0; i < 100; i++)
    for (const p of scatterFacilities({
      snapshot: { features },
      rings: [box(0, 0, 5000, 1800)],
      category: "bus_stop",
      seed: "directions-" + i,
    }).diagnostics.placements)
      counts[p.roadId]++;
  assert.ok(counts.two > counts.one * 1.2, JSON.stringify(counts));
  assert.ok(counts.wide > counts.one * 1.3, JSON.stringify(counts));
  assert.ok(counts.one > counts.narrow, JSON.stringify(counts));
  t.diagnostic(JSON.stringify(counts));
});
test("tertiary main corridors are preferred to short tertiary branches", () => {
  const features = [
      road("a", 0, 0, 10, 1200),
      road("b", 1200, 0, 10, 1200),
      {
        ...road("branch", 1200, 0, 6, 250),
        rings: [
          [
            { x: 1200, y: 0 },
            { x: 1200, y: 250 },
          ],
        ],
      },
    ],
    junctions = [{ id: "j", roads: ["a", "b", "branch"] }];
  const roles = classifyRouteBackbone(features, junctions),
    weights = routePreferenceWeights(features, junctions, roles);
  assert.ok(weights.get("a") > weights.get("branch") * 2);
});
test("built-up area includes both curbs along its completed edge street without recursively following rural roads", () => {
  const snapshot = {
    extent: { width: 6000, height: 2000 },
    features: [
      {
        id: "b",
        role: "building",
        geometry: "polygon",
        category: "building",
        rings: [box(100, 300, 500, 300)],
      },
      road("edge", 30, 270, 20, 700),
      road("rural", 730, 270, 10, 5000),
    ],
  };
  const result = builtUpArea(snapshot, { x: 300, y: 450 });
  assert.ok(result);
  assert.ok(result.parts.some((r) => contains(r, { x: 700, y: 250 })));
  assert.ok(result.parts.some((r) => contains(r, { x: 700, y: 290 })));
  assert.ok(!result.parts.some((r) => contains(r, { x: 5000, y: 270 })));
});
test("collinear equal-width road ends become one visual continuation without mutating saved caps", () => {
  const project = {
      nodes: {
        a: { x: 0, y: 0 },
        b: { x: 100.33, y: 37.77 },
        c: { x: 200.66, y: 75.54 },
      },
    },
    a = {
      id: "a",
      geometry: "line",
      category: "tertiary",
      nodes: ["a", "b"],
      style: { endCap: "round" },
    },
    b = {
      id: "b",
      geometry: "line",
      category: "tertiary",
      nodes: ["b", "c"],
      style: { startCap: "round" },
    };
  const joined = joinedRoadEnds(project, [a, b], () => 10);
  assert.equal(joined[0].style.endCap, "butt");
  assert.equal(joined[1].style.startCap, "butt");
  assert.equal(joined[0]._continuationCaps.endCap, true);
  assert.equal(joined[1]._continuationCaps.startCap, true);
  assert.equal(a.style.endCap, "round");
  assert.equal(b.style.startCap, "round");
  const separate = {
    ...project,
    nodes: { ...project.nodes, c: { x: 100.33, y: 150 } },
  };
  assert.ok(
    !joinedRoadEnds(separate, [a, b], () => 10)[0]._continuationCaps?.endCap,
  );
});
test("curvature rate sets spiral length from both signed curvatures and preserves independent road/rail settings", () => {
  const d = engineeringDesign({ maximumCurvatureRate: 0.0001 });
  assert.equal(d.minimumSpiral(0, 1 / 200), 50);
  assert.equal(d.minimumSpiral(-1 / 200, 1 / 200), 100);
  assert.equal(transformEngineering({maximumCurvatureRate:.0001},{scale:2}).maximumCurvatureRate,.000025);
  const p = {
    extensions: {
      engineeringSettings: {
        rail: { minimumRadius: 500, minimumSpiralLength: 40 },
      },
    },
  };
  const legacy = engineeringConstraints(p, "rail");
  assert.ok(legacy.maximumCurvatureRate <= 1 / 20000);
  setEngineeringConstraints(p, "road", { maximumCurvatureRate: 0.0002 });
  assert.equal(engineeringConstraints(p, "road").maximumCurvatureRate, 0.0002);
  assert.deepEqual(engineeringConstraints(p, "rail"), legacy);
});
