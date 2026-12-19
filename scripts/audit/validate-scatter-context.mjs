import fs from "node:fs/promises";
import assert from "node:assert/strict";
import {
  scatterFacilities,
  BUSINESS_TYPES,
  CONTEXT_SCATTER_DATA,
} from "../../src/editor/scatter/generator.js";
import {
  preparedContext,
  inside,
} from "../../src/editor/scatter/context-geometry.js";
import {
  signalJunctions,
  pedestrianCrossings,
} from "../../src/editor/scatter/signals.js";
const directory = ".desktop-test/scatter-context-2026-10-31",
  results = [],
  examples = [],
  totals = {};
const sources = [
  ...CONTEXT_SCATTER_DATA.sources,
  ...CONTEXT_SCATTER_DATA.hostSources,
];
for (const source of sources) {
  const f = JSON.parse(
    await fs.readFile(`${directory}/${source.site}.fixture.json`, "utf8"),
  );
  const snapshot = {
    extent: f.extent,
    features: f.features,
    facilities: [
      ...f.observed.bank.map((point) => ({ category: "bank", point })),
      ...f.crossings.map((point) => ({ category: "crossing", point })),
    ],
  };
  const physical = preparedContext(snapshot),
    junctions = signalJunctions(snapshot),
    crossings = pedestrianCrossings(snapshot);
  for (const category of [...BUSINESS_TYPES, "traffic_signals", "crossing"]) {
    const counts = [],
      occupied = [],
      timings = [],
      observed =
        category === "traffic_signals"
          ? f.signals
          : category === "crossing"
            ? f.crossings
            : f.observed[category];
    let interior = 0,
      count = 0;
    let fixedSignalPoints = null;
    for (let seed = 0; seed < 5; seed++) {
      const start = performance.now(),
        request = {
          snapshot,
          rings: f.rings,
          category,
          seed: "context-validation-" + seed,
        };
      const a = scatterFacilities(request),
        b = scatterFacilities({ ...request, existing: observed });
      if (category === "traffic_signals") {
        if (fixedSignalPoints)
          assert.deepEqual(
            a.points,
            fixedSignalPoints,
            source.site + " signals changed with seed",
          );
        fixedSignalPoints = a.points;
      }
      timings.push(performance.now() - start);
      counts.push(a.points.length);
      occupied.push(b.points.length);
      assert.ok(
        b.points.length <= a.points.length,
        `${source.site} ${category}: existing facilities cannot increase a seeded plan`,
      );
      for (const p of [...a.points, ...b.points]) {
        assert.ok(inside(f.rings, p), source.site + " outside mask");
        if (BUSINESS_TYPES.includes(category)) {
          const road = physical.nearestRoad(p);
          assert.ok(
            !road || road.d >= (road.segment.feature.widthM || 0) / 2,
            source.site + " in road deck",
          );
        } else
          assert.ok(
            [...junctions, ...crossings].some(
              (q) => Math.hypot(p.x - q.x, p.y - q.y) < 1e-6,
            ),
            "must remain on a valid topology anchor",
          );
      }
      for (const p of a.points) {
        count++;
        if (
          physical.buildingIndex
            .query({ x: p.x, y: p.y, x2: p.x, y2: p.y })
            .some((h) => inside(h.feature.rings, p))
        )
          interior++;
      }
      if (seed === 0)
        examples.push({
          site: source.site,
          category,
          observed,
          points: a.points,
          diagnostics: a.diagnostics,
        });
    }
    totals[category] = (totals[category] || 0) + count;
    const row = {
      site: source.site,
      category,
      observed: observed.length,
      mean: counts.reduce((a, b) => a + b, 0) / 5,
      withExistingMean: occupied.reduce((a, b) => a + b, 0) / 5,
      range: [Math.min(...counts), Math.max(...counts)],
      insideBuildingFraction: count ? interior / count : null,
      maxMs: Math.max(...timings),
      meanMs: timings.reduce((a, b) => a + b, 0) / 5,
      hardViolations: 0,
    };
    results.push(row);
    console.log(JSON.stringify(row));
  }
}
for (const [category, n] of Object.entries(totals))
  assert.ok(
    n > 0,
    "every advertised type must generate on actual contexts: " + category,
  );
await fs.writeFile(
  `${directory}/validation.json`,
  JSON.stringify(
    {
      cases: results.length * 5,
      sources: sources.length,
      seeds: 5,
      types: 22,
      results,
      examples,
      totals,
      limitations:
        "Same sources used for fitting; validates geometric constraints and suppression, not independent realism.",
    },
    null,
    2,
  ),
);
