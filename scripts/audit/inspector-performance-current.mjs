import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { webcrypto } from "node:crypto";
globalThis.crypto ??= webcrypto;
import assert from "node:assert/strict";
import { validateProject } from "../../src/editor/model/model.js";
import { fillSnapshot } from "../../src/editor/fill/snapshot.js";
import { builtUpArea } from "../../src/editor/scatter/built-up.js";
import { area, clip, polygon } from "../../src/editor/fill/geometry.js";
import { nativeGeometryStats } from "../../src/geometry-native/index.mjs";
const folder = ".desktop-test/inspector-performance-2026-11-03",
  sourceURL = pathToFileURL(process.cwd() + "/src/editor/scatter/built-up.js"),
  text = fs
    .readFileSync(folder + "/before/built-up.js", "utf8")
    .replace(
      /from\s+(['"])(\.{1,2}\/[^'"]+)\1/g,
      (_, quote, path) =>
        "from " + quote + new URL(path, sourceURL).href + quote,
    ),
  baseline = await import(
    "data:text/javascript;base64," + Buffer.from(text).toString("base64")
  ),
  p = validateProject(
    JSON.parse(
      fs.readFileSync(".desktop-test/bus-clearance-2026-11-02/source.ofmp"),
    ),
  ),
  snapshot = fillSnapshot(p, 1, 1),
  q = { x: 16088.69, y: 8118.64 },
  rows = [];
for (let run = 0; run < 3; run++) {
  const pair = [];
  let expected;
  for (const [name, fn] of [
    ["before", baseline.builtUpArea],
    ["after", builtUpArea],
  ]) {
    const input = structuredClone(snapshot),
      before = { ...nativeGeometryStats },
      start = performance.now(),
      r = fn(input, q),
      ms = performance.now() - start;
    if (name === "before") expected = r;
    else
      assert.ok(
        area(clip.xor(expected.parts.map(polygon), r.parts.map(polygon))) <
          1e-7,
        "city geometry changed",
      );
    const warm = performance.now();
    for (let j = 0; j < 30; j++) fn(input, q);
    const warmMs = (performance.now() - warm) / 30;
    pair.push({
      name,
      ms,
      warmMs,
      area: r.area,
      parts: r.parts.length,
      calls: nativeGeometryStats.calls - before.calls,
    });
  }
  rows.push(pair);
  console.log(JSON.stringify(pair));
}
fs.writeFileSync(
  folder + "/built-up-comparison.json",
  JSON.stringify(rows, null, 2),
);
