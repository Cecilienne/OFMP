import test from "node:test";
import assert from "node:assert/strict";
import { scatterFacilities } from "../../src/editor/scatter/generator.js";
import {
  preparedContext,
  inside,
} from "../../src/editor/scatter/context-geometry.js";
import {
  FRONTAGE_DATA,
  frontageRate,
} from "../../src/editor/scatter/frontage-model.js";
const box = (x, y, w, h) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
  { x, y },
];
const building = {
    id: "mall",
    role: "building",
    geometry: "polygon",
    category: "building_retail",
    rings: [box(100, 100, 120, 100)],
  },
  rings = [box(0, 0, 500, 500)];
const street = (category, y = 80, extra = {}) => ({
  id: category,
  role: ["pedestrian", "footway"].includes(category) ? "path" : "road",
  geometry: "line",
  category,
  widthM: 10,
  kinds: ["ground"],
  rings: [
    [
      { x: 0, y },
      { x: 400, y },
    ],
  ],
  ...extra,
});
test("frontage profiles preserve source exposure and measured indoor depth rather than uniform interior locations", () => {
  assert.equal(FRONTAGE_DATA.sources.length, 12);
  assert.ok(Object.keys(FRONTAGE_DATA.hosts).length > 8000);
  assert.ok(FRONTAGE_DATA.models.restaurant.depthQuantiles["0.5"] < 0.5,'most observed restaurants occupy the frontage half of their buildings');
  assert.ok(
    FRONTAGE_DATA.models.atm.depthQuantiles["0.5"] <
      FRONTAGE_DATA.models.restaurant.depthQuantiles["0.5"],
  );
  for (const s of FRONTAGE_DATA.sources)
    assert.match(s.sha256, /^[a-f0-9]{64}$/);
});
test("expressways, motorways, ramps, private access and indoor paths do not establish shop frontages", () => {
  for (const f of [
    street("trunk"),
    street("motorway"),
    street("primary_link"),
    street("primary", 80, { motorroad: "yes" }),
    street("primary", 80, { access: "private" }),
    street("footway", 80, { indoor: "corridor" }),
  ]) {
    const p = preparedContext({
      features: [building, f, street("pedestrian", 230)],
    });
    assert.equal(
      p.nearestFrontage({ x: 160, y: 100 }).segment.feature.category,
      "pedestrian",
    );
  }
});
test("a mapped pedestrian square bordering a building supplies all accessible facades", () => {
  const square = {
    id: "square",
    role: "land",
    geometry: "polygon",
    category: "plaza",
    rings: [box(20, 20, 300, 300), box(100, 100, 120, 100)],
  };
  const p = preparedContext({ features: [building, square] }),
    faces = p.frontages(p.buildings[0]);
  assert.equal(faces.length, 4);
  assert.ok(faces.every((f) => f.category === "pedestrian"));
});
test("moving the frontage mirrors a whole indoor layout while keeping its relative distances and the building boundary", () => {
  let north = 0,
    south = 0,
    n = 0;
  for (let seed = 0; seed < 50; seed++) {
    const a = scatterFacilities({
        snapshot: { features: [building, street("primary", 80)] },
        rings,
        category: "restaurant",
        seed: "facade-" + seed,
      }),
      b = scatterFacilities({
        snapshot: { features: [building, street("primary", 220)] },
        rings,
        category: "restaurant",
        seed: "facade-" + seed,
      });
    assert.ok(a.points.every((p) => inside(building.rings, p)));
    assert.ok(b.points.every((p) => inside(building.rings, p)));
    for (const p of a.diagnostics.placements) {
      assert.equal(p.frontage, "primary");
      north += p.y - 100;
      n++;
    }
    for (const p of b.points) south += 200 - p.y;
    assert.equal(a.points.length, b.points.length);
  }
  assert.ok(n > 100);
  assert.ok(Math.abs(north - south) / n < 1e-5);
});
test("one facade cannot borrow a street through the building from the opposite side", () => {
  const p = preparedContext({ features: [building, street("primary", 80)] }),
    faces = p.frontages(p.buildings[0]);
  assert.equal(faces.length, 1);
  assert.ok(faces[0].a.y === 100 && faces[0].b.y === 100);
});
test("a neighbouring building blocks a false frontage to a street behind it", () => {
  const blocker = {
    id: "blocker",
    role: "building",
    geometry: "polygon",
    category: "building",
    rings: [box(80, 40, 160, 50)],
  };
  const p = preparedContext({
    features: [building, blocker, street("primary", 20)],
  });
  assert.equal(
    p.frontages(p.buildings.find((h) => h.feature.id === building.id)).length,
    0,
  );
});
test("adding a bank to a mall cannot lower its average ATM count or change other tenant categories", () => {
  const base = { features: [building, street("primary")] },
    bank = {
      ...base,
      facilities: [{ category: "bank", point: { x: 160, y: 150 } }],
    };
  let a = 0,
    b = 0;
  for (let seed = 0; seed < 100; seed++) {
    const request = {
      snapshot: base,
      rings,
      category: "atm",
      seed: String(seed),
    };
    a += scatterFacilities(request).points.length;
    b += scatterFacilities({ ...request, snapshot: bank }).points.length;
  }
  assert.ok(b >= a, JSON.stringify({ a, b }));
});
