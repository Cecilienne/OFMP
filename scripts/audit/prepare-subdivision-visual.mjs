import fs from "node:fs/promises";
import path from "node:path";
import { webcrypto } from "node:crypto";
import { contains } from "../../src/editor/fill/geometry.js";
import { addGeneratedBuilding } from "../../src/editor/fill/result.js";

globalThis.crypto ??= webcrypto;
const directory = path.resolve(".desktop-test/split-matching-2026-10-28"),
  output = path.join(directory, "visual"),
  source = JSON.parse(await fs.readFile(path.join(directory, "source.ofmp"))),
  fixture = JSON.parse(
    await fs.readFile("tests/fixtures/building/diverse-large-block.json"),
  ),
  audit = JSON.parse(
    await fs.readFile(path.join(directory, "after/report.json")),
  ),
  blockBounds = { minX: 14530, maxX: 14930, minY: 8780, maxY: 9290 },
  openBounds = { minX: 14010, maxX: 14145, minY: 10260, maxY: 10410 },
  cases = [];
await fs.mkdir(output, { recursive: true });
const base = structuredClone(source);
base.features = base.features.filter((f) => {
  if (!f.extensions?.buildingGenerator) return true;
  const points = f.nodes.map((id) => base.nodes[id]),
    center = points.reduce(
      (sum, q) => ({
        x: sum.x + q.x / points.length,
        y: sum.y + q.y / points.length,
      }),
      { x: 0, y: 0 },
    );
  return !contains(fixture.rings, center);
});
const emptyProject = path.join(output, "large-block-empty.ofmp");
await fs.writeFile(emptyProject, JSON.stringify(base));
await fs.writeFile(
  path.join(output, "source-reference.ofmp"),
  JSON.stringify(source),
);
cases.push({
  name: "large-block-before",
  pass: true,
  project: path.join(output, "source-reference.ofmp"),
  bounds: blockBounds,
});
const counts = new Set(),
  selections = [];
for (const row of audit.rows) {
  if (!counts.has(row.parts)) {
    selections.push(row);
    counts.add(row.parts);
  }
  if (selections.length === 4) break;
}
for (const row of selections) {
  const p = structuredClone(base),
    result = JSON.parse(
      await fs.readFile(
        path.join(directory, "after/block-" + row.seed + ".json"),
      ),
    );
  for (let i = 0; i < result.buildings.length; i++)
    addGeneratedBuilding(p, result.buildings[i], result.source[i], result);
  const project = path.join(output, "large-block-seed-" + row.seed + ".ofmp");
  await fs.writeFile(project, JSON.stringify(p));
  cases.push({
    name: "large-block-" + row.parts + "-parts",
    pass: true,
    project,
    bounds: blockBounds,
    count: result.buildings.length,
    kind: result.strategy,
  });
}
for (const seed of [0, 4, 11]) {
  const p = JSON.parse(
      await fs.readFile(path.join(directory, "open-single-source.ofmp")),
    ),
    made = JSON.parse(
      await fs.readFile(path.join(directory, "after/single-" + seed + ".json")),
    );
  addGeneratedBuilding(p, made.ring, made.source, {
    style: "japan",
    seed: "open-gap-" + seed,
    kind: "single",
  });
  const project = path.join(output, "open-gap-seed-" + seed + ".ofmp");
  await fs.writeFile(project, JSON.stringify(p));
  cases.push({
    name: "open-gap-seed-" + seed,
    pass: true,
    project,
    bounds: openBounds,
    count: 1,
    kind: "single",
  });
}
cases.push({
  name: "native-large-block",
  pass: true,
  project: emptyProject,
  bounds: blockBounds,
  fillSettings: {
    ...base.extensions.smartFill,
    mode: "building",
    building: {
      ...base.extensions.smartFill?.building,
      style: "china",
      buildingMode: "block",
      ignoreLowRoads: true,
      excludeLand: false,
      seed: "subdivision-native",
      maxBlockArea: 90000,
    },
  },
  preview: { mode: "building", point: fixture.point },
  commit: true,
  rerolls: 5,
});
await fs.writeFile(
  path.join(output, "cases.json"),
  JSON.stringify(cases, null, 2),
);
console.log(
  JSON.stringify({
    output,
    beforeFeatures: source.features.length,
    retainedFeatures: base.features.length,
    uniquePartitions: audit.uniquePartitions,
    partCounts: audit.partCounts,
    selections: selections.map(({ seed, parts, count }) => ({
      seed,
      parts,
      count,
    })),
    cases: cases.length,
  }),
);
