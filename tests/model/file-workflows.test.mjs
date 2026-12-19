import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import fs from "node:fs/promises";
import os from "node:os";
import { webcrypto } from 'node:crypto';
import { createProject, addFeature, validateProject } from '../../src/editor/model/model.js';
import { DEFAULT_SETTINGS, settings } from '../../src/editor/state/settings.js';
globalThis.crypto ??= webcrypto;
const require = createRequire(import.meta.url);
let api;
try {
  api = require("../../electron/file-open.cjs");
} catch {}

test('opening a legacy shortcut file normalizes punctuation and repairs only invalid fields', () => {
  const project = createProject();
  const road = addFeature(project, 'primary', [{ x: 20, y: 20 }, { x: 40, y: 50 }]);
  project.extensions.display.shortcuts = { railwayPlatform: '-', railwayDouble: '=', zoomIn: 'Control++', previousChoice: 'UP', undo: 'ctrl+unknown', draw: '' };
  project.extensions.display.autosaveMinutes = -1;
  project.extensions.display.favorites = ['primary', false];
  project.extensions.display.minZoom = { primary: '11', secondary: 99 };
  road.style = { color: 'broken', widthM: 6 };
  road.display = { minZoom: -4, maxZoom: 22 };
  assert.throws(() => validateProject(structuredClone(project)), /项目设置数值无效/);
  const repairs = [];
  const restored = validateProject(project, { tolerant: true, onRepair: (key) => repairs.push(key) });
  assert.deepEqual(restored.extensions.display.shortcuts, { railwayPlatform: 'minus', railwayDouble: 'equal', zoomIn: 'ctrl+plus', previousChoice: 'arrowup', draw: '' });
  assert.equal(settings(restored).shortcuts.undo, DEFAULT_SETTINGS.shortcuts.undo);
  assert.equal(settings(restored).autosaveMinutes, DEFAULT_SETTINGS.autosaveMinutes);
  assert.deepEqual(restored.extensions.display.favorites, ['primary']);
  assert.deepEqual(restored.extensions.display.minZoom, { primary: 11 });
  assert.equal(road.style.widthM, 6);
  assert.equal(road.style.color, project.styles.primary.color);
  assert.equal(road.display.maxZoom, 22);
  assert.equal(road.display.minZoom, undefined);
  assert.equal(restored.features[0].id, road.id);
  assert.deepEqual(repairs.sort(), ['autosaveMinutes', 'favorites', 'minZoom.secondary', 'shortcuts.undo', `${road.id}.style.color`, `${road.id}.display.minZoom`].sort());
});
test("external project paths accept packaged/dev arguments, spaces and Chinese names without flags or duplicates", () => {
  assert.equal(
    typeof api?.projectPaths,
    "function",
    "EXE command-line projects have no open path",
  );
  const cwd = process.cwd(),
    file = path.join(cwd, "测试 地图.OFMP");
  assert.deepEqual(
    api.projectPaths(
      [
        "OFMP.exe",
        "--flag",
        '"' + file + '"',
        file,
        "--user-data-dir=cache.ofmp",
      ],
      true,
      cwd,
    ),
    [file],
  );
  assert.deepEqual(
    api.projectPaths(["electron", "main.cjs", "example.ofmp"], false, cwd),
    [path.join(cwd, "example.ofmp")],
  );
  assert.deepEqual(api.projectPaths(["OFMP.exe", "other.txt"], true, cwd), []);
});
test("external opens remain queued until the renderer is ready and later requests notify the existing window", () => {
  assert.equal(typeof api?.createOpenQueue, "function");
  let win = null;
  const calls = [];
  const queue = api.createOpenQueue(() => win);
  queue.enqueue(["a.ofmp"]);
  assert.deepEqual(queue.take(), ["a.ofmp"]);
  assert.deepEqual(queue.take(), []);
  queue.enqueue(["b.ofmp"]);
  win = {
    isMinimized: () => true,
    restore: () => calls.push("restore"),
    show: () => calls.push("show"),
    focus: () => calls.push("focus"),
    webContents: {
      send: (name) => calls.push(name),
      isLoadingMainFrame: () => false,
    },
  };
  queue.enqueue(["c.ofmp", "c.ofmp"]);
  assert.deepEqual(queue.take(), ["b.ofmp", "c.ofmp"]);
  assert.ok(calls.includes("external-projects"));
});
test('planet edit recovery preserves the parent checkpoint and restores the committed world on restart', async () => {
  const { createStorage } = require('../../electron/storage.cjs');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'ofmp-planet-edit-'));
  try {
    const recovery = path.join(directory, 'recovery');
    const projectFile = path.join(directory, 'world.ofmp');
    const parent = createProject(), local = createProject();
    const storage = createStorage(recovery);
    await storage.saveProject(JSON.stringify(parent), projectFile);
    const view = { x: 3, y: 4, w: 120, h: 80 };
    const draft = { ...parent, name: '待回写的星球' };
    await storage.checkpointPlanetEdit({ parent: JSON.stringify(draft), local: JSON.stringify(local), localId: local.id, view });
    const reopened = createStorage(recovery);
    assert.deepEqual(await reopened.planetEditState(), { parentId: parent.id, localId: local.id, done: false, view });
    assert.equal(JSON.parse((await reopened.recoverProject(parent.id, true)).data).name, draft.name);
    assert.equal(JSON.parse((await reopened.recoverProject(local.id, true)).data).id, local.id);
    assert.equal(JSON.parse(await fs.readFile(projectFile, 'utf8')).name, parent.name);
    await reopened.checkpointPlanetEdit({ parent: JSON.stringify({ ...draft, name: '已回写' }), localId: local.id });
    assert.equal((await reopened.planetEditState()).done, true);
    assert.equal(JSON.parse((await reopened.recoverProject(parent.id, true)).data).name, '已回写');
    assert.equal(await reopened.recoverProject('../elsewhere'), null);
    await reopened.forgetPlanetEdit();
    assert.equal(await reopened.planetEditState(), null);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('saving and autosaving a planet use the actual file stem, including after Save As', async () => {
  const { createStorage } = require('../../electron/storage.cjs');
  const { createPlanet } = await import('../../src/planet/project.js');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'ofmp-planet-name-'));
  try {
    const storage = createStorage(path.join(directory, 'recovery'));
    const original = path.join(directory, '第一份地图.ofmp'), renamed = path.join(directory, '第二份地图.ofmp');
    const atlas = createPlanet({ name: '新星球' });
    const data = JSON.stringify(atlas);
    await storage.saveProject(data, original);
    await storage.saveProject(data, renamed);
    assert.equal(await storage.projectPath(atlas.id), renamed);
    await storage.autosave(data);
    for (const [file, expected] of [[original, '第一份地图'], [renamed, '第二份地图']]) {
      const saved = JSON.parse(await fs.readFile(file, 'utf8'));
      assert.equal(saved.name, expected);
      assert.deepEqual(saved.extensions.planetAtlas, atlas.extensions.planetAtlas);
    }
    assert.equal(JSON.parse((await storage.recoverProject(atlas.id, true)).data).name, '第二份地图');
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("large planet archive parsing and portable save preserve deferred properties and UTF-8", async () => {
  const { createPlanetArchive, readAtlasJSON, unpackLargeProject, writePortableProject } =
    require("../../electron/planet-archive.cjs");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ofmp-archive-"));
  try {
    const file = path.join(dir, "原始.ofmp"), output = path.join(dir, "另存.ofmp");
    const original = { id: "test", format: "ofmp", name: "地球", nodes: {}, features: [],
      coordinateSystem: { type: "planet" }, extensions: { planetAtlas: { nodes: { a: [3, 4] },
        features: { "站点": { properties: { name: "雪", ref: "国".repeat(4800), note: '"\晚'.repeat(2000) } } },
        nativeNodes: { a: ["frame", 3.00001, 4] },
      } } };
    const feature = original.extensions.planetAtlas.features["站点"];
    const size = 8 * 1024 * 1024;
    // Force a JSON escape to straddle the disk buffer boundary.
    const prefixSize = Buffer.byteLength(JSON.stringify(original).split('"note":"')[0] + '"note":"');
    feature.properties.note = "x".repeat(size - prefixSize - 1) + feature.properties.note;
    await fs.writeFile(file, JSON.stringify(original));
    const id = "01334567-0123-4123-8123-0123456789ab";
    const result = await unpackLargeProject(file, dir, id);
    assert.equal(result.spilled, 1);
    const compact = JSON.parse(result.data);
    const props = compact.extensions.planetAtlas.features["站点"];
    assert.equal(props.properties.note, undefined);
    assert.equal(props.properties.ref, feature.properties.ref);
    const [restored] = createPlanetArchive(dir).readProperties(id, [props.__ofmpArchiveProperties]);
    assert.equal(restored.note, feature.properties.note);
    props.properties.name = "雨";
    await writePortableProject(JSON.stringify(compact), output, dir);
    feature.properties.name = "雨";
    assert.deepEqual(JSON.parse(await fs.readFile(output, "utf8")), original);
    await fs.writeFile(file, JSON.stringify(original).replace('"nodes":{"a":[3,4]}', '"nodes":{"a":[3,4],}'));
    await assert.rejects(readAtlasJSON(file, (_table, value) => value), /星球数据记录无效/);
  } finally {
    for (const name of await fs.readdir(dir)) await fs.unlink(path.join(dir, name));
    await fs.rmdir(dir);
  }
});
