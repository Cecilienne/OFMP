import fs from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  BASE_CATEGORIES,
  COMMON_TYPES,
} from "../../src/editor/model/catalog.js";
const file = path.resolve(process.argv[2] || "");
assert.ok(
  file.endsWith(".ofmp"),
  "Provide the explicitly requested .ofmp file",
);
const directory = path.resolve(".desktop-test/editor-round-2026-10-31");
await fs.mkdir(directory, { recursive: true });
const bytes = await fs.readFile(file),
  hash = (data) => createHash("sha256").update(data).digest("hex"),
  before = JSON.parse(bytes),
  after = structuredClone(before),
  facilities = BASE_CATEGORIES.filter((c) => c.group === "设施").map(
    (c) => c.id,
  ),
  builtins = new Set(facilities),
  oldOrder = after.extensions?.layerOrder?.["设施"] || [],
  oldFavorites = after.extensions?.display?.favorites || [...COMMON_TYPES];
after.extensions ??= {};
after.extensions.layerOrder ??= {};
after.extensions.display ??= {};
after.extensions.layerOrder["设施"] = [
  ...facilities,
  ...oldOrder.filter((id) => !builtins.has(id)),
];
after.extensions.display.favorites = [
  ...new Set([
    ...oldFavorites.filter((id) => !builtins.has(id)),
    ...facilities.filter((id) => COMMON_TYPES.has(id)),
  ]),
];
// Objects, geometry, references and all styles remain byte-equivalent values.
for (const key of [
  "features",
  "nodes",
  "references",
  "relations",
  "styles",
  "defaults",
])
  assert.deepEqual(after[key], before[key], key);
const backup = path.join(
  directory,
  "map-before-facility-order-" + Date.now() + ".ofmp",
);
await fs.writeFile(backup, bytes, { flag: "wx" });
assert.equal(
  hash(await fs.readFile(file)),
  hash(bytes),
  "The map changed during preparation; retry against the latest saved copy",
);
const pending = file + ".catalog-update-" + Date.now() + ".tmp";
await fs.writeFile(pending, JSON.stringify(after, null, 2) + "\n", {
  flag: "wx",
});
assert.equal(
  hash(await fs.readFile(file)),
  hash(bytes),
  "The map changed before replacement; original retained",
);
await fs.rename(pending, file);
const record = {
  file,
  backup,
  sourceSHA256: hash(bytes),
  savedSHA256: hash(await fs.readFile(file)),
  features: before.features.length,
  nodes: Object.keys(before.nodes).length,
  facilityOrder: after.extensions.layerOrder["设施"],
  facilityFavorites: facilities.filter((id) => COMMON_TYPES.has(id)),
};
await fs.writeFile(
  path.join(directory, "facility-catalog-sync.json"),
  JSON.stringify(record, null, 2) + "\n",
);
console.log(
  JSON.stringify({
    file,
    backup,
    features: record.features,
    facilities: facilities.length,
    favorites: record.facilityFavorites.length,
  }),
);
