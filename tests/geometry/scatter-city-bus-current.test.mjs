import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
globalThis.crypto ||= webcrypto;
import { scatterFacilities } from "../../src/editor/scatter/generator.js";
import {
  builtUpArea,
  recordScatterCoverage,
  scatterCoverage,
} from "../../src/editor/scatter/built-up.js";
import {scatterSourceManifest} from '../../src/editor/scatter/coverage-sources.js';
import {
  contains,
  polygon,
  clip,
  area,
} from "../../src/editor/fill/geometry.js";
import {
  createProject,
  addFeature,
  validateProject,
} from "../../src/editor/model/model.js";
import { fillSnapshot } from "../../src/editor/fill/snapshot.js";
import { BoundsIndex } from "../../src/editor/render/bounds-index.js";
import { BUS_SCATTER_DATA } from "../../src/editor/scatter/bus.js";
const box = (x, y, w, h) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
  { x, y },
];
const rings = [box(0, 0, 3000, 800)];
const road = (
  id,
  y = 300,
  oneway = "no",
  category = "primary",
  extra = {},
) => ({
  id,
  category,
  role: "road",
  geometry: "line",
  rings: [
    [
      { x: 30, y },
      { x: 2970, y },
    ],
  ],
  widthM: 12,
  oneway,
  drivingSide: "right",
  kinds: ["ground"],
  ...extra,
});
test("bus platform statistics are traceable and separate passenger platforms from vehicle stop positions", () => {
  assert.equal(BUS_SCATTER_DATA.sources.length, 6);
  assert.ok(BUS_SCATTER_DATA.platforms > 150);
  assert.ok(BUS_SCATTER_DATA.stationSpacing10 > 0);
  assert.ok(
    BUS_SCATTER_DATA.models.bidirectional.patterns.some((p) => p.count >= 3),
  );
  for (const s of BUS_SCATTER_DATA.sources)
    assert.match(s.sha256, /^[a-f0-9]{64}$/);
});

test("saved rail and metro stops bias bus stops toward nearby roads without placing them on the stations", () => {
  const p = createProject();
  p.defaults.primary = { smartRoadEnabled: false };
  addFeature(p, "primary", [{ x: 30, y: 300 }, { x: 2970, y: 300 }]);
  addFeature(p, "rail_station", [{ x: 900, y: 320 }]);
  addFeature(p, "metro_station", [{ x: 2100, y: 320 }]);
  const stations = fillSnapshot(p);
  assert.deepEqual(stations.facilities.map(item => item.category), ["rail_station","metro_station"]);
  const noStations = { ...stations, facilities: [] };
  const tally = (snapshot) => {
    let nearby = 0, total = 0;
    for (let seed = 0; seed < 96; seed++) {
      const {points} = scatterFacilities({ snapshot, rings, category:"bus_stop", seed:String(seed) });
      nearby += points.filter(p => [900,2100].some(x => Math.abs(p.x-x) < 120)).length;
      total += points.length;
      assert.ok(points.every(p => Math.abs(p.y-300) > 5));
    }
    return { nearby, total };
  };
  const base = tally(noStations), biased = tally(stations);
  assert.ok(biased.nearby / biased.total > base.nearby / base.total * 1.3, JSON.stringify({base,biased}));
  assert.ok(Math.abs(biased.total - base.total) < base.total * 0.2, JSON.stringify({base,biased}));
});
for (const [oneway, side, positive] of [
  ["yes", "right", true],
  ["-1", "right", false],
  ["yes", "left", false],
  ["-1", "left", true],
])
  test("bus stops follow passenger curb: " + oneway + " " + side, () => {
    const snapshot = {
        features: [road("main", 300, oneway, "primary", { drivingSide: side })],
      },
      a = scatterFacilities({
        snapshot,
        rings,
        category: "bus_stop",
        seed: "curb",
      });
    assert.ok(a.points.length);
    assert.ok(a.points.every((p) => (positive ? p.y > 306 : p.y < 294)));
    assert.deepEqual(
      a,
      scatterFacilities({
        snapshot,
        rings,
        category: "bus_stop",
        seed: "curb",
      }),
    );
    assert.equal(
      scatterFacilities({
        snapshot,
        rings,
        category: "bus_stop",
        seed: "curb",
        existing: a.points,
      }).points.length,
      0,
    );
  });
test("undivided two-way and nearby opposing carriageways predominantly generate pairs, including larger groups", () => {
  for (const features of [
    [road("main")],
    [road("east", 320, "yes"), road("west", 280, "-1")],
  ]) {
    let pairs = 0,
      larger = 0,
      groups = 0;
    for (let seed = 0; seed < 200; seed++) {
      const a = scatterFacilities({
        snapshot: {
          features: [
            ...features,
            road("junction", 0, "no", "service", {
              rings: [
                [
                  { x: 1500, y: 40 },
                  { x: 1500, y: 760 },
                ],
              ],
            }),
          ],
        },
        rings,
        category: "bus_stop",
        seed: "pair-" + seed,
      });
      for (const n of a.diagnostics.groupSizes) {
        groups++;
        if (n === 2) pairs++;
        if (n > 2) larger++;
      }
      if (features.length === 2)
        assert.ok(
          a.points.every((p) => p.y < 274 || p.y > 326),
          "platform in central median",
        );
    }
    assert.ok(pairs / groups > 0.5);
    assert.ok(larger > 0);
  }
});
test("one-way roads predominantly generate single platforms and remote opposing streets are not paired", () => {
  const snapshot = {
    features: [road("east", 200, "yes"), road("west", 600, "-1")],
  };
  let singles = 0,
    total = 0;
  for (let seed = 0; seed < 35; seed++) {
    const a = scatterFacilities({
      snapshot,
      rings,
      category: "bus_stop",
      seed: "single-" + seed,
    });
    assert.equal(a.diagnostics.bidirectionalGroups, 0);
    for (const n of a.diagnostics.groupSizes) {
      total++;
      if (n === 1) singles++;
    }
  }
  assert.ok(singles / total > 0.5);
});
for (const [name, features] of [
  ["motorway", [road("m", 300, "no", "motorway")]],
  ["ramps", [road("r", 300, "yes", "primary_link")]],
  ["residential", [road("r", 300, "no", "street")]],
  ["bridge", [road("b", 300, "no", "primary", { kinds: ["bridge"] })]],
  ["tunnel", [road("t", 300, "no", "primary", { kinds: ["tunnel"] })]],
  ["roundabout", [road("r", 300, "no", "primary", { roundabout: true })]],
])
  test("bus scattering excludes " + name, () =>
    assert.equal(
      scatterFacilities({
        snapshot: { features },
        rings,
        category: "bus_stop",
        seed: "exclude",
        density: 10,
      }).points.length,
      0,
    ),
  );
test("built-up mode selects the whole connected drawn city, excluding roads-only countryside and a separate city", () => {
  const s = {
    extent: { width: 5000, height: 1500 },
    features: [
      {
        id: "city-a",
        role: "land",
        category: "residential",
        geometry: "polygon",
        rings: [box(100, 100, 600, 600)],
      },
      {
        id: "city-b",
        role: "land",
        category: "residential",
        geometry: "polygon",
        rings: [box(3500, 100, 600, 600)],
      },
      road("connector", 400, "no", "primary", {
        rings: [
          [
            { x: 0, y: 400 },
            { x: 4900, y: 400 },
          ],
        ],
      }),
    ],
  };
  const a = builtUpArea(s, { x: 200, y: 300 });
  assert.ok(a && a.area > 360000);
  assert.ok(a.parts.some((r) => contains(r, { x: 650, y: 650 })));
  assert.ok(!a.parts.some((r) => contains(r, { x: 3700, y: 350 })));
  assert.equal(builtUpArea(s, { x: 2000, y: 400 }), null);
  assert.equal(
    builtUpArea(
      { extent: s.extent, features: [s.features[2]] },
      { x: 1000, y: 400 },
    ),
    null,
  );
});
test("per-type saved coverage subtracts all completed portions and preserves a multipolygon remainder", () => {
  const p = createProject(),
    s = {
      extent: { width: 1500, height: 1000 },
      features: [
        {
          id: "city",
          role: "land",
          category: "residential",
          geometry: "polygon",
          rings: [box(100, 100, 1000, 700)],
        },
      ],
    };
  const before = builtUpArea(s, { x: 200, y: 200 });
  recordScatterCoverage(p, "restaurant", [[box(500, 0, 100, 1000)]], "first",scatterSourceManifest(s));
  assert.ok(scatterCoverage(p, "restaurant")[0].manifestId, "legacy metadata can still be read");
  const rest = builtUpArea(
    s,
    { x: 200, y: 200 },
    scatterCoverage(p, "restaurant"),
  );
  assert.equal(rest.parts.length, 2);
  assert.ok(rest.area < before.area);
  assert.equal(
    builtUpArea(s, { x: 200, y: 200 }, scatterCoverage(p, "atm")).area,
    before.area,
  );
  recordScatterCoverage(p, "restaurant", rest.parts, "second",scatterSourceManifest(s));
  assert.equal(
    builtUpArea(s, { x: 200, y: 200 }, scatterCoverage(p, "restaurant"))
      .complete,
    true,
  );
  const restored = validateProject(JSON.parse(JSON.stringify(p)));
  assert.equal(
    builtUpArea(s, { x: 200, y: 200 }, scatterCoverage(restored, "restaurant"))
      .complete,
    true,
  );
});

test("legacy subset manifests retain their recorded coverage", () => {
  const p = createProject(),
    s = {
      extent: { width: 1000, height: 1000 },
      features: [{
        id: "city",
        role: "land",
        category: "residential",
        geometry: "polygon",
        rings: [box(100, 100, 700, 700)],
      }],
    },
    original = builtUpArea(s, { x: 200, y: 200 }),
    legacyManifest = scatterSourceManifest(s);
  recordScatterCoverage(p, "bus_stop", original.parts, "legacy-full", legacyManifest);
  p.extensions.facilityScatter.areas[0].version = 4;
  p.extensions.facilityScatter.manifests[p.extensions.facilityScatter.areas[0].manifestId] = {
    ...legacyManifest,
    sources: {},
  };
  const reopened = builtUpArea(s, { x: 200, y: 200 }, scatterCoverage(p, "bus_stop"), { category: "bus_stop" });
  assert.equal(reopened.area, 0);
  assert.equal(reopened.complete, true);
});
test("older coverage with a complete manifest remains complete when its sources are unchanged", () => {
  const p = createProject(),
    s = {
      extent: { width: 1000, height: 1000 },
      features: [{
        id: "city",
        role: "land",
        category: "residential",
        geometry: "polygon",
        rings: [box(100, 100, 700, 700)],
      }],
    },
    original = builtUpArea(s, { x: 200, y: 200 }),
    manifest = scatterSourceManifest(s);
  recordScatterCoverage(p, "bus_stop", original.parts, "old-algorithm", manifest);
  p.extensions.facilityScatter.areas[0].version = 4;
  const result = builtUpArea(s, { x: 200, y: 200 }, scatterCoverage(p, "bus_stop"), { category: "bus_stop" });
  assert.equal(result.complete, true, "a valid source manifest should prevent unchanged city scopes from reopening");
  assert.equal(result.area, 0);
});
test("multi-part masks constrain every facility model without filling holes or gaps", () => {
  const parts = [[box(0, 0, 400, 800)], [box(1200, 0, 400, 800)]];
  for (const category of [
    "bus_stop",
    "traffic_signals",
    "restaurant",
    "bench",
  ]) {
    const features = [
      road("main"),
      ...Array.from({ length: 20 }, (_, i) => ({
        id: "b" + i,
        role: "building",
        category: "building_retail",
        geometry: "polygon",
        hostUse: "retail",
        rings: [box(50 + i * 100, 100, 50, 70)],
      })),
      {
        id: "walk",
        role: "path",
        category: "footway",
        geometry: "line",
        rings: [
          [
            { x: 0, y: 500 },
            { x: 3000, y: 500 },
          ],
        ],
        kinds: ["ground"],
        widthM: 2,
      },
    ];
    const a = scatterFacilities({
      snapshot: { features },
      rings: parts[0],
      parts,
      category,
      seed: "mask",
      density: 5,
    });
    assert.ok(a.points.every((p) => parts.some((r) => contains(r, p))));
  }
});
test("traffic control excludes the reported one-way T in both merge and diverge directions, while real crossing traffic remains", () => {
  for (const main of ["yes", "-1"])
    for (const branch of ["yes", "-1"]) {
      const s = {
        features: [
          road("main", 400, main),
          road("branch", 0, branch, "tertiary", {
            rings: [
              [
                { x: 1500, y: 400 },
                { x: 1500, y: 100 },
              ],
            ],
          }),
        ],
      };
      assert.equal(
        scatterFacilities({ snapshot: s, rings, category: "traffic_signals" })
          .points.length,
        0,
        main + " " + branch,
      );
    }
  const s = {
    features: [
      road("main", 400, "no"),
      road("branch", 0, "no", "tertiary", {
        rings: [
          [
            { x: 1500, y: 400 },
            { x: 1500, y: 100 },
          ],
        ],
      }),
    ],
  };
  assert.equal(
    scatterFacilities({ snapshot: s, rings, category: "traffic_signals" })
      .points.length,
    1,
  );
});
test("snapshots preserve actual direction and driving side for traffic and bus placement", () => {
  const p = createProject();
  addFeature(
    p,
    "primary",
    [
      { x: 0, y: 200 },
      { x: 600, y: 200 },
    ],
    {
      properties: { oneway: "-1", driving_side: "left" },
      extensions: { smartRoad: { enabled: false } },
    },
  );
  const f = fillSnapshot(p).features.find((f) => f.role === "road");
  assert.equal(f.oneway, "-1");
  assert.equal(f.drivingSide, "left");
});
test("nearest spatial query agrees with brute force across points and finite search bounds", () => {
  const index = new BoundsIndex(),
    pts = Array.from({ length: 250 }, (_, i) => ({
      x: (i * 137) % 1301,
      y: (i * 83) % 997,
    }));
  for (const p of pts) index.insert(p, { x: p.x, y: p.y, x2: p.x, y2: p.y });
  for (let i = 0; i < 100; i++) {
    const p = { x: i * 11.7, y: i * 7.3 },
      fn = (q) => (q.x - p.x) ** 2 + (q.y - p.y) ** 2,
      expected = Math.min(...pts.map(fn)),
      r = index.nearest(p, fn);
    assert.equal(r.distanceSquared, expected);
    if (expected > 0)
      assert.equal(index.nearest(p, fn, Math.sqrt(expected) * 0.5), null);
    else assert.equal(index.nearest(p, fn, 0).distanceSquared, 0);
  }
});

test("a drawn bridge joins city membership without adding a thin bridge corridor to the scatter mask", () => {
  const s = {
    extent: { width: 2200, height: 800 },
    features: [
      {
        id: "a",
        role: "land",
        category: "residential",
        geometry: "polygon",
        rings: [box(50, 50, 500, 650)],
      },
      {
        id: "b",
        role: "land",
        category: "residential",
        geometry: "polygon",
        rings: [box(1600, 50, 500, 650)],
      },
      road("bridge", 400, "no", "primary", {
        rings: [
          [
            { x: 500, y: 400 },
            { x: 1650, y: 400 },
          ],
        ],
        kinds: ["bridge"],
      }),
    ],
  };
  const r = builtUpArea(s, { x: 300, y: 300 });
  assert.equal(r.parts.length, 2);
  assert.ok(r.parts.some((p) => contains(p, { x: 1850, y: 300 })));
  assert.ok(!r.parts.some((p) => contains(p, { x: 1000, y: 400 })));
});
test("bus platforms on a mapped island are allowed while surrounding water and water lines remain constraints", () => {
  const water = {
      id: "water",
      role: "water",
      geometry: "polygon",
      category: "water",
      rings: [box(0, 0, 3000, 800)],
    },
    island = {
      id: "island",
      role: "island",
      geometry: "polygon",
      category: "island",
      rings: [box(0, 100, 3000, 600)],
    };
  const request = { rings, category: "bus_stop", seed: "island", density: 2 };
  assert.equal(
    scatterFacilities({
      ...request,
      snapshot: { features: [road("main"), water] },
    }).points.length,
    0,
  );
  const r = scatterFacilities({
    ...request,
    snapshot: { features: [road("main"), water, island] },
  });
  assert.ok(r.points.length > 0);
  assert.ok(r.points.every((p) => contains(island.rings, p)));
});
test("furniture uses the ground intervals of a mixed bridge/ground footway", () => {
  const path = {
    id: "walk",
    category: "footway",
    role: "path",
    geometry: "line",
    widthM: 2,
    kinds: ["bridge", "ground"],
    rings: [
      [
        { x: 0, y: 400 },
        { x: 1500, y: 400 },
        { x: 3000, y: 400 },
      ],
    ],
  };
  const r = scatterFacilities({
    snapshot: { features: [path] },
    rings,
    category: "bench",
    seed: "ground-interval",
    density: 5,
  });
  assert.ok(r.points.length);
  assert.ok(r.points.every((p) => p.x >= 1500));
});
test("an acute drawn urban corner cannot grow a long miter spike in the built-up mask", () => {
  const r = builtUpArea(
    {
      extent: { width: 5000, height: 1000 },
      features: [
        {
          id: "acute",
          category: "commercial",
          role: "land",
          geometry: "polygon",
          rings: [
            [
              { x: 200, y: 300 },
              { x: 800, y: 300 },
              { x: 200, y: 310 },
            ],
          ],
        },
      ],
    },
    { x: 300, y: 305 },
  );
  assert.ok(r);
  assert.ok(
    r.parts.flat(2).every((p) => p.x < 900 && p.x > 100),
    "mask protrudes far beyond the actual drawn anchors",
  );
});
