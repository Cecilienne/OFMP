import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { executeFill } from "../../src/editor/fill/worker.js";
import {
  generateSingleBuilding,
  buildingEnvironment,
} from "../../src/building/src/individual-buildings.mjs";
import {
  createSeededRandom,
  preparePack,
} from "../../src/building/src/ofmp-generator.mjs";
import { polygonArea } from "../../src/building/src/geometry.mjs";
import { gunzipSync } from "node:zlib";
const directory = path.resolve(".desktop-test/split-matching-2026-10-28"),
  label = process.argv[2] || "before",
  out = path.join(directory, label);
await fs.mkdir(out, { recursive: true });
const china = preparePack(
    JSON.parse(
      gunzipSync(
        await fs.readFile("src/building/runtime-data/china/templates-v1.json.gz"),
      ),
    ),
  ),
  japan = JSON.parse(
    gunzipSync(
      await fs.readFile("src/building/runtime-data/japan/templates-v1.json.gz"),
    ),
  ),
  f = JSON.parse(
    await fs.readFile("tests/fixtures/building/diverse-large-block.json"),
  ),
  open = JSON.parse(
    await fs.readFile("tests/fixtures/building/open-building-gap.json"),
  ),
  snapshot = { extent: { width: 20000, height: 20000 }, features: [] },
  rows = [],
  singles = [];
for (let seed = 0; seed < 24; seed++) {
  const start = performance.now(),
    r = await executeFill(
      {
        ...(seed === 0 ? { snapshot } : {}),
        revision: "actual-reroll",
        mode: "building",
        point: f.point,
        rings: f.rings,
        options: { style: "china", buildingMode: "draw" },
        seed: "subdivision-" + seed,
        diagnostics: true,
      },
      { loadPack: async () => china },
    ),
    row = {
      seed,
      ms: performance.now() - start,
      count: r.buildings.length,
      parts: r.subdivision?.length || 1,
      signature: JSON.stringify(
        r.subdivision?.map((p) =>
          p.ring.map((q) => [Math.round(q.x), Math.round(q.y)]),
        ),
      ),
      sources: [...new Set(r.source.map((s) => s.template))],
    };
  rows.push(row);
  await fs.writeFile(
    path.join(out, "block-" + seed + ".json"),
    JSON.stringify(r),
  );
  console.log(JSON.stringify({ type: "block", ...row }));
}
for (let seed = 0; seed < 16; seed++) {
  const start = performance.now(),
    made = generateSingleBuilding(japan, {
      ...open,
      random: createSeededRandom("open-gap-" + seed),
    }),
    row = {
      seed,
      ms: performance.now() - start,
      area: made && polygonArea(made.ring),
      axis: made && made.angle + made.shape.axis,
      matched: made?.matchedToGap,
      source: made?.source,
    };
  singles.push(row);
  await fs.writeFile(
    path.join(out, "single-" + seed + ".json"),
    JSON.stringify(made),
  );
  console.log(JSON.stringify({ type: "single", ...row }));
}
await fs.writeFile(
  path.join(out, "report.json"),
  JSON.stringify(
    {
      rows,
      singles,
      uniquePartitions: new Set(rows.map((r) => r.signature)).size,
      partCounts: [...new Set(rows.map((r) => r.parts))],
    },
    null,
    2,
  ),
);
