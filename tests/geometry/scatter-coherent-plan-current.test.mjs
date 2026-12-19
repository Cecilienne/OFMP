import test from "node:test";
import assert from "node:assert/strict";
import { scatterFacilities } from "../../src/editor/scatter/generator.js";
import { FRONTAGE_DATA } from "../../src/editor/scatter/frontage-model.js";
import fs from "node:fs/promises";
import { preparedContext } from "../../src/editor/scatter/context-geometry.js";
import { segmentDistanceSquared } from "../../src/editor/scatter/segment.js";
test("the feedback building keeps a dispersed mixture of inward shopfronts and interior positions", async () => {
  const s = JSON.parse(
      await fs.readFile(
        new URL(
          "../fixtures/scatter/roof-cluster-feedback.json",
          import.meta.url,
        ),
        "utf8",
      ),
    ),
    ctx = preparedContext(s),
    target = ctx.buildings.find((h) => h.feature.id === s.targetId),
    mask = [
      [
        { x: 0, y: 0 },
        { x: s.extent.width, y: 0 },
        { x: s.extent.width, y: s.extent.height },
        { x: 0, y: s.extent.height },
      ],
    ];
  const ring = target.feature.rings[0],
    width =
      Math.max(...ring.map((p) => p.x)) - Math.min(...ring.map((p) => p.x)),
    height =
      Math.max(...ring.map((p) => p.y)) - Math.min(...ring.map((p) => p.y));
  let checked = 0,
    inner = 0,
    outer = 0,
    moderate = 0;
  for (let seed = 0; seed < 20; seed++) {
    const a = scatterFacilities({
        snapshot: s,
        rings: mask,
        category: "restaurant",
        seed: "feedback-" + seed,
        density: 2,
      }),
      ps = a.diagnostics.placements.filter((p) => p.host === s.targetId);
    for (const p of ps) {
      assert.ok(p.depthFraction > 0 && p.depthFraction <= 0.5);
      checked++;
      inner += p.depthFraction > 0.3;
      outer += p.depthFraction < 0.2;
      moderate += p.depthFraction < 0.2;
    }
    if (ps.length >= 6) {
      const dx =
          Math.max(...ps.map((p) => p.x)) - Math.min(...ps.map((p) => p.x)),
        dy = Math.max(...ps.map((p) => p.y)) - Math.min(...ps.map((p) => p.y));
      assert.ok(
        dx / width > 0.4 || dy / height > 0.4,
        "recreated a single compact roof cluster",
      );
    }
  }
  assert.ok(checked > 30 && inner > 0 && outer > 0, { checked, inner, outer });
  assert.ok(
    moderate / checked > 0.7,
    "most shop points should remain near the frontage rather than migrate deep inside: " +
      JSON.stringify({ checked, moderate }),
  );
});
const box = (x, y, w, h) => [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
    { x, y },
  ],
  rings = [box(0, 0, 1000, 800)],
  host = {
    id: "mall",
    category: "building_retail",
    geometry: "polygon",
    role: "building",
    rings: [box(100, 100, 160, 140)],
  };
const road = (id, a, b) => ({
  id,
  category: "primary",
  role: "road",
  geometry: "line",
  widthM: 12,
  kinds: ["ground"],
  rings: [[a, b]],
});
const snapshot = {
  features: [
    host,
    road("north", { x: 0, y: 80 }, { x: 500, y: 80 }),
    road("south", { x: 0, y: 260 }, { x: 500, y: 260 }),
    road("west", { x: 80, y: 0 }, { x: 80, y: 500 }),
    road("east", { x: 280, y: 0 }, { x: 280, y: 500 }),
  ],
};
test("the reported roof-centre cluster is rejected: shop points have depth variation and cover accessible sides", () => {
  let checked = 0;
  for (let seed = 0; seed < 20; seed++) {
    const a = scatterFacilities({
      snapshot,
      rings,
      category: "restaurant",
      density: 6,
      seed: "roof-feedback-" + seed,
    });
    if (a.points.length < 8) continue;
    const sides = new Set();
    for (const p of a.diagnostics.placements) {
      const ds = [p.y - 100, 260 - p.x, 240 - p.y, p.x - 100],
        d = Math.min(...ds);
      assert.ok(d > 0 && p.depthFraction <= 0.5, JSON.stringify(p));
      sides.add(ds.indexOf(d));
      assert.ok(p.frontageDepth > 0);
      assert.equal(p.model, "shop-spatial-v1");
      assert.equal(p.sourceHost, undefined);
      assert.equal(p.templateUnit, undefined);
    }
    assert.ok(
      sides.size >= 3,
      "a high-density four-sided site was clumped on one side",
    );
    checked++;
  }
  assert.ok(checked > 10);
});
test("successive facility types use the same frontage slots and do not reuse occupied locations", () => {
  const occupied = [],
    keys = new Set();
  let total = 0;
  for (const category of ["restaurant", "cafe", "fast_food", "clothes"]) {
    const a = scatterFacilities({
      snapshot,
      rings,
      category,
      seed: "category-" + category,
      layoutSeed: "shared-site",
      occupied,
    });
    for (const p of a.diagnostics.placements) {
      keys.add(p.layoutSource);
      assert.ok(!occupied.some((q) => q.sourceUnit === p.sourceUnit));
      occupied.push({ ...p, category, point: { x: p.x, y: p.y } });
      total++;
    }
  }
  assert.ok(total > 5);
  assert.equal(keys.size, 1);
});
test("moving an old facility releases its original slot rather than reserving stale position metadata", () => {
  const request = {
      snapshot,
      rings,
      category: "restaurant",
      seed: "moved",
      layoutSeed: "same",
    },
    a = scatterFacilities(request),
    occupied = a.diagnostics.placements.map((p) => ({
      ...p,
      point: { x: 900, y: 700 },
    }));
  assert.deepEqual(
    a.points,
    scatterFacilities({ ...request, occupied }).points,
  );
});
