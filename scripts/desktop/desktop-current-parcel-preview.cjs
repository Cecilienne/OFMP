const { app } = require("electron"),
  fs = require("node:fs/promises"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const root = require("../helpers/project-root.cjs"),
  { createNativeInput } = require("../helpers/desktop-native-input.cjs"),
  out = path.join(
    root,
    ".desktop-test/refinements-2026-10-28/parcel-native-" + Date.now(),
  );
app.setPath("userData", path.join(out, "profile"));
const timer = setTimeout(() => app.exit(2), 240000);
app.on("browser-window-created", (_, win) =>
  win.webContents.once("did-finish-load", async () => {
    const wc = win.webContents,
      input = await createNativeInput(wc),
      run = (s) => wc.executeJavaScript(s),
      wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const until = async (s) => {
        for (let i = 0; i < 400; i++) {
          if (await run(s)) return;
          await wait(50);
        }
        throw Error("timeout " + s);
      },
      at = (q) =>
        run(
          `(()=>{const q=new DOMPoint(${q.x},${q.y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:q.x,y:q.y}})()`,
        ),
      click = async (selector) =>
        input.click(
          await run(
            `(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
          ),
        );
    try {
      await fs.mkdir(out, { recursive: true });
      win.setSize(1600, 1050);
      wc.setBackgroundThrottling(false);
      await until('typeof window.__ofmpLoadProjectForTest==="function"');
      const raw = await fs.readFile(
          path.join(root, ".desktop-test/refinements-2026-10-28/source.ofmp"),
          "utf8",
        ),
        rows = [];
      for (const entry of [
        { q: { x: 13965, y: 11566 }, exclude: false, scale: 2.5 },
        { q: { x: 14525, y: 11386 }, exclude: true, scale: 4 },
        { q: { x: 14950, y: 9800 }, exclude: true, scale: 1 },
      ]) {
        const p = JSON.parse(raw);
        p.extensions.smartFill = {
          mode: "land",
          land: {
            ignoreLowRoads: true,
            excludeBuildings: entry.exclude,
            excludeLand: false,
            setback: 1,
            randomness: 0,
          },
        };
        await run("window.__ofmpLoadProjectForTest(" + JSON.stringify(p) + ")");
        await wait(120);
        for (let i = 0; i < 48; i++) {
          if (
            (await run('document.getElementById("map").getScreenCTM().a')) >=
            entry.scale
          )
            break;
          const point = await at(entry.q);
          await wc.debugger.sendCommand("Input.dispatchMouseEvent", {
            type: "mouseWheel",
            x: point.x,
            y: point.y,
            deltaX: 0,
            deltaY: -100,
          });
          await wait(90);
        }
        await click("#layerSearch");
        await input.keyDown("Control");
        await input.key("a");
        await input.keyUp("Control");
        await wc.debugger.sendCommand("Input.insertText", { text: "住宅用地" });
        await click("[data-category=residential] .layer-name");
        await input.key("y");
        await input.move(await at(entry.q));
        await until('!!document.querySelector("[data-fill-preview]")');
        await wait(120);
        const pointer = await at(entry.q);
        await input.move({ x: pointer.x + 0.1, y: pointer.y + 0.1 });
        await wait(100);
        const metadata = await run(
          '(()=>{const e=document.querySelector("[data-fill-preview]"),r=e.getBBox();return{scale:document.getElementById("map").getScreenCTM().a,preview:r.toJSON?r.toJSON():{x:r.x,y:r.y,width:r.width,height:r.height},status:document.querySelector("[data-fill-status]")?.textContent}})()',
        );
        assert.ok(metadata.preview.width > 0 && metadata.preview.height > 0);
        const rect = await run(
            '(()=>{const r=document.getElementById("viewport").getBoundingClientRect();return{x:Math.ceil(r.x),y:Math.ceil(r.y),width:Math.floor(r.width),height:Math.floor(r.height)}})()',
          ),
          name = "parcel-" + entry.q.x + "-" + entry.exclude;
        await fs.writeFile(
          path.join(out, name + ".png"),
          (await wc.capturePage(rect)).toPNG(),
        );
        rows.push({ ...entry, ...metadata });
        await input.key("y");
      }
      await fs.writeFile(
        path.join(out, "results.json"),
        JSON.stringify(rows, null, 2),
      );
      console.log(JSON.stringify({ out, rows }));
      clearTimeout(timer);
      app.exit(0);
    } catch (error) {
      console.error(error.stack);
      console.log(
        await run(
          'JSON.stringify({tool:window.__ofmpInputDebug().tool,status:document.querySelector("[data-fill-status]")?.textContent,active:document.activeElement?.id,view:document.getElementById("map").getAttribute("viewBox"),scale:document.getElementById("map").getScreenCTM().a})',
        ),
      );
      await fs.writeFile(
        path.join(out, "failure.png"),
        (await wc.capturePage()).toPNG(),
      );
      console.log(out);
      clearTimeout(timer);
      app.exit(1);
    }
  }),
);
require("../../electron/main.cjs");
