import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";
import { spawnSync } from "node:child_process";
const directory = path.resolve(".desktop-test/split-matching-2026-10-28"),
  f = JSON.parse(
    await fs.readFile("tests/fixtures/building/diverse-large-block.json"),
  ),
  project = JSON.parse(await fs.readFile(path.join(directory, "source.ofmp"))),
  base = [
    ...new Set(
      project.features
        .filter(
          (feature) =>
            feature.extensions?.buildingGenerator?.sourceStyle === "china",
        )
        .map(
          (feature) => feature.extensions.buildingGenerator.sourceTemplateIndex,
        ),
    ),
  ],
  bytes = await fs.readFile("src/building/runtime-data/china/templates-v1.json.gz"),
  reports = [];
const requested = process.argv[2];
if (!requested) {
  for (const name of ["before", "after"]) {
    const result = spawnSync(process.execPath, [process.argv[1], name], {
      stdio: "inherit",
      windowsHide: true,
    });
    if (result.status) process.exit(result.status);
  }
  const result = await Promise.all(
    ["before", "after"].map((name) =>
      fs
        .readFile(path.join(directory, "reroll-" + name + ".json"), "utf8")
        .then(JSON.parse),
    ),
  );
  await fs.writeFile(
    path.join(directory, "reroll-performance.json"),
    JSON.stringify(result, null, 2),
  );
  process.exit(0);
}
for (const name of [requested]) {
  const root =
      name === "before" ? path.join(directory, "baseline") : process.cwd(),
    { executeFill } = await import(
      pathToFileURL(path.join(root, "src/editor/fill/worker.js"))
    ),
    { preparePack } = await import(
      pathToFileURL(path.join(root, "src/building/src/ofmp-generator.mjs"))
    ),
    pack = preparePack(JSON.parse(gunzipSync(bytes))),
    times = [];
  let previous = [];
  for (let seed = 0; seed < 20; seed++) {
    const start = performance.now(),
      result = await executeFill(
        {
          ...(seed === 0
            ? {
                snapshot: {
                  extent: { width: 20000, height: 20000 },
                  features: [],
                },
              }
            : {}),
          revision: "reroll-time-" + name,
          mode: "building",
          point: f.point,
          rings: f.rings,
          seed: "subdivision-" + seed,
          options: { style: "china", buildingMode: "draw" },
          usedTemplateIndexes: [...new Set([...base, ...previous])],
        },
        { loadPack: async () => pack },
      );
    times.push(performance.now() - start);
    previous = result.source.map((s) => s.template);
  }
  const warm = times.slice(1).sort((a, b) => a - b),
    report = {
      name,
      existingUsed: base.length,
      first: times[0],
      p50: warm[Math.floor(warm.length * 0.5)],
      p95: warm[Math.floor(warm.length * 0.95)],
      times,
    };
  reports.push(report);
  console.log(JSON.stringify(report));
  await fs.writeFile(
    path.join(directory, "reroll-" + name + ".json"),
    JSON.stringify(report, null, 2),
  );
}
