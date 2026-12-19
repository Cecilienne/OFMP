import fs from "node:fs/promises";
import assert from "node:assert/strict";
import { scatterFacilities } from "../../src/editor/scatter/generator.js";
import { BUS_SCATTER_DATA } from "../../src/editor/scatter/bus.js";
import {
  inside,
  roadDirection,
} from "../../src/editor/scatter/context-geometry.js";
import { nearestOnPoints } from "../../src/editor/geometry/line-math.js";
const directory = ".desktop-test/scatter-city-2026-10-31",
  results = [],
  examples = [];
for (const source of BUS_SCATTER_DATA.sources) {
  const fixture = JSON.parse(
    await fs.readFile(`${directory}/${source.site}.bus.fixture.json`, "utf8"),
  );
  assert.equal(fixture.source.sha256, source.sha256);
  const snapshot = { features: fixture.features, extent: fixture.extent };
  const byId = new Map(fixture.features.map((f) => [f.id, f]));
  const counts = [],
    occupied = [],
    times = [];
  for (let seed = 0; seed < 10; seed++) {
    const request = {
      snapshot,
      rings: fixture.rings,
      category: "bus_stop",
      seed: "bus-validation-" + seed,
    };
    const start = performance.now(),
      a = scatterFacilities(request),
      b = scatterFacilities({ ...request, existing: fixture.busStops });
    times.push(performance.now() - start);
    counts.push(a.points.length);
    occupied.push(b.points.length);
    assert.ok(
      b.points.length <= a.points.length,
      "existing platforms increased a fixed plan",
    );
    assert.equal(
      scatterFacilities({ ...request, existing: a.points }).points.length,
      0,
      "repeated seeded plan was not suppressed",
    );
    for (const p of [
      ...a.diagnostics.placements,
      ...b.diagnostics.placements,
    ]) {
      assert.ok(inside(fixture.rings, p), "outside mask");
      const host = byId.get(p.roadId);
      assert.ok(
        ["trunk", "primary", "secondary", "tertiary"].includes(host.category),
      );
      assert.ok(host.kinds.includes("ground"));
      assert.ok(!host.roundabout && !["private", "no"].includes(host.access));
      const contact = nearestOnPoints(host.rings[0], p),
        direction = roadDirection(host);
      if (direction) {
        const cross =
          (contact.ux * (p.y - contact.y) - contact.uy * (p.x - contact.x)) *
          direction *
          (host.drivingSide === "left" ? -1 : 1);
        assert.ok(cross > 0, `${source.site} wrong passenger side`);
      }
      for (const f of snapshot.features) {
        if (f.role === "building")
          assert.ok(!inside(f.rings, p), `${source.site} in building`);
        if (f.role === "road" && f.kinds.every((k) => k === "ground"))
          assert.ok(
            nearestOnPoints(f.rings[0], p).d >= (f.widthM || 0) / 2 - 1e-6,
            `${source.site} in road ${f.category}`,
          );
      }
    }
    if (!seed)
      examples.push({
        site: source.site,
        points: a.points,
        observed: fixture.busStops,
        diagnostics: a.diagnostics,
      });
  }
  results.push({
    site: source.site,
    observed: fixture.busStops.length,
    seeds: 10,
    counts,
    withExisting: occupied,
    maxTwoPlansMs: Math.max(...times),
    violations: 0,
  });
  console.log(JSON.stringify(results.at(-1)));
}
assert.ok(
  results.reduce((n, r) => n + r.counts.reduce((a, b) => a + b, 0), 0) > 0,
);
await fs.writeFile(
  `${directory}/bus-validation.json`,
  JSON.stringify({ cases: 60, results, examples }, null, 2),
);
