const { app } = require("electron"),
  fs = require("node:fs/promises"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const root = require("../helpers/project-root.cjs"),
  { createNativeInput } = require("../helpers/desktop-native-input.cjs");
const output = path.join(
  root,
  ".desktop-test/native-contours-2026-11-02/native-" + Date.now(),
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

      await check(
        "object search selects and highlights real objects",
        async () => {
          await load(
            "for(const [id,name,y]of [['a','测试大道',150],['b','测试支路',350]])addFeature(p,id==='a'?'primary':'street',[{x:100,y},{x:900,y}],{id,name,extensions:{smartRoad:{enabled:false}}});",
          );
          await input.keyDown("Alt");
          await input.key("Space");
          await input.keyUp("Alt");
          await until(
            '!document.querySelector(".object-search-overlay").hidden',
          );
          await wc.debugger.sendCommand("Input.insertText", { text: "测试" });
          await wait(250);
          assert.equal(
            await run(
              'document.querySelectorAll(".object-search-result").length',
            ),
            2,
          );
          assert.equal(
            await run(
              'document.querySelector(".object-search-result strong").textContent',
            ),
            "测试大道",
          );
          assert.equal(
            await run(
              'document.querySelector("[data-object-search]").getAttribute("data-object-search")',
            ),
            "a",
          );
          await shot("object-search");
          await input.key("ArrowDown");
          await input.key("Enter");
          assert.deepEqual(await run("__ofmpSelectionSummary().selected"), [
            "b",
          ]);
          assert.equal(
            await run(
              'document.querySelector(".object-search-overlay").hidden',
            ),
            true,
          );
          await shot("object-selected");
          return {};
        },
      );
      await check(
        "flat fill controls and ordered inspector cards",
        async () => {
          await load(
            "addFeature(p,'primary',[{x:100,y:350},{x:900,y:350}],{id:'road',extensions:{smartRoad:{enabled:false}}});",
          );
          await input.click(await at(400, 350));
          await click(".property-tabs button", "道路");
          await shot("road-cards");
          assert.ok(
            await run(
              '[...document.querySelectorAll(".property-tab-pane:not([hidden]) summary")].some(e=>e.textContent==="属性")',
            ),
          );
          await click(".property-tabs button", "对象");
          assert.deepEqual(
            await run(
              '[...document.querySelectorAll(".property-tab-pane:not([hidden]) > details > summary")].map(e=>e.textContent)',
            ),
            ["对象", "属性"],
          );
          assert.equal(
            await run('document.querySelector("#resetStyle").hidden'),
            true,
          );
          await click("#fillTool");
          for (const mode of ["land", "building", "scatter"]) {
            await click('[data-fill-type="' + mode + '"]');
            assert.equal(
              await run(
                'document.querySelectorAll(".fill-tool details").length',
              ),
              0,
            );
            await shot("fill-" + mode);
          }
          return {};
        },
      );
      await check("measurement supports separate completed lines", async () => {
        await load();
        await click("#measureTool");
        await input.click(await at(100, 200));
        await input.click(await at(400, 200));
        await input.key("Enter");
        await input.click(await at(100, 400));
        await input.click(await at(400, 400));
        await input.key("Enter");
        assert.equal(
          await run('document.querySelectorAll("[data-measurement]").length'),
          2,
        );
        await shot("measure-lines");
        return {};
      });
      await check(
        "engineering candidate cancellation restores references and stays in edit mode",
        async () => {
          await load(
            "addFeature(p,'street',[{x:100,y:600},{x:900,y:600}],{id:'road',extensions:{smartRoad:{enabled:false}}});p.extensions.engineeringGuides={road:[{id:'one',type:'line',a:{x:100,y:200},b:{x:450,y:200}},{id:'two',type:'line',a:{x:650,y:100},b:{x:650,y:550}}],rail:[]};",
          );
          await input.click(await at(400, 600));
          await input.click(await at(50, 650));
          await click("#engineeringTool");
          assert.equal(
            await run(
              '!!document.querySelector("[data-engineering-guide=select]")',
            ),
            false,
          );
          await run(
            "window.originalGuides=JSON.stringify(fixture.extensions.engineeringGuides)",
          );
          await click("[data-engineering-guide=spiral]");
          await input.click(await at(250, 200));
          await input.click(await at(650, 400));
          await until(
            'document.querySelectorAll(".engineering-candidate").length>0',
          );
          assert.equal(
            await run(
              "JSON.stringify(fixture.extensions.engineeringGuides)===window.originalGuides",
            ),
            true,
            await run(
              "JSON.stringify({before:JSON.parse(window.originalGuides),after:fixture.extensions.engineeringGuides})",
            ),
          );
          await shot("engineering-candidates");
          await input.key("Escape");
          assert.equal(
            await run('document.querySelector("#engineeringOptions").hidden'),
            false,
          );
          assert.equal(
            await run(
              'document.querySelectorAll(".engineering-candidate").length',
            ),
            0,
          );
          assert.equal(
            await run(
              "JSON.stringify(fixture.extensions.engineeringGuides)===window.originalGuides",
            ),
            true,
          );
          await click("[data-engineering-guide=line]");
          await click("[data-engineering-guide=line]");
          assert.equal(
            await run(
              'document.querySelector("[data-engineering-guide=line]").classList.contains("active")',
            ),
            false,
          );
          await shot("engineering-edit");
          await click('[data-engineering-guide=spiral]');
          await input.click(await at(250, 200));
          await input.click(await at(650, 400));
          await until('document.querySelectorAll(".engineering-candidate").length>0');
          await input.key('Enter');
          await until('fixture.features.length===2');
          assert.ok(await run('fixture.extensions.engineeringGuides.road.some(g=>g.type==="spiral")'));
          await chord('ctrl+z');
          await until('__ofmpMemoryDebug().featureCount===1');
          await shot('engineering-generated-undone');
          return {};
        },
      );
      await check(
        "layer picker flips without gaps or anchor jitter",
        async () => {
          await load();
          await input.move({ x: 650, y: 260 });
          await input.key("r");
          await until('!!document.querySelector(".layer-picker")');
          const verify = async () =>
            assert.equal(
              await run(
                `(()=>{const p=document.querySelector('.layer-picker'),r=[...p.querySelectorAll(':scope > .picker-row')].map(e=>e.getBoundingClientRect());return r.every((x,i)=>!i||Math.abs(x.top-r[i-1].bottom)<0.02)&&getComputedStyle(p).backgroundColor!=='rgba(0, 0, 0, 0)'})()`,
              ),
              true,
            );
          await verify();
          await shot("picker-below", ".layer-picker");
          await input.move({ x: 650, y: 980 });
          await wait(100);
          await verify();
          await shot("picker-above", ".layer-picker");
          const before = await run(
            "document.querySelector('.layer-picker').getBoundingClientRect().top",
          );
          await input.move(await center(".layer-picker > .picker-row"));
          await wait(120);
          assert.equal(
            await run(
              "document.querySelector('.layer-picker').getBoundingClientRect().top",
            ),
            before,
          );
          await input.key("Escape");
          return {};
        },
      );
      await check(
        "new project autosaves named and untitled maps and stops on write failure",
        async () => {
          const electronDialog = require("electron").dialog,
            previous = electronDialog.showSaveDialog,
            file = path.join(output, "autosaved-before-new.ofmp");
          let dialogs = 0;
          try {
            electronDialog.showSaveDialog = async () => {
              dialogs++;
              return { canceled: false, filePath: file };
            };
            await load(
              "addFeature(p,'building'," +
                rect(100, 100, 100, 100) +
                ",{id:'preserve-building'});",
            );
            await click('#save');
            await until('document.querySelector("#saveState").textContent.includes("项目已保存")');
            await setNumber("#projectName", "新建前需要保存");
            await click("#new");
            await until('!!document.querySelector(".popup-menu")');
            assert.equal(
              JSON.parse(await fs.readFile(file, "utf8")).name,
              "新建前需要保存",
            );
            assert.equal(dialogs, 1);
            await click(".popup-menu button", "新建平面地图");
            await until('!!document.querySelector("#newMapSettings[open]")');
            await shot("new-after-save");
            await input.key("Escape");
            await setNumber("#projectName", "原文件自动更新");
            await click("#new");
            await until('!!document.querySelector(".popup-menu")');
            assert.equal(
              JSON.parse(await fs.readFile(file, "utf8")).name,
              "原文件自动更新",
            );
            assert.equal(dialogs, 1);
            await input.key("Escape");
            await load(
              "addFeature(p,'building'," +
                rect(100, 100, 100, 100) +
                ",{id:'keep-on-cancel'});",
            );
            electronDialog.showSaveDialog = async () => {throw Error('New project must not request a save path');};
            await setNumber("#projectName", "未命名项目自动保存");
            await click("#new");
            await until('!!document.querySelector(".popup-menu")');
            const recovery=path.join(output,'profile','recovery',await run('fixture.id')+'.ofmp');
            assert.equal(JSON.parse(await fs.readFile(recovery,'utf8')).name,'未命名项目自动保存');
            assert.equal(dialogs,1);await input.key('Escape');
            electronDialog.showSaveDialog=async()=>({canceled:false,filePath:file});
            await click('#save');await until('document.querySelector("#saveState").textContent.includes("项目已保存")');
            await fs.rename(file,file+'.safe-copy');await fs.mkdir(file);
            await setNumber('#projectName','保存失败保留当前项目');await click('#new');await wait(300);
            assert.equal(
              await run(
                '!!document.querySelector("#newMapSettings[open],.popup-menu")',
              ),
              false,
            );
            assert.equal(
              await run('document.querySelector("#projectName").value'),
              "保存失败保留当前项目",
            );
            assert.ok(
              await run('fixture.features.some(f=>f.id==="keep-on-cancel")'),
            );
            return {};
          } finally {
            electronDialog.showSaveDialog = previous;
          }
        },
      );
      await check('object search page size can be changed in project settings', async () => {
        await load("for(let i=0;i<5;i++)addFeature(p,'primary',[{x:100,y:100+i*100},{x:900,y:100+i*100}],{id:'search-'+i,name:'分页测试'+i,extensions:{smartRoad:{enabled:false}}});");
        await chord('ctrl+,');await until('!!document.querySelector("#projectSettings[open]")');
        await click('#projectSettings .form-tabs button','界面');
        await setNumber('#objectSearchRows',2);await click('#projectSettingsApply');
        await chord('alt+Space');await wc.debugger.sendCommand('Input.insertText',{text:'分页测试'});await wait(150);
        assert.equal(await run('document.querySelectorAll(".object-search-result").length'),2);
        assert.equal(await run('document.querySelector(".object-search-pages span").textContent'),'1 / 3 · 5 个');
        await input.key('ArrowDown');await input.key('ArrowDown');
        assert.equal(await run('document.querySelector(".object-search-pages span").textContent'),'2 / 3 · 5 个');
        await shot('object-search-page-two');await click('.object-search-result');assert.deepEqual(await run('__ofmpSelectionSummary().selected'),['search-2']);return {};
      });
      await check('contours render and edit through normal layer controls in three themes',async()=>{
        for(const theme of ['osm','gray','dark']){
          await load(`const{applyStyleBundle}=await import('./src/editor/model/style-io.js');const{stylePreset}=await import('./src/editor/model/style-resource.js');applyStyleBundle(p,stylePreset('${theme}'),{replace:true});for(let i=0;i<6;i++)addFeature(p,i%2?'contour_major':'contour',[{x:100,y:100+i*80},{x:450,y:140+i*80},{x:900,y:100+i*80}],{name:String(100+i*20)});`);
          assert.ok(await run('document.querySelectorAll("#scene [data-id]").length>=6'));await shot('contours-'+theme);
          await input.click(await at(300,123));await click('.property-tabs button','图层');await click('.layer-style-button');await until('!!document.querySelector("#layerStyle[open]")');
          await click('#layerStyle .form-tabs button','线条');await setNumber('#widthPx',2);await click('#layerStyleApply');await shot('contours-'+theme+'-edited');
          assert.equal(await run('[...document.querySelectorAll("#layerList [data-action=visible] svg")].every(e=>e.getBoundingClientRect().width<=13.1)'),true);
        }return{};
      });
      await check('transform keeps its frame while middle-button panning works',async()=>{
        await load("addFeature(p,'building',"+rect(200,200,260,180)+",{id:'transform-building'});");await input.click(await at(300,280));await click('#freeTransformTool');
        const before=await at(200,200);const point=await at(650,500);await input.drag(point,{x:point.x+100,y:point.y+65},{button:'middle'});
        const after=await at(200,200);assert.ok(Math.abs(before.x-after.x)>10);assert.ok(Math.abs(before.y-after.y)>10);assert.ok(await run('document.querySelector("#properties [data-tab=transform]").classList.contains("active")'));await shot('transform-panned');return{};
      });
      await check('compiled C++ geometry actually runs inside the packaged browser',async()=>{
        assert.equal(await run(`(async()=>{const{clip}=await import('./src/building/src/parcel-geometry.mjs');const{nativeGeometryStats}=await import('./src/geometry-native/index.mjs');const before=nativeGeometryStats.calls;clip.union([[[[0,0],[10,0],[10,10],[0,10],[0,0]]]]);return nativeGeometryStats.enabled&&nativeGeometryStats.calls>before})()`),true);return{};
      });
      await check('compiled C++ also runs inside the actual fill worker',async()=>{
        const stats=await run(`(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const{FillClient}=await import('./src/editor/fill/client.js');const p=createProject();p.extent={width:600,height:600};for(const points of [[{x:50,y:50},{x:550,y:50}],[{x:550,y:50},{x:550,y:550}],[{x:550,y:550},{x:50,y:550}],[{x:50,y:550},{x:50,y:50}]])addFeature(p,'street',points,{extensions:{smartRoad:{enabled:false}}});addFeature(p,'building',Array.from({length:100},(_,i)=>({x:350+40*Math.cos(i*Math.PI/50),y:350+40*Math.sin(i*Math.PI/50)})));const c=new FillClient();try{await c.request(p,1,{mode:'land',point:{x:200,y:200},previewOnly:true,profile:true,options:{excludeBuildings:true,excludeLand:false}},1);return window.__ofmpFillTimings.at(-1).geometry;}finally{c.close();}})()`);assert.equal(stats.enabled,true);assert.ok(stats.calls>0);assert.ok(stats.indexQueries>0);return{geometry:stats};
      });
      await check('merged road members preview and cancel through the inspector',async()=>{
        await load(`const{deriveSmartProject}=await import('./src/smart-roads/model/derived-project.js');const{detachRoadPart}=await import('./src/smart-roads/model/detach-part.js');const{connectPaths}=await import('./src/editor/geometry/connect-paths.js');const parents=[100,500].map((x,i)=>addFeature(p,'primary',[{x,y:350},{x:x+400,y:350}],{name:i?'另一主路':'合并预览主路',extensions:{smartRoad:{enabled:true,mode:'divided',forwardWidth:8,backwardWidth:8,medianWidth:3}}}));const members=parents.map(parent=>{const s=deriveSmartProject(p);return detachRoadPart(p,s,s.features.find(f=>f.extensions?.smartPart?.parent===parent.id&&f.extensions.smartPart.role==='main'));});connectPaths(p,members[0],members[1],members[0].nodes.at(-1),members[1].nodes[0]);`);
        await chord('alt+Space');await wc.debugger.sendCommand('Input.insertText',{text:'合并预览主路'});await input.key('Enter');await click('.property-tabs button','道路');
        const before=await run('JSON.stringify(fixture)');await click('[data-smart-road=mainWidth]');await chord('ctrl+a');await wc.debugger.sendCommand('Input.insertText',{text:'28'});await wait(250);assert.equal(await run('JSON.stringify(fixture)'),before);await shot('merged-member-preview');await input.key('Escape');await input.key('Tab');assert.equal(await run('JSON.stringify(fixture)'),before);await shot('merged-member-cancelled');return{};
      });
      console.log(JSON.stringify({ output, results, errors }));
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
        root,
        "release/native/OFMP-win32-x64/resources/app/electron/main.cjs",
      )
    : "../../electron/main.cjs",
);
