import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { webcrypto } from "node:crypto";
globalThis.crypto ??= webcrypto;
const require = createRequire(import.meta.url),
  { createVersions } = require("../../electron/versions.cjs"),
  {
    auditHistoryCollection,
    collectHistory,
    prepareHistoryCollection,
  } = require("../../electron/history-maintenance.cjs");
const base = path.resolve(
  ".desktop-test/engineering-recovery-2026-10-29/collection-tests",
);
await fs.mkdir(base, { recursive: true });
test("lazy history and collection retain compact node blocks and long chains used by large maps", async () => {
  const { HistoryCodec } =
      await import("../../src/editor/state/history-codec.js"),
    root = await fs.mkdtemp(path.join(base, "compact-")),
    id = "compact-map",
    v = createVersions(root),
    codec = new HistoryCodec(),
    project = {
      id,
      format: "ofmp",
      nodes: Object.fromEntries(
        Array.from({ length: 3000 }, (_, i) => ["n" + i, { x: i, y: i % 37 }]),
      ),
      features: [
        {
          id: "line",
          geometry: "line",
          category: "primary",
          nodes: Array.from({ length: 3000 }, (_, i) => "n" + i),
          style: {},
        },
      ],
      references: [],
      relations: [],
      styles: {},
      defaults: {},
      extensions: {},
    },
    current = codec.capture(project),
    assets = Object.fromEntries(codec.assets);
  assert.match(current, /__ofmp_node_blocks/);
  assert.match(current, /__ofmp_chain/);
  await v.saveHistory({ id, current, past: [], future: [], assets });
  for (const kind of ["states", "blobs"])
    for (const name of await fs.readdir(path.join(root, id, kind)))
      await fs.utimes(
        path.join(root, id, kind, name),
        new Date("2020-01-01"),
        new Date("2020-01-01"),
      );
  const loaded = await createVersions(root).loadHistory(id, true),
    reader = new HistoryCodec();
  reader.import(loaded.assets);
  assert.deepEqual(
    reader.restore(loaded.current).nodes,
    project.nodes,
    "lazy reload omitted compact geometry",
  );
  assert.deepEqual(
    reader.restore(loaded.current).features[0].nodes,
    project.features[0].nodes,
  );
  const plan = await auditHistoryCollection(root, id);
  assert.equal(
    plan.candidates.length,
    0,
    "reachable node data marked as garbage",
  );
  await collectHistory(root, id);
  const again = await createVersions(root).loadHistory(id, true),
    fresh = new HistoryCodec();
  fresh.import(again.assets);
  assert.equal(Object.keys(fresh.restore(again.current).nodes).length, 3000);
});
async function fixture() {
  const root = await fs.mkdtemp(path.join(base, "run-")),
    id = "protected-project",
    v = createVersions(root),
    data = (n) =>
      JSON.stringify({
        format: "ofmp",
        id,
        nodes: {},
        features: [],
        name: "map" + n,
        extensions: {
          engineeringGuides: {
            road: [
              {
                id: "guide" + n,
                type: "line",
                a: { x: n, y: 0 },
                b: { x: n + 50, y: 50 },
              },
            ],
            rail: [],
          },
          asset: { __ofmp_asset: "asset-" + n },
        },
      });
  for (let n = 0; n < 6; n++) {
    await v.saveHistory({
      id,
      current: data(n),
      past: n ? [data(n - 1)] : [],
      future: n === 5 ? [data(3)] : [],
      assets: { ["asset-" + n]: "bytes" + n + "x".repeat(3000) },
    });
    if (n === 0) await v.createSnapshot(id, "keep", data(0));
  }
  for (const kind of ["states", "blobs"])
    for (const name of await fs.readdir(path.join(root, id, kind)))
      await fs.utimes(
        path.join(root, id, kind, name),
        new Date("2020-01-01"),
        new Date("2020-01-01"),
      );
  return { root, id, v, data };
}
test("collection preserves current undo redo snapshots and their engineering guides and assets", async () => {
  const { root, id, data } = await fixture(),
    plan = await auditHistoryCollection(root, id);
  assert.equal(plan.live.states, 4);
  assert.equal(plan.live.assets, 4);
  assert.equal(plan.candidates.length, 4);
  const result = await collectHistory(root, id);
  assert.equal(result.deletedFiles, 4);
  assert.ok(result.deletedBytes > 0);
  const v = createVersions(root),
    loaded = await v.loadHistory(id);
  assert.equal(loaded.current, data(5));
  assert.deepEqual(loaded.past, [data(4)]);
  assert.deepEqual(loaded.future, [data(3)]);
  const snapshot = (await v.listSnapshots(id))[0];
  assert.equal((await v.readSnapshot(id, snapshot.id)).data, data(0));
  assert.equal(Object.keys(loaded.assets).length, 4);
});
test("a recent orphan state protects its old indirect asset as well as its own state file", async () => {
  const { root, id } = await fixture();
  const plan = await auditHistoryCollection(root, id),
    state = plan.candidates.find((f) => f.kind === "states");
  await fs.utimes(state.file, new Date(), new Date());
  const recent = await auditHistoryCollection(root, id);
  assert.equal(recent.live.states, 5);
  assert.equal(recent.live.assets, 5);
  assert.equal(recent.candidates.length, 2);
  await collectHistory(root, id);
  await fs.access(state.file);
});
test("missing assets, truncated state data and damaged indexes abort without deleting anything", async () => {
  for (const scenario of ["missing-asset", "truncated-current", "bad-index"]) {
    const { root, id } = await fixture(),
      folder = path.join(root, id),
      manifest = JSON.parse(
        await fs.readFile(path.join(folder, "history.json")),
      );
    if (scenario === "missing-asset")
      await fs.writeFile(path.join(folder, "assets.json"), "{}");
    if (scenario === "bad-index")
      await fs.writeFile(path.join(folder, "history.json"), "{");
    if (scenario === "truncated-current")
      await fs.writeFile(
        path.join(folder, "states", manifest.current + ".gz"),
        Buffer.from([31, 139, 8]),
      );
    const before = await fs.readdir(path.join(folder, "blobs"));
    await assert.rejects(collectHistory(root, id));
    assert.deepEqual(await fs.readdir(path.join(folder, "blobs")), before);
  }
});
test("a manifest changed after the audit prevents collection", async () => {
  const { root, id } = await fixture(),
    folder = path.join(root, id),
    before = await fs.readdir(path.join(folder, "states"));
  await assert.rejects(
    collectHistory(root, id, {
      beforeCommit: () => fs.appendFile(path.join(folder, "history.json"), " "),
    }),
    /改变/,
  );
  assert.deepEqual(await fs.readdir(path.join(folder, "states")), before);
});
test("bounded batches preserve live data and another project is never touched", async () => {
  const { root, id } = await fixture(),
    other = path.join(root, "another-project");
  await fs.mkdir(other);
  await fs.writeFile(path.join(other, "keep"), "preserved");
  const result = await collectHistory(root, id, { maxFiles: 1 });
  assert.equal(result.deletedFiles, 1);
  assert.equal(result.remainingCandidates, 3);
  assert.equal(
    await fs.readFile(path.join(other, "keep"), "utf8"),
    "preserved",
  );
  assert.equal((await createVersions(root).loadHistory(id)).past.length, 1);
  await assert.rejects(collectHistory(root, "../another-project"));
});
test("in-session compact assets are retained until the codec can no longer reuse their IDs", async () => {
  const { root, id, v } = await fixture();
  const result = await v.maintainHistory(id);
  assert.equal(Object.keys(result.assets).length, 6);
  assert.equal((await v.loadHistory(id)).current.includes("guide5"), true);
});
test("off-thread preparation can commit, and an ENOSPC during index publication deletes nothing", async () => {
  const { root, id } = await fixture(),
    plan = await prepareHistoryCollection(root, id, { background: true });
  const result = await collectHistory(root, id, {
    preparedPlan: plan,
    maxFiles: 1,
  });
  assert.equal(result.deletedFiles, 1);
  const second = await fixture(),
    folder = path.join(second.root, second.id),
    before = await fs.readdir(path.join(folder, "blobs")),
    index = await fs.readFile(path.join(folder, "assets.json"), "utf8");
  const source = await fs.readFile(
      new URL("../../electron/history-maintenance.cjs", import.meta.url),
      "utf8",
    ),
    module = { exports: {} };
  new Function("require", "module", "exports", "__filename", source)(
    (name) =>
      name === "./storage.cjs"
        ? {
            atomicWrite: async () => {
              throw Object.assign(Error("disk full"), { code: "ENOSPC" });
            },
          }
        : name === "./history-assets.cjs"
          ? require("../../electron/history-assets.cjs")
          : require(name),
    module,
    module.exports,
    path.resolve("electron/history-maintenance.cjs"),
  );
  await assert.rejects(module.exports.collectHistory(second.root, second.id), {
    code: "ENOSPC",
  });
  assert.deepEqual(await fs.readdir(path.join(folder, "blobs")), before);
  assert.equal(
    await fs.readFile(path.join(folder, "assets.json"), "utf8"),
    index,
  );
});
