const { app, dialog } = require("electron"),
  fs = require("node:fs/promises"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const root = require("../helpers/project-root.cjs"),
  { createNativeInput } = require("../helpers/desktop-native-input.cjs");
const output = path.join(
    root,
    ".desktop-test",
    "building-gap-visual-" + Date.now(),
  ),
  fixture =
    process.env.OFMP_FILL_FIXTURE ||
    path.join(root, ".desktop-test", "building-gap-audit");
let currentFile = "";
app.setPath("userData", path.join(output, "profile"));
dialog.showOpenDialog = async () => ({
  canceled: false,
  filePaths: [currentFile],
});
const timeout = setTimeout(() => app.exit(2), 900000);
app.on("browser-window-created", (_, win) =>
  win.webContents.once("did-finish-load", async () => {
    const wc = win.webContents,
      input = await createNativeInput(wc),
      run = (s) => wc.executeJavaScript(s),
      wait = (ms) => new Promise((r) => setTimeout(r, ms)),
      results = [];
    wc.on("console-message", (e) => {
      if (e.level === "error" || e.level >= 3)
        console.error("Renderer", e.message);
    });
    const at = (q) =>
      run(
        `(()=>{const q=new DOMPoint(${q.x},${q.y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:q.x,y:q.y}})()`,
      );
    const until = async (s) => {
      for (let i = 0; i < 1200; i++) {
        if (await run(s)) return;
        if (i === 200)
          console.log(
            "WAIT",
            s,
            await run(
              '({status:document.querySelector("[data-fill-status]")?.textContent,tool:window.__ofmpInputDebug().tool})',
            ),
          );
        await wait(100);
      }
      throw Error(
        "Timeout " +
          s +
          " " +
          (await run(
            'document.querySelector("[data-fill-status]")?.textContent',
          )),
      );
    };
    const shot = async (name, selector = "#viewport") => {
      const r = await run(
        `(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:Math.ceil(r.x),y:Math.ceil(r.y),width:Math.floor(r.width),height:Math.floor(r.height)}})()`,
      );
      await fs.writeFile(
        path.join(output, name + ".png"),
        (await wc.capturePage(r)).toPNG(),
      );
    };
    const focus = async (q, scale) => {
      console.log("FOCUS_START", q, scale);
      const rect = await run(
        '(()=>{const r=document.getElementById("map").getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()',
      );
      // Keep the press inside the viewport even when the next target is outside
      // the current view; an off-screen press cannot start a real map pan.
      for (let step = 0; step < 100; step++) {
        const point = await at(q),
          dx = rect.x - point.x,
          dy = rect.y - point.y;
        if (Math.hypot(dx, dy) < 12) break;
        const ratio = Math.min(1, 220 / Math.max(Math.abs(dx), Math.abs(dy)));
        await input.drag(
          rect,
          { x: rect.x + dx * ratio, y: rect.y + dy * ratio },
          { button: "middle", steps: 6, stepDelay: 10 },
        );
      }
      for (let i = 0; i < 20; i++) {
        const current = await run(
          'document.getElementById("map").getScreenCTM().a',
        );
        if (current <= scale * 1.2) break;
        await input.wheel(await at(q), 100);
        await wait(120);
      }
      for (let i = 0; i < 45; i++) {
        const current = await run(
          'document.getElementById("map").getScreenCTM().a',
        );
        if (i % 5 === 0) console.log("FOCUS_ZOOM", i, current);
        if (current >= scale) break;
        await input.wheel(await at(q), -100);
        await wait(150);
      }
      console.log("FOCUS_DONE");
      await wait(500);
    };
    const check = async (name, fn) => {
      console.log("START", name);
      try {
        results.push({ name, pass: true, detail: await fn() });
      } catch (error) {
        results.push({
          name,
          pass: false,
          error: error.stack,
          status: await run(
            'document.querySelector("[data-fill-status]")?.textContent',
          ),
        });
        await shot("failed-" + results.length).catch(() => {});
      }
      console.log(JSON.stringify(results.at(-1)));
      await fs.writeFile(
        path.join(output, "results.json"),
        JSON.stringify(results, null, 2),
      );
    };
    try {
      await fs.mkdir(output, { recursive: true });
      win.setSize(1600, 1050);
      wc.focus();
      wc.setBackgroundThrottling(false);
      await wait(600);
      const cases = JSON.parse(
        await fs.readFile(path.join(fixture, "cases.json"), "utf8"),
      );
      for (const row of cases) {
        if (!row.pass) continue;
        await check(row.name, async () => {
          currentFile = row.project;
          await run(
            `(async()=>{const r=await window.desktop.openProject();const p=JSON.parse(r.data);${row.fillSettings ? "p.extensions.smartFill=" + JSON.stringify(row.fillSettings) + ";" : ""}window.visualFixtureProject=p;await window.__ofmpLoadProjectForTest(p);})()`,
          );
          const b = row.bounds,
            q = { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 },
            scale = Math.min(
              7,
              1000 / (b.maxX - b.minX + 35),
              650 / (b.maxY - b.minY + 35),
            );
          await focus(q, scale);
          if (row.preview) {
            const selector = async (s) => {
              const p = await run(
                `(()=>{const e=document.querySelector(${JSON.stringify(s)});if(!e)throw Error('Missing '+${JSON.stringify(s)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
              );
              await input.click(p);
            };
            await selector("#layerSearch");
            await input.keyDown("Control");
            await input.key("a");
            await input.keyUp("Control");
            await wc.debugger.sendCommand("Input.insertText", {
              text: row.preview.mode === "land" ? "住宅用地" : "建筑",
            });
            await wait(100);
            await selector(
              '[data-category="' +
                (row.preview.mode === "land" ? "residential" : "building") +
                '"] .layer-name',
            );
            await input.key("y");
            await until('document.getElementById("map").dataset.tool==="fill"');
            await wait(350);
            await input.move(await at(row.preview.point));
            await until(
              `(()=>{const p=document.querySelector('[data-fill-preview]');return !!p&&p.isPointInFill(new DOMPoint(${row.preview.point.x},${row.preview.point.y}));})()`,
            );
            console.log(
              "PREVIEW",
              await run(
                'document.querySelector("[data-fill-status]")?.textContent',
              ),
            );
          } else await input.move({ x: 70, y: 100 });
          await wait(700);
          const lo = await at({ x: b.minX - 18, y: b.minY - 18 }),
            hi = await at({ x: b.maxX + 18, y: b.maxY + 18 }),
            view = await run(
              '(()=>{const r=document.querySelector("#viewport").getBoundingClientRect();return{x:r.x,y:r.y,right:r.right,bottom:r.bottom}})()',
            );
          const left = Math.max(view.x, lo.x),
            top = Math.max(view.y, lo.y),
            right = Math.min(view.right, hi.x),
            bottom = Math.min(view.bottom, hi.y);
          assert.ok(right - left > 100 && bottom - top > 100);
          const image = await wc.capturePage({
            x: Math.ceil(left),
            y: Math.ceil(top),
            width: Math.floor(right - left),
            height: Math.floor(bottom - top),
          });
          await fs.writeFile(
            path.join(output, row.name + ".png"),
            image.toPNG(),
          );
          if (row.preview) {
            const state = await run(
                `(()=>{const p=document.querySelector('[data-fill-preview]');return {tool:window.__ofmpInputDebug().tool,exists:!!p,contains:!!p&&p.isPointInFill(new DOMPoint(${row.preview.point.x},${row.preview.point.y})),path:p?.getAttribute('d'),style:p&&{stroke:getComputedStyle(p).stroke,opacity:getComputedStyle(p).opacity,display:getComputedStyle(p).display},box:p?.getBoundingClientRect().toJSON()}})()`,
              ),
              pixels = image.toBitmap();
            let green = 0;
            for (let i = 0; i < pixels.length; i += 4) {
              const b = pixels[i],
                g = pixels[i + 1],
                r = pixels[i + 2];
              if (r < 100 && g > 80 && g > r * 1.5 && g > b * 1.1) green++;
            }
            await fs.writeFile(
              path.join(output, row.name + "-preview-state.json"),
              JSON.stringify(
                {
                  ...state,
                  greenPixels: green,
                  crop: { left, top, right, bottom },
                },
                null,
                2,
              ),
            );
            assert.ok(
              state.exists && state.contains,
              "preview disappeared before the actual capture",
            );
            assert.ok(
              green > 30,
              "the captured image does not actually contain the green preview",
            );
          }
          let committed = null;
          const rerolls = [];
          if (row.commit) {
            const before = await run("window.__ofmpInputDebug().featureCount"),
              previewPath = await run(
                "document.querySelector('[data-fill-preview]').getAttribute('d')",
              );
            await input.click(await at(row.preview.point));
            await until("window.__ofmpInputDebug().featureCount>" + before);
            await until(
              'document.querySelector("[data-fill-status]")?.textContent.includes("已")',
            );
            committed = await run(
              "window.__ofmpInputDebug().featureNodes.slice(" + before + ")",
            );
            if (row.preview.mode === "land") {
              assert.equal(committed.length, 1);
              const outer = previewPath
                  .split("Z")[0]
                  .match(/[-+]?(?:\d*\.)?\d+(?:e[-+]?\d+)?/gi)
                  .map(Number),
                pairs = Array.from({ length: outer.length / 2 }, (_, i) => ({
                  x: outer[i * 2],
                  y: outer[i * 2 + 1],
                }));
              if (
                pairs[0].x === pairs.at(-1).x &&
                pairs[0].y === pairs.at(-1).y
              )
                pairs.pop();
              assert.deepEqual(
                committed[0].points,
                pairs,
                "click changed the preview geometry",
              );
            }
            await input.move({ x: 70, y: 100 });
            await wait(400);
            await fs.writeFile(
              path.join(output, row.name + "-committed.png"),
              (
                await wc.capturePage({
                  x: Math.ceil(left),
                  y: Math.ceil(top),
                  width: Math.floor(right - left),
                  height: Math.floor(bottom - top),
                })
              ).toPNG(),
            );
            committed = committed.length;
            if (row.rerolls) {
              let oldIds = await run(
                "window.visualFixtureProject.features.slice(" +
                  before +
                  ").map(f=>f.id)",
              );
              const retained = await run(
                "window.visualFixtureProject.features.slice(0," +
                  before +
                  ").map(f=>f.id)",
              );
              for (let i = 0; i < row.rerolls; i++) {
                const oldSeed = await run(
                  "window.visualFixtureProject.features.at(-1).extensions.buildingGenerator.seed",
                );
                await input.key("Tab");
                await until(
                  `window.visualFixtureProject.features.at(-1)?.extensions?.buildingGenerator?.seed!==${JSON.stringify(oldSeed)}&&document.querySelector('[data-fill-status]')?.textContent.includes('已重新生成')`,
                );
                const batch = await run(
                  `(()=>{const p=window.visualFixtureProject;return p.features.filter(f=>!${JSON.stringify(retained)}.includes(f.id)).map(f=>({id:f.id,category:f.category,generation:f.extensions.buildingGenerator,points:f.nodes.map(id=>p.nodes[id])}));})()`,
                );
                assert.ok(batch.length > 0);
                assert.ok(
                  oldIds.every((id) => !batch.some((f) => f.id === id)),
                  "Tab retained a previous generated object",
                );
                assert.equal(
                  await run("window.__ofmpInputDebug().tool"),
                  "fill",
                );
                assert.equal(
                  await run(
                    `${JSON.stringify(retained)}.every(id=>window.visualFixtureProject.features.some(f=>f.id===id))`,
                  ),
                  true,
                  "Tab removed a pre-existing object",
                );
                oldIds = batch.map((f) => f.id);
                rerolls.push({
                  index: i + 1,
                  count: batch.length,
                  sources: [
                    ...new Set(
                      batch.map((f) => f.generation.sourceTemplateIndex),
                    ),
                  ],
                  seed: batch[0].generation.seed,
                  batch,
                });
                await input.move({ x: 70, y: 100 });
                await wait(450);
                await fs.writeFile(
                  path.join(output, row.name + "-reroll-" + (i + 1) + ".png"),
                  (
                    await wc.capturePage({
                      x: Math.ceil(left),
                      y: Math.ceil(top),
                      width: Math.floor(right - left),
                      height: Math.floor(bottom - top),
                    })
                  ).toPNG(),
                );
              }
              await fs.writeFile(
                path.join(output, row.name + "-rerolls.json"),
                JSON.stringify(rerolls, null, 2),
              );
            }
          }
          return {
            committed,
            rerolls: rerolls.map(({ batch, ...r }) => r),
            count: row.count,
            kind: row.kind,
            scale: await run('document.getElementById("map").getScreenCTM().a'),
          };
        });
      }
    } catch (error) {
      results.push({ name: "harness", pass: false, error: error.stack });
    }
    console.log(JSON.stringify({ output, results }));
    clearTimeout(timeout);
    app.exit(results.every((r) => r.pass) ? 0 : 1);
  }),
);
require("../../electron/main.cjs");
