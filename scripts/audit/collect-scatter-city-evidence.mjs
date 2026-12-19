import fs from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";

// Supply completed, isolated native runs; never copy or modify the live map.
const [cityRun, styleRun, rejectedImage] = process.argv.slice(2);
assert.ok(cityRun && styleRun && rejectedImage, "Provide two native result folders and the rejected screenshot");
const directory = ".workspace-artifacts/audit-evidence/scatter-city-2026-10-31";
await fs.mkdir(directory, { recursive: true });
const read = async (file) => JSON.parse(await fs.readFile(file, "utf8"));
const copy = async (from, name = path.basename(from)) =>
  fs.copyFile(from, path.join(directory, name));
const hash = (data) => createHash("sha256").update(data).digest("hex");
const city = await read(path.join(cityRun, "results.json"));
const styles = await read(path.join(styleRun, "results.json"));
for (const result of [city, styles]) {
  assert.ok(result.results.every((r) => r.pass));
  assert.equal(result.errors.length, 0);
}
const full = await fs.readFile(".desktop-test/scatter-row-full-delivery.log", "utf8");
const testCount = (field) => Number(full.match(new RegExp("^# " + field + " (\\d+)$", "m"))?.[1]);
assert.equal(testCount("fail"), 0);
assert.ok(testCount("tests") > 4100);
const resources = await read(".desktop-test/scatter-row-resources-verify-final.log");
assert.equal(resources.mismatch.length, 0);
const exe = await fs.readFile(".desktop-test/scatter-row-exe-final.log", "utf8");
for (const marker of ["PACKAGED_INITIAL_FILE_PASS", "PACKAGED_SECOND_FILE_PASS", "PACKAGED_EXE_PASS"])
  assert.ok(exe.includes(marker), marker);
const context = await read("src/editor/scatter/context-profiles.json");
const frontage = await read("src/editor/scatter/frontage-profiles.json");
const sourceChecks = [];
for (const source of [...context.sources, ...context.hostSources]) {
  const base = source.site.startsWith("mall-")
    ? ".desktop-test/scatter-hosts-2026-10-31/raw"
    : ".desktop-test/scatter-osm-2026-10-31";
  const actual = hash(gunzipSync(await fs.readFile(path.join(base, source.site + ".xml.gz"))));
  assert.equal(actual, source.sha256, source.site);
  sourceChecks.push({ site: source.site, url: source.url, sha256: actual });
}
for (const name of [
  "city-mall-mixed-detail.png", "city-shopfront-row-detail.png", "city-bus-curb-detail.png",
  "city-restaurant-preview.png", "range-and-facility-controls.png", "built-area-preview.png",
  "already-scattered-excluded.png", "another-type-still-available.png",
  "signals-oneway-T.png", "signals-two-way-T.png", "bus-pair-created.png",
]) await copy(path.join(cityRun, name));
for (const name of ["area-symbols-osm.png", "area-symbols-gray.png", "area-symbols-dark.png"])
  await copy(path.join(styleRun, name));
await copy(rejectedImage, "rejected-roof-cluster.png");
await copy(path.join(cityRun, "results.json"), "city-native-results.json");
await copy(path.join(styleRun, "results.json"), "three-style-native-results.json");
for (const [source, name] of [
  [".desktop-test/scatter-frontages-2026-10-31/actual-osm-shop-layouts.png"],
  [".desktop-test/scatter-frontages-2026-10-31/validation.json", "frontage-validation.json"],
  [".desktop-test/scatter-context-2026-10-31/validation.json", "source-validation.json"],
  [".desktop-test/scatter-city-2026-10-31/bus-validation.json"],
  [".desktop-test/scatter-city-2026-10-31/bus-geometry-verification.json"],
  [".desktop-test/scatter-city-2026-10-31/host-detail-validation.json"],
  [".desktop-test/scatter-city-2026-10-31/host-city-geometry-verification.json"],
  [".desktop-test/scatter-city-2026-10-31/host-mall-before-after.png"],
  [".desktop-test/scatter-row-full-delivery.log", "full-tests.log"],
  [".desktop-test/scatter-row-feedback-test.log", "feedback-regression.log"],
  [".desktop-test/scatter-row-exe-final.log", "packaged-exe.log"],
  [".desktop-test/scatter-row-packaged-final.log", "city-native.log"],
  [".desktop-test/scatter-row-packaged-regression-final.log", "three-style-native.log"],
  [".desktop-test/scatter-row-resources-verify-final.log", "resources.json"],
]) await copy(source, name);
const accepted = await read(".desktop-test/scatter-city-2026-10-31/city-validation-accepted.json");
const verification = {
  createdUTC: new Date().toISOString(),
  rejectedVersions: ["independent source-point transfer", "whole roof-cluster transfer"],
  currentModel: "target-derived accessible frontage strips with observed metric modules",
  visualScope: "The exact reported building, ordinary shopfront rows, bus passenger curbs, and three preset area-icon scenes were inspected. This is not a claim to reconstruct an unknown indoor floor plan.",
  mapHandling: "Original map read only; native runs use an isolated profile and a copied project with a fresh UUID.",
  sourceCopySHA256: accepted.sourceSHA256,
  builtAreaM2: accepted.region.area,
  builtParts: accepted.region.parts.length,
  tests: Object.fromEntries(["tests", "pass", "fail", "skipped"].map((k) => [k, testCount(k)])),
  native: { cityRun, cityGroups: city.results.length, styleRun, styleGroups: styles.results.length, errors: [] },
  executable: { initialFile: true, secondInstanceFile: true, smoke: true },
  resources: { files: resources.files, mismatch: resources.mismatch },
  data: { completeHosts: context.hosts.length, excludedPartial: context.excludedPartialHosts, duplicateHostsMerged: context.mergedDuplicateHosts, modules: frontage.frontRows.length, units: frontage.frontRows.reduce((n, row) => n + row.units.length, 0), depthP90M: frontage.frontDepth90, spacingMedianM: frontage.frontageSpacing },
  sourceChecks,
};
await fs.writeFile(path.join(directory, "verification.json"), JSON.stringify(verification, null, 2) + "\n");
console.log(JSON.stringify({ directory, tests: verification.tests, nativeGroups: city.results.length + styles.results.length, sourcesVerified: sourceChecks.length }));
