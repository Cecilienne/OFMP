const { app } = require("electron"),
  fs = require("node:fs/promises"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const root = require("../helpers/project-root.cjs"),
  { createNativeInput } = require("../helpers/desktop-native-input.cjs");
const output = path.join(
  root,
  (process.env.OFMP_RAILWAY_METRO_TEST?".desktop-test/metro-fit-2026-11-04/native-":".desktop-test/railway-tool-2026-11-03/native-") + Date.now(),
);
app.setPath("userData", path.join(output, "profile"));
const timer = setTimeout(() => app.exit(2), 480000);
app.on("browser-window-created", (_, win) =>
  win.webContents.once("did-finish-load", async () => {
    const wc = win.webContents,
      input = await createNativeInput(wc),
      results = [],
      errors = [],
      wait = (ms) => new Promise((r) => setTimeout(r, ms));
    wc.setBackgroundThrottling(false);
    wc.on("console-message", (_, level, message) => {
      if (level === 3) errors.push(message);
    });
    const run = async (expression) => {
      const r = await wc.debugger.sendCommand("Runtime.evaluate", {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (r.exceptionDetails)
        throw Error(
          r.exceptionDetails.exception?.description || r.exceptionDetails.text,
        );
      return r.result.value;
    };
    const until = async (expression) => {
      for (let i = 0; i < 500; i++) {
        if (await run(expression)) return;
        await wait(50);
      }
      throw Error("timeout " + expression);
    };
    const center = (selector, text) =>
      run(
        `(()=>{const es=[...document.querySelectorAll(${JSON.stringify(selector)})],e=${text ? `es.find(e=>(e.querySelector(':scope > span')?.textContent||e.textContent).trim()===${JSON.stringify(text)})` : "es[0]"};if(!e)throw Error('missing '+${JSON.stringify(selector + " " + text)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();if(!r.width||!r.height)throw Error('hidden control '+${JSON.stringify(selector)});return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
      );
    const click = async (s, t) => {
      await input.click(await center(s, t));
      await wait(100);
    };
    const at = (x, y) =>
      run(
        `(()=>{const p=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:p.x,y:p.y}})()`,
      );
    const choose = async (s, value) => {
      const index = await run(
        `[...document.querySelector(${JSON.stringify(s)}).options].findIndex(o=>o.value===${JSON.stringify(value)})`,
      );
      assert.ok(index >= 0, s + " " + value);
      const modal = await run(
        `!!document.querySelector(${JSON.stringify(s)}).closest('dialog[open]')`,
      );
      await click(s);
      if (!modal) {
        const count = await run(
          `document.querySelector(${JSON.stringify(s)}).options.length`,
        );
        assert.ok(
          index === 0 || index === count - 1,
          "outside-modal selection uses one native end-point key",
        );
        await input.key(index === 0 ? "Home" : "End");
        const focused = await run(
          `document.activeElement===document.querySelector(${JSON.stringify(s)})`,
        );
        if (focused) await input.key("Enter");
      } else {
        await input.key("Home");
        for (let i = 0; i < index; i++) await input.key("ArrowDown");
        await input.key("Tab");
      }
      await wait(200);

      assert.equal(
        await run(`document.querySelector(${JSON.stringify(s)}).value`),
        s.includes("添加") ? "" : value,
        "native select must commit its selected option",
      );
    };
    const setNumber = async (s, value) => {
      await click(s);
      await input.keyDown("Control");
      await input.key("a");
      await input.keyUp("Control");
      await wc.debugger.sendCommand("Input.insertText", {
        text: String(value),
      });
      await input.key("Tab");
      await wait(120);
    };
    const shot = async (name, selector) => {
      await run(
        "new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r))))",
      );
      wc.invalidate();
      await wait(100);
      let rect;
      if (selector)
        rect = await run(
          `(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:Math.floor(r.x),y:Math.floor(r.y),width:Math.ceil(r.width),height:Math.ceil(r.height)}})()`,
        );
      await fs.writeFile(
        path.join(output, name + ".png"),
        (await wc.capturePage(rect)).toPNG(),
      );
    };
    const load = async (body = "") => {
      for (
        let i = 0;
        i < 3 && (await run('!!document.querySelector("dialog[open]")'));
        i++
      )
        await input.key("Escape");
      await input.key("Escape");
      await run(
        `(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:1000,height:700};p.extensions.display.snap=false;p.extensions.display.lodEnabled=false;${body};window.fixture=p;await __ofmpLoadProjectForTest(p)})()`,
      );
      await run(
        "new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))",
      );
      win.setSize(1800,1100);
      await input.click(await center('.sidebar-resizer.left'),{count:2});
      await input.click(await center('.sidebar-resizer.right'),{count:2});
      await wait(500);

    };
    const rect = (x, y, w, h) =>
      `[{x:${x},y:${y}},{x:${x + w},y:${y}},{x:${x + w},y:${y + h}},{x:${x},y:${y + h}}]`;
    const context = `addFeature(p,'park',${rect(20, 300, 960, 380)},{id:'park'});for(const y of [350,450,550,625])addFeature(p,'footway',[{x:40,y},{x:960,y}],{extensions:{smartRoad:{enabled:false}}});addFeature(p,'building',${rect(450, 400, 100, 150)});addFeature(p,'water',${rect(700, 400, 100, 150)});`;
    const check = async (name, fn) => {
      if (
        process.env.OFMP_CURRENT_CASE &&
        !name.startsWith(process.env.OFMP_CURRENT_CASE)
      )
        return;
      console.log("START " + name);
      const started=performance.now();
      try {
        results.push({ name, pass: true, ...(await fn()) });
        assert.ok(
          await run(
            `(async()=>{const{retainedSceneMatches}=await import('./src/editor/render/retained-scene.js');return retainedSceneMatches(document.getElementById('scene'))})()`,
          ),
          "retained SVG differs from the full renderer output",
        );
      } catch (e) {
        results.push({ name, pass: false, error: e.stack });
        await shot("failure-" + results.length);
      }
      results.at(-1).elapsedMs=performance.now()-started;
      console.log(JSON.stringify(results.at(-1)));
      await fs.writeFile(
        path.join(output, "results.json"),
        JSON.stringify({ results, errors }, null, 2),
      );
    };
    const chord = async (binding) => {
      const parts = binding.split("+"),
        key = parts.pop(),
        modifiers = parts.map(
          (k) => ({ ctrl: "Control", shift: "Shift", alt: "Alt" })[k],
        );
      for (const modifier of modifiers) await input.keyDown(modifier);
      await input.key(key);
      for (const modifier of modifiers.reverse()) await input.keyUp(modifier);
      await wait(180);
    };
    const upload = async (selector, file) => {
      console.log("IMPORT", selector);
      await wc.debugger.sendCommand("Page.enable");
      await wc.debugger.sendCommand("Page.setInterceptFileChooserDialog", {
        enabled: true,
      });
      const chosen = new Promise((resolve, reject) => {
        const listener = async (_event, method, params) => {
          if (method === "Page.fileChooserOpened") {
            wc.debugger.removeListener("message", listener);
            try {
              await wc.debugger.sendCommand("DOM.setFileInputFiles", {
                files: [file],
                backendNodeId: params.backendNodeId,
              });
              resolve();
            } catch (error) {
              reject(error);
            }
          }
        };
        wc.debugger.on("message", listener);
      });
      let timeout;
      try {
        await Promise.race([
          (async () => {
            await click(selector);
            await chosen;
          })(),
          new Promise((_, reject) => {
            timeout = setTimeout(
              () => reject(Error("File chooser did not finish: " + selector)),
              15000,
            );
          }),
        ]);
      } finally {
        clearTimeout(timeout);
      }
      await wait(180);
      console.log("IMPORTED", selector);
    };
    const openStyle = async () => {
      await click(".property-tabs button", "图层");
      await click(".layer-style-button");
      await until('!!document.querySelector("#layerStyle[open]")');
    };
    const more = async (action) => {
      await click("#editActionsTool");
      await click('[data-touch-action="' + action + '"]');
    };
    try {
      await fs.mkdir(output, { recursive: true });
      win.setSize(1600, 1100);
      win.setPosition(-16000, 0);
      await until('typeof __ofmpLoadProjectForTest==="function"');
      await wait(500);

      await require(process.env.OFMP_RAILWAY_METRO_TEST?'./railway-metro-cases-current.cjs':'./railway-tool-cases-current.cjs')({load,run,input,at,click,shot,check,win,wc,wait,setNumber,fs,path,output,until,chord,choose});
      clearTimeout(timer);
      app.exit(results.every((r) => r.pass) && !errors.length ? 0 : 1);
    } catch (e) {
      console.error(e);
      await shot("fatal").catch(() => {});
      clearTimeout(timer);
      app.exit(1);
    }
  }),
);
require(
  process.env.OFMP_FACILITIES_PACKAGED
    ? path.join(
        process.env.OFMP_FACILITIES_PACKAGE_ROOT || path.join(root,"release/native/OFMP-win32-x64/resources/app"),
        "electron/main.cjs",
      )
    : "../../electron/main.cjs",
);
