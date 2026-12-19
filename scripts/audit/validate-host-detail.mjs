import fs from "node:fs/promises";
import assert from "node:assert/strict";
import { scatterFacilities } from "../../src/editor/scatter/generator.js";
import { inside } from "../../src/editor/scatter/context-geometry.js";
const directory = ".desktop-test/scatter-city-2026-10-31",
  results = [];
const box = (x, y, w, h) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
  { x, y },
];
for (const category of [
  "building_retail",
  "building_commercial",
  "building_office",
  "building_hotel",
  "apartments",
  "warehouse",
]) {
  const building = {
    id: "host",
    role: "building",
    geometry: "polygon",
    category,
    rings: [box(150, 150, 120, 100)],
  };
  const base = {
    features: [
      building,
      {
        id: "road",
        role: "road",
        geometry: "line",
        category: "primary",
        widthM: 12,
        kinds: ["ground"],
        rings: [
          [
            { x: 0, y: 130 },
            { x: 500, y: 130 },
          ],
        ],
      },
    ],
  };
  let food = 0,
    total = 0,
    withBank = 0,
    restaurantHosts = 0,
    foodHosts = 0;
  const distributions = {};
  for (const type of [
    "restaurant",
    "cafe",
    "fast_food",
    "bakery",
    "clothes",
    "atm",
  ]) {
    let count = 0,
      occupied = 0,
      counts = [];
    for (let seed = 0; seed < 100; seed++) {
      const request = {
        snapshot: base,
        rings: [box(0, 0, 500, 500)],
        category: type,
        seed: "host-detail-" + seed,
      };
      const a = scatterFacilities(request),
        bank = scatterFacilities({
          ...request,
          snapshot: {
            ...base,
            facilities: [{ category: "bank", point: { x: 210, y: 200 } }],
          },
        });
      if (type !== "atm")
        assert.deepEqual(
          a.points,
          bank.points,
          "bank changed unrelated tenants in " + category + " " + type,
        );
      assert.ok(
        a.points.every((p) => inside(building.rings, p)),
        "large host indoor pattern escaped building",
      );
      if (type === "restaurant") {
        total += a.points.length;
        withBank += bank.points.length;
        if (a.points.length) restaurantHosts++;
      }
      if (["restaurant", "cafe", "fast_food"].includes(type))
        food += a.points.length;
      count += a.points.length;
      occupied += a.points.length > 0;
      counts.push(a.points.length);
      assert.equal(
        scatterFacilities({ ...request, existing: a.points }).points.length,
        0,
      );
    }
    distributions[type] = {
      mean: count / 100,
      occupancy: occupied / 100,
      range: [Math.min(...counts), Math.max(...counts)],
    };
  }
  for (let seed = 0; seed < 100; seed++)
    if (
      ["restaurant", "cafe", "fast_food"].some(
        (type) =>
          scatterFacilities({
            snapshot: base,
            rings: [box(0, 0, 500, 500)],
            category: type,
            seed: "host-detail-" + seed,
          }).points.length,
      )
    )
      foodHosts++;
  results.push({
    category,
    restaurantMean: total / 100,
    foodMean: food / 100,
    restaurantProbability: restaurantHosts / 100,
    anyFoodProbability: foodHosts / 100,
    distributions,
  });
  console.log(JSON.stringify(results.at(-1)));
}
const mall = results.find((r) => r.category === "building_retail"),
  housing = results.find((r) => r.category === "apartments");
assert.ok(mall.restaurantMean > housing.restaurantMean * 3);
assert.ok(mall.anyFoodProbability > 0.8);
await fs.writeFile(
  directory + "/host-detail-validation.json",
  JSON.stringify({ seeds: 100, area: 12000, results }, null, 2),
);
