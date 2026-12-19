const { app } = require("electron"),
  fs = require("node:fs/promises"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const root = require("../helpers/project-root.cjs"),
  { createNativeInput } = require("../helpers/desktop-native-input.cjs");
const stage = process.env.OFMP_REFINEMENT_STAGE || "before",
  output = path.join(
    root,
    ".desktop-test/refinements-2026-10-28/ui-" + stage + "-" + Date.now(),
  );
app.setPath("userData", path.join(output, "profile"));
const timer = setTimeout(() => app.exit(2), 300000);
app.on("browser-window-created", (_, win) =>
  win.webContents.once("did-finish-load", async () => {
    const wc = win.webContents,
      input = await createNativeInput(wc),
      run = (s) => wc.executeJavaScript(s),
      wait = (ms) => new Promise((r) => setTimeout(r, ms)),
      results = [];
    const until = async (s, tries = 120) => {
      for (let i = 0; i < tries; i++) {
        if (await run(s)) return;
        await wait(50);
      }
      throw Error("Timeout " + s);
    };
    const at = (point) =>
      run(
        `(()=>{const p=new DOMPoint(${point.x},${point.y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:p.x,y:p.y}})()`,
      );
    const target = (selector) =>
      run(
        `(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Missing '+${JSON.stringify(selector)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
      );
    const click = async (selector) => input.click(await target(selector));
    const choose = async (id, text) => {
      await click("#layerSearch");
      await input.keyDown("Control");
      await input.key("a");
      await input.keyUp("Control");
      await wc.debugger.sendCommand("Input.insertText", { text });
      await wait(80);
      await click('[data-category="' + id + '"] .layer-name');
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
    const load = async (mode = "land", extras = "") => {
      await input.key("Escape");
      await run(
        `(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:600,height:420};p.extensions.display.lodEnabled=false;p.extensions.smartFill={mode:${JSON.stringify(mode)},land:{excludeBuildings:false,excludeLand:true,randomness:0,setback:1},building:{style:'japan',buildingMode:'single'}};for(const [a,b]of [[[80,60],[540,60]],[[540,60],[540,360]],[[540,360],[80,360]],[[80,360],[80,60]]])addFeature(p,'tertiary',[{x:a[0],y:a[1]},{x:b[0],y:b[1]}],{extensions:{smartRoad:{enabled:false}},style:{widthM:8}});addFeature(p,'building',[{x:130,y:120},{x:210,y:120},{x:210,y:210},{x:130,y:210}],{id:'left-house'});addFeature(p,'building',[{x:290,y:120},{x:370,y:120},{x:370,y:210},{x:290,y:210}],{id:'right-house'});${extras};window.refinementProject=p;await window.__ofmpLoadProjectForTest(p)})()`,
      );
      await wait(200);
    };
    const check = async (name, fn) => {
      if (
        process.env.OFMP_REFINEMENT_FILTER &&
        !name.includes(process.env.OFMP_REFINEMENT_FILTER)
      )
        return;
      console.log("START", name);
      try {
        await fn();
        results.push({ name, pass: true });
      } catch (error) {
        results.push({ name, pass: false, error: error.stack });
        await shot("failure-" + results.length).catch(() => {});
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
      wc.setBackgroundThrottling(false);
      await until('typeof window.__ofmpLoadProjectForTest==="function"');
      await check(
        "selected building interior toggles off using Ctrl and Shift",
        async () => {
          for (const modifier of ["Control", "Shift"]) {
            await load();
            await input.click(await at({ x: 170, y: 170 }));
            assert.ok(
              (await run("window.__ofmpInputDebug().selected")).includes(
                "left-house",
              ),
            );
            await input.keyDown(modifier);
            await input.click(await at({ x: 170, y: 170 }));
            await input.keyUp(modifier);
            assert.equal(
              (await run("window.__ofmpInputDebug().selected")).includes(
                "left-house",
              ),
              false,
              modifier + " interior deselection failed",
            );
          }
        },
      );
      await check(
        "starting continuation clears object and node selection",
        async () => {
          await load();
          await input.click(await at({ x: 300, y: 60 }));
          assert.equal(
            (await run("window.__ofmpInputDebug().selected")).length,
            1,
          );
          await input.key("Tab");
          assert.equal(await run("window.__ofmpInputDebug().tool"), "line");
          assert.deepEqual(await run("window.__ofmpInputDebug().selected"), []);
          assert.deepEqual(await run("window.__ofmpInputDebug().nodes"), []);
        },
      );
      await check(
        "transform tab provides the shared SVG frame and drag handles for a group",
        async () => {
          await load();
          await input.click(await at({ x: 170, y: 170 }));
          await input.keyDown("Control");
          await input.click(await at({ x: 330, y: 170 }));
          await input.keyUp("Control");
          assert.equal(
            (await run("window.__ofmpInputDebug().selected")).length,
            2,
          );
          await click('.property-tabs [data-tab="transform"]');
          await wait(150);
          assert.equal(
            await run(
              'document.querySelectorAll("[data-reference-selection=free-transform] [data-reference-handle]").length',
            ),
            9,
          );
          const before = await run(
            'window.__ofmpInputDebug().featureNodes.find(f=>f.id==="right-house").points',
          );
          const handle = await target(
            "[data-reference-selection=free-transform] [data-reference-handle=e]",
          );
          await input.drag(
            handle,
            { x: handle.x + 80, y: handle.y },
            { steps: 12 },
          );
          const after = await run(
            'window.__ofmpInputDebug().featureNodes.find(f=>f.id==="right-house").points',
          );
          assert.ok(
            Math.max(...after.map((q) => q.x)) >
              Math.max(...before.map((q) => q.x)) + 20,
          );
          await shot("group-transform");
        },
      );
      await check(
        "land chooser keeps a preview and a map click fills the chosen layer",
        async () => {
          await load();
          await choose("residential", "住宅用地");
          await input.key("y");
          await input.key("z");
          await until('!!document.querySelector(".layer-picker")');
          await input.move(await at({ x: 440, y: 270 }));
          await until('!!document.querySelector("[data-fill-preview]")');
          assert.ok(await run('!!document.querySelector(".layer-picker")'));
          const before = await run("window.__ofmpInputDebug().featureCount");
          await input.click(await at({ x: 440, y: 270 }));
          await until("window.__ofmpInputDebug().featureCount>" + before);
          assert.equal(await run("window.__ofmpInputDebug().tool"), "fill");
          await shot("land-chooser-filled");
        },
      );
      await check(
        "single building has size controls, changes actual area, and supports Enter regeneration",
        async () => {
          await load("building");
          await choose("building", "建筑");
          await input.key("y");
          await until('!!document.querySelector("[data-fill-mode]")');
          assert.ok(
            await run(
              '!!document.querySelector("[data-fill-larger]")&&!!document.querySelector("[data-fill-smaller]")&&!!document.querySelector("[data-fill-regenerate]")',
            ),
          );
          await input.click(await at({ x: 460, y: 250 }));
          await until(
            'document.querySelector("[data-fill-status]")?.textContent.includes("已生成")',
          );
          const area = () =>
            run(
              `(()=>{const f=window.refinementProject.features.at(-1),p=f.nodes.map(id=>window.refinementProject.nodes[id]);return Math.abs(p.reduce((s,a,i)=>{const b=p[(i+1)%p.length];return s+a.x*b.y-a.y*b.x},0)/2)})()`,
            );
          const original = await area();
          await click("[data-fill-larger]");
          await until(
            'document.querySelector("[data-fill-status]")?.textContent.includes("已重新生成")',
          );
          assert.ok((await area()) > original * 1.02);
          const seed = await run(
            "window.refinementProject.features.at(-1).extensions.buildingGenerator.seed",
          );
          await input.move(await at({ x: 460, y: 250 }));
          await input.key("Enter");
          await until(
            "window.refinementProject.features.at(-1).extensions.buildingGenerator.seed!==" +
              JSON.stringify(seed),
          );
          await shot("single-size-controls");
          await shot("single-controls-panel", ".inspector");
          const larger = await area(),
            beforeSmall = await run(
              "window.refinementProject.features.at(-1).extensions.buildingGenerator.seed",
            );
          await click("[data-fill-smaller]");
          await until(
            "window.refinementProject.features.at(-1).extensions.buildingGenerator.seed!==" +
              JSON.stringify(beforeSmall),
          );
          assert.ok((await area()) < larger * 0.99);
          const small = await area();
          await input.move(await at({ x: 460, y: 250 }));
          await input.key("+");
          await until(
            'window.refinementProject.features.at(-1)&&document.querySelector("[data-fill-status]")?.textContent.includes("已重新生成")',
          );
          await wait(600);
          assert.ok((await area()) > small * 1.01);
          const plus = await area();
          await input.key("-");
          await wait(900);
          assert.ok((await area()) < plus * 0.99);
        },
      );

      await check(
        "land regeneration supports its button, Enter and Tab without adding duplicate land",
        async () => {
          await load();
          await choose("residential", "住宅用地");
          await input.key("y");
          await input.click(await at({ x: 440, y: 270 }));
          await until(
            'document.querySelector("[data-fill-status]")?.textContent.includes("已填充")',
          );
          const count = await run("window.__ofmpInputDebug().featureCount");
          let id = await run("window.refinementProject.features.at(-1).id");
          for (const method of ["button", "Enter", "Tab"]) {
            if (method === "button") await click("[data-fill-regenerate]");
            else {
              await input.move(await at({ x: 440, y: 270 }));
              await input.key(method);
            }
            await until(
              "window.refinementProject.features.at(-1).id!==" +
                JSON.stringify(id),
            );
            assert.equal(
              await run("window.__ofmpInputDebug().featureCount"),
              count,
            );
            id = await run("window.refinementProject.features.at(-1).id");
          }
          await shot("land-regenerate-panel", ".inspector");
        },
      );
      await check(
        "visible city labels can be selected with an individual stop level",
        async () => {
          await load(
            "land",
            `p.extent={width:10000,height:10000};p.extensions.display.lodEnabled=true;addFeature(p,'label_city',[{x:3500,y:3500}],{id:'city-stop',name:'停止级别测试',display:{minZoom:8,maxZoom:14}})`,
          );
          await until('!!document.querySelector("[data-label=city-stop]")');
          await click("[data-label=city-stop]");
          assert.ok(
            (await run("window.__ofmpInputDebug().selected")).includes(
              "city-stop",
            ),
          );
          await shot("city-visible-pick");
        },
      );
      await check(
        "hidden line geometry does not capture a click away from its visible name",
        async () => {
          await load(
            "land",
            `p.extensions.display.lodEnabled=true;p.extensions.display.minZoom.primary=22;p.styles.primary.label={...p.styles.primary.label,minZoom:0};addFeature(p,'primary',[{x:120,y:275},{x:500,y:275}],{id:'name-only-line',name:'只显示名称',extensions:{smartRoad:{enabled:false}}})`,
          );
          assert.equal(
            await run(
              '!!document.querySelector("#scene [data-id=name-only-line]")',
            ),
            false,
            "fixture must hide the line",
          );
          await input.click(await at({ x: 180, y: 275 }));
          assert.ok(
            !(await run("window.__ofmpInputDebug().selected")).includes(
              "name-only-line",
            ),
          );
        },
      );

      await check(
        "transform frame supports undo, redo, numeric movement and rotation without restoring stale state",
        async () => {
          await load();
          await input.click(await at({ x: 170, y: 170 }));
          await input.keyDown("Control");
          await input.click(await at({ x: 330, y: 170 }));
          await input.keyUp("Control");
          await click('.property-tabs [data-tab="transform"]');
          const points = () =>
              run(
                'window.__ofmpInputDebug().featureNodes.filter(f=>f.id==="left-house"||f.id==="right-house").map(f=>f.points)',
              ),
            before = await points();
          const handle = await target(
            "[data-reference-selection=free-transform] [data-reference-handle=e]",
          );
          await input.drag(
            handle,
            { x: handle.x + 60, y: handle.y },
            { steps: 10 },
          );
          const stretched = await points();
          assert.notDeepEqual(stretched, before);
          await input.keyDown("Control");
          await input.key("z");
          await input.keyUp("Control");
          await until(
            'JSON.stringify(window.__ofmpInputDebug().featureNodes.filter(f=>f.id==="left-house"||f.id==="right-house").map(f=>f.points))===' +
              JSON.stringify(JSON.stringify(before)),
          );
          await input.keyDown("Control");
          await input.keyDown("Shift");
          await input.key("z");
          await input.keyUp("Shift");
          await input.keyUp("Control");
          await until(
            'JSON.stringify(window.__ofmpInputDebug().featureNodes.filter(f=>f.id==="left-house"||f.id==="right-house").map(f=>f.points))===' +
              JSON.stringify(JSON.stringify(stretched)),
          );
          await click("#objectTransform input[name=dx]");
          await input.keyDown("Control");
          await input.key("a");
          await input.keyUp("Control");
          await wc.debugger.sendCommand("Input.insertText", { text: "20" });
          await click("#objectTransform button[type=submit]");
          await wait(120);
          const moved = await points();
          assert.ok(
            Math.abs(moved[0][0].x - stretched[0][0].x - 20) < 0.001,
            JSON.stringify({
              stretched,
              moved,
              fields: await run(
                'Object.fromEntries([...document.querySelectorAll("#objectTransform input")].map(e=>[e.name,e.value]))',
              ),
            }),
          );
          const rotate = await target(
            "[data-reference-selection=free-transform] [data-reference-handle=rotate]",
          );
          await input.drag(
            rotate,
            { x: rotate.x + 70, y: rotate.y + 50 },
            { steps: 12 },
          );
          assert.notDeepEqual(await points(), moved);
          const rotated=await points();
          await input.keyDown('Control');await input.key('z');await input.keyUp('Control');
          await until('JSON.stringify(window.__ofmpInputDebug().featureNodes.filter(f=>f.id==="left-house"||f.id==="right-house").map(f=>f.points))==='+JSON.stringify(JSON.stringify(moved)));
          await input.keyDown('Control');await input.keyDown('Shift');await input.key('z');await input.keyUp('Shift');await input.keyUp('Control');
          await until('JSON.stringify(window.__ofmpInputDebug().featureNodes.filter(f=>f.id==="left-house"||f.id==="right-house").map(f=>f.points))==='+JSON.stringify(JSON.stringify(rotated)));
          await shot("group-rotate");
          await shot("group-transform-panel", ".inspector");
        },
      );
      await check('selecting custom appearance after undo invalidates the restored snapshot before deletion',async()=>{
        await load('land',`addFeature(p,'custom_point',[{x:440,y:250}],{id:'remember-red',style:{color:'#c70a27',iconShape:'circle',iconSizePx:12,iconSvg:''}})`);
        await click('#projectName');await input.keyDown('Control');await input.key('a');await input.keyUp('Control');await wc.debugger.sendCommand('Input.insertText',{text:'历史记忆检查'});await input.key('Tab');
        await input.keyDown('Control');await input.key('z');await input.keyUp('Control');await wait(100);
        await input.click(await at({x:440,y:250}));assert.ok((await run('window.__ofmpInputDebug().selected')).includes('remember-red'));
        await input.key('Delete');await until('!window.__ofmpInputDebug().featureNodes.some(f=>f.id==="remember-red")');
        await input.keyDown('Control');await input.key('z');await input.keyUp('Control');await until('window.__ofmpInputDebug().featureNodes.some(f=>f.id==="remember-red")');
        await choose('custom_point','自定义点');await input.key('Tab');await input.click(await at({x:480,y:280}));
        const newest=await run('window.__ofmpInputDebug().featureNodes.at(-1).id');
        assert.ok(await run(`document.querySelector('[data-id="${newest}"]')?.outerHTML.includes('#c70a27')`),'undo lost the last selected custom appearance');
      });
    } catch (error) {
      results.push({ name: "harness", pass: false, error: error.stack });
    }
    console.log(JSON.stringify({ output, results }));
    clearTimeout(timer);
    app.exit(results.every((r) => r.pass) ? 0 : 1);
  }),
);
require("../../electron/main.cjs");
