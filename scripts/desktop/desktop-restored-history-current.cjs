const { app, ipcMain } = require("electron"),
  fs = require("node:fs/promises"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const { createVersions } = require("../../electron/versions.cjs"),
  { createNativeInput } = require("../helpers/desktop-native-input.cjs"),
  root = require("../helpers/project-root.cjs");
const output = path.join(
  root,
  ".desktop-test/engineering-recovery-2026-10-29/history-native-" + Date.now(),
);
app.setPath("userData", path.join(output, "profile"));
const timer = setTimeout(() => app.exit(2), 180000);
app.on("browser-window-created", (_, win) =>
  win.webContents.once("did-finish-load", async () => {
    const wc = win.webContents,
      input = await createNativeInput(wc),
      run = (code) => wc.executeJavaScript(code),
      wait = (ms = 250) => new Promise((r) => setTimeout(r, ms));
    const click = async (selector) => {
      const p = await run(
        `(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
      );
      await input.click(p);
      await wait();
    };
    try {
      await fs.mkdir(output, { recursive: true });
      win.setSize(1500, 1000);
      wc.focus();
      await wait(600);
      // Read the real recovered history; every write and autosave remains in the
      // isolated test profile. No user history method that mutates data is called.
      const stored = createVersions(
        "C:/Users/18169/AppData/Roaming/ofmp/versions",
      );
      for (const name of ["history-load", "history-read"])
        ipcMain.removeHandler(name);
      ipcMain.removeHandler("history-save");
  ipcMain.handle("history-save", () => null); // This script only verifies reads and native undo/redo.
  const id = "f5b70036-3a4e-4943-8501-302c9162985b",
        history = await stored.loadHistory(id, true);
      ipcMain.handle("history-load", (_, key, lazy) =>
        key === id ? history : stored.loadHistory(key, lazy),
      );
      ipcMain.handle("history-read", (_, key, state, known) =>
        stored.readHistoryState(key, state, known),
      );
      const { HistoryCodec } = await import(
          require("node:url").pathToFileURL(
            path.join(root, "src/editor/state/history-codec.js"),
          )
        ),
        codec = new HistoryCodec();
      codec.import(history.assets);
      const current = codec.restore(history.current),
        priorRaw = await stored.readHistoryState(id, history.past.at(-1));
      codec.import(priorRaw.assets);
      const prior = codec.restore(priorRaw.data);
      await run(`__ofmpLoadProjectForTest(${JSON.stringify(current)})`);
      assert.equal(
        (await run("__ofmpMemoryDebug()")).historyEntries,
        history.past.length,
        "opening compact history omitted existing undo states",
      );
      let saved = null;
      ipcMain.removeHandler("save-project");
      ipcMain.handle("save-project", (_, request) => {
        saved = JSON.parse(request.data);
        return false;
      });
      const capture = async () => {
        saved = null;
        await input.keyDown("Control");
        await input.key("s");
        await input.keyUp("Control");
        for (let i = 0; i < 200 && !saved; i++) await wait(25);
        assert.ok(saved, "native save did not supply project state");
        return saved;
      };
      const step = async (selector) => {
        const rev = (await run("__ofmpMemoryDebug()")).revision;
        await click(selector);
        for (let i = 0; i < 200; i++) {
          if ((await run("__ofmpMemoryDebug()")).revision > rev) return;
          await wait(25);
        }
        throw Error("native history step did not finish");
      };
      await step("#undo");
      const before = await capture();
      assert.deepEqual(
        before.nodes,
        prior.nodes,
        "undo did not restore the persisted node blocks",
      );
      assert.deepEqual(
        before.extensions.engineeringGuides,
        prior.extensions.engineeringGuides,
      );
      await step("#redo");
      const after = await capture();
      assert.deepEqual(
        after.nodes,
        current.nodes,
        "redo did not restore current geometry",
      );
      assert.deepEqual(
        after.extensions.engineeringGuides,
        current.extensions.engineeringGuides,
      );
      const result = {
        pass: true,
        historyEntries: history.past.length,
        featureCount: current.features.length,
        nodeCount: Object.keys(current.nodes).length,
        undoRedoNodesAndGuidesExact: true,
        userProfileReadOnly: true,
      };
      await fs.writeFile(
        path.join(output, "result.json"),
        JSON.stringify(result, null, 2),
      );
      console.log(JSON.stringify({ output, ...result }));
      clearTimeout(timer);
      app.exit(0);
    } catch (e) {
      console.error(e.stack);
      clearTimeout(timer);
      app.exit(1);
    }
  }),
);
require("../../electron/main.cjs");
