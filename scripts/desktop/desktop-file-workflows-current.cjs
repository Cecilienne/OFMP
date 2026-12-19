const { app, dialog } = require("electron"),
  fs = require("node:fs/promises"),
  path = require("node:path"),
  assert = require("node:assert/strict"),
  { spawn } = require("node:child_process");
const root = require("../helpers/project-root.cjs"),
  child = process.argv.includes("--child"),
  out =
    process.env.OFMP_FILE_AUDIT_DIR ||
    path.join(root, ".desktop-test/refinements-2026-10-28/files-" + Date.now());
app.setPath("userData", path.join(out, "profile"));
if (child) {
  console.log(
    "CHILD",
    JSON.stringify({ argv: process.argv, out, exec: process.execPath }),
  );
  require("../../electron/main.cjs");
} else {
  process.env.OFMP_FILE_AUDIT_DIR = out;
  app.on("second-instance", (_, argv) =>
    console.log("SECOND_INSTANCE", JSON.stringify(argv)),
  );
  let openResult = { canceled: true },
    saveResult = { canceled: true };
  dialog.showOpenDialog = async () => openResult;
  dialog.showSaveDialog = async () => saveResult;
  const timer = setTimeout(() => app.exit(2), 180000);
  app.on("browser-window-created", (_, win) =>
    win.webContents.once("did-finish-load", async () => {
      const run = (s) => win.webContents.executeJavaScript(s),
        wait = (ms) => new Promise((r) => setTimeout(r, ms)),
        rows = [];
      const until = async (s) => {
        for (let i = 0; i < 400; i++) {
          if (await run(s)) return;
          await wait(40);
        }
        throw Error("timeout " + s);
      };
      const check = async (name, fn) => {
        try {
          await fn();
          rows.push({ name, pass: true });
        } catch (e) {
          rows.push({ name, pass: false, error: e.stack });
        }
        console.log(JSON.stringify(rows.at(-1)));
        await fs.writeFile(
          path.join(out, "results.json"),
          JSON.stringify(rows, null, 2),
        );
      };
      try {
        await fs.mkdir(out, { recursive: true });
        await until('typeof window.__ofmpLoadProjectForTest==="function"');
        const a = JSON.parse(
            await fs.readFile(
              path.join(
                root,
                ".desktop-test/refinements-2026-10-28/文件 打开.ofmp",
              ),
            ),
          ),
          b = structuredClone(a);
        b.id = "external-second-" + Date.now();
        b.name = "第二个 中文文件";
        const first = path.join(out, "第一个 文件.ofmp"),
          second = path.join(out, "第二个 文件.ofmp"),
          saved = path.join(out, "另存为 文件.ofmp"),
          bad = path.join(out, "损坏.ofmp");
        await fs.writeFile(first, JSON.stringify(a));
        await fs.writeFile(second, JSON.stringify(b));
        await fs.writeFile(bad, '{"format":"ofmp","features":');
        await check(
          "open dialog cancellation leaves the current project intact",
          async () => {
            const before = await run(
              'document.getElementById("projectName").value',
            );
            await run('document.getElementById("open").onclick()');
            assert.equal(
              await run('document.getElementById("projectName").value'),
              before,
            );
          },
        );
        await check(
          "Unicode file opens and Save preserves its own path",
          async () => {
            openResult = { canceled: false, filePaths: [first] };
            await run('document.getElementById("open").onclick()');
            await until(
              'document.getElementById("projectName").value===' +
                JSON.stringify(a.name),
            );
            assert.equal(
              await run(
                'desktop.saveProject("cancel.ofmp",' +
                  JSON.stringify(JSON.stringify(a)) +
                  ",true)",
              ),
              null,
            );
            const written = await run(
              'desktop.saveProject("x.ofmp",' +
                JSON.stringify(JSON.stringify({ ...a, name: "原文件保存" })) +
                ",false)",
            );
            assert.equal(written, first);
            assert.equal(
              JSON.parse(await fs.readFile(first)).name,
              "原文件保存",
            );
          },
        );
        await check(
          "corrupt and missing files preserve current data and do not enter recent files",
          async () => {
            const before = await run(
              'document.getElementById("projectName").value',
            );
            for (const file of [bad, path.join(out, "missing.ofmp")]) {
              openResult = { canceled: false, filePaths: [file] };
              await run('document.getElementById("open").onclick()');
              assert.equal(
                await run('document.getElementById("projectName").value'),
                before,
              );
            }
            const recent = await run("desktop.recentFiles()");
            assert.ok(
              !recent.some(
                (r) => r.path === bad || r.path.endsWith("missing.ofmp"),
              ),
            );
          },
        );
        await check(
          "Save As redirects later saves and leaves the previous file untouched",
          async () => {
            saveResult = { canceled: false, filePath: saved };
            assert.equal(
              await run(
                'desktop.saveProject("x.ofmp",' +
                  JSON.stringify(JSON.stringify({ ...a, name: "另存为" })) +
                  ",true)",
              ),
              saved,
            );
            assert.equal(
              await run(
                'desktop.saveProject("x.ofmp",' +
                  JSON.stringify(JSON.stringify({ ...a, name: "继续保存" })) +
                  ",false)",
              ),
              saved,
            );
            assert.equal(
              JSON.parse(await fs.readFile(first)).name,
              "原文件保存",
            );
            assert.equal(JSON.parse(await fs.readFile(saved)).name, "继续保存");
          },
        );
        await check(
          "a second process sends the file to the existing window",
          async () => {
            await run("void(window.confirm=()=>true)");
            const proc = spawn(
              process.execPath,
              ["--no-sandbox", "--disable-gpu", __filename, "--child", second],
              {
                env: Object.fromEntries(
                  Object.entries(process.env).filter(
                    ([k]) => k !== "ELECTRON_RUN_AS_NODE",
                  ),
                ),
                windowsHide: true,
                stdio: ["ignore", "pipe", "pipe"],
              },
            );
            proc.stdout.on("data", (s) => console.log("child out", String(s)));
            proc.stderr.on("data", (s) => console.log("child err", String(s)));
            proc.on("exit", (code) => console.log("CHILD_EXIT", code));
            await until(
              'document.getElementById("projectName").value===' +
                JSON.stringify(b.name),
            );
            if (proc.exitCode === null)
              await new Promise((resolve) => proc.once("exit", resolve));
            const recent = await run("desktop.recentFiles()");
            assert.ok(recent.some((r) => r.path === second));
          },
        );
        await check(
          "cancelling a dirty-project replacement does not bind the rejected file",
          async () => {
            await run(
              'document.getElementById("projectName").value="保留更改";document.getElementById("projectName").dispatchEvent(new Event("change"));window.confirm=()=>false;true',
            );
            openResult = { canceled: false, filePaths: [first] };
            await run('document.getElementById("open").onclick()');
            assert.equal(
              await run('document.getElementById("projectName").value'),
              "保留更改",
            );
            assert.equal(
              await run(
                'desktop.saveProject("x.ofmp",' +
                  JSON.stringify(
                    JSON.stringify({ ...b, name: "确认仍是第二个文件" }),
                  ) +
                  ",false)",
              ),
              second,
            );
            assert.equal(
              JSON.parse(await fs.readFile(first)).name,
              "原文件保存",
            );
          },
        );

        await check(
          "browser file input also respects cancelling an unsaved replacement",
          async () => {
            await run(
              'document.getElementById("fileOpen").onchange({target:{files:[new File([' +
                JSON.stringify(JSON.stringify(a)) +
                '],"browser.ofmp")],value:""}})',
            );
            assert.equal(
              await run('document.getElementById("projectName").value'),
              "保留更改",
            );
          },
        );
      } catch (e) {
        rows.push({ name: "harness", pass: false, error: e.stack });
        console.error(e.stack);
      }
      await fs.writeFile(
        path.join(out, "results.json"),
        JSON.stringify(rows, null, 2),
      );
      console.log(JSON.stringify({ out, rows }));
      clearTimeout(timer);
      app.exit(rows.every((r) => r.pass) ? 0 : 1);
    }),
  );
  require("../../electron/main.cjs");
}
