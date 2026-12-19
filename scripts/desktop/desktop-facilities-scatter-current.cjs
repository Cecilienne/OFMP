const { app } = require("electron"),
  fs = require("node:fs/promises"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const root = require("../helpers/project-root.cjs"),
  { createNativeInput } = require("../helpers/desktop-native-input.cjs");
const output = path.join(
  root,
  ".desktop-test/facilities-scatter-2026-10-31/ui-" + Date.now(),
);
app.setPath("userData", path.join(output, "profile"));
const timer = setTimeout(() => app.exit(2), 300000);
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
        `(()=>{const es=[...document.querySelectorAll(${JSON.stringify(selector)})],e=${text ? `es.find(e=>(e.querySelector(':scope > span')?.textContent||e.textContent).trim()===${JSON.stringify(text)})` : "es[0]"};if(!e)throw Error('missing '+${JSON.stringify(selector + " " + text)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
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
      await click(s);
      await input.key("Home");
      for (let i = 0; i < index; i++) await input.key("ArrowDown");
      await input.key("Enter");
      await wait(200);
      await input.key("Tab");
      assert.equal(
        await run(`document.querySelector(${JSON.stringify(s)}).value`),
        value,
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
      await input.key("Escape");
      await run(
        `(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:1000,height:700};p.extensions.display.snap=false;p.extensions.display.lodEnabled=false;${body};window.fixture=p;await __ofmpLoadProjectForTest(p)})()`,
      );
      await wait(300);
    };
    const rect = (x, y, w, h) =>
      `[{x:${x},y:${y}},{x:${x + w},y:${y}},{x:${x + w},y:${y + h}},{x:${x},y:${y + h}}]`;
    const context = `addFeature(p,'park',${rect(20, 300, 960, 380)},{id:'park'});for(const y of [350,450,550,625])addFeature(p,'footway',[{x:40,y},{x:960,y}],{extensions:{smartRoad:{enabled:false}}});addFeature(p,'building',${rect(450, 400, 100, 150)});addFeature(p,'water',${rect(700, 400, 100, 150)});`;
    const check = async (name, fn) => {
      if(process.env.OFMP_FACILITY_CASE&&!name.startsWith(process.env.OFMP_FACILITY_CASE))return;
      console.log("START " + name);
      try {
        results.push({ name, pass: true, ...(await fn()) });
      } catch (e) {
        await fs.writeFile(path.join(output,'failure-'+(results.length+1)+'-state.json'),JSON.stringify(await run(`(async()=>{const{fillSnapshot}=await import('./src/editor/fill/snapshot.js'),{scatterFacilities}=await import('./src/editor/scatter/generator.js');const snapshot=fillSnapshot(fixture),f=snapshot.features.find(f=>f.category==='park'),ps=f?scatterFacilities({snapshot,rings:f.rings,seed:fixture.id+':1:bench'}):null;return{fixture,status:document.querySelector('[data-fill-status]')?.textContent,direct:ps}})()`)));
        results.push({ name, pass: false, error: e.stack });
        await shot("failure-" + results.length);
      }
      console.log(JSON.stringify(results.at(-1)));
      await fs.writeFile(
        path.join(output, "results.json"),
        JSON.stringify({ results, errors }, null, 2),
      );
    };
    try {
      await fs.mkdir(output, { recursive: true });
      win.setSize(1500, 1000);
      win.setPosition(-16000, 0);
      await until('typeof __ofmpLoadProjectForTest==="function"');
      await wait(1000);
      await check(
        "all three style presets paint area icons; style dialog can disable and resize them",
        async () => {
          await load(
            `for(const [i,id]of ['parking','hospital_area','education'].entries())addFeature(p,id,[{x:60+i*310,y:60},{x:290+i*310,y:60},{x:290+i*310,y:240},{x:60+i*310,y:240}],{name:['停车场','医院','学校'][i],id});addFeature(p,'building',[{x:100,y:100},{x:260,y:100},{x:260,y:200},{x:100,y:200}]);addFeature(p,'service',[{x:70,y:150},{x:280,y:150}],{extensions:{smartRoad:{enabled:false}}});`,
          );
          for (const [preset, title] of [
            ["osm", "使用 OSM 默认样式"],
            ["gray", "使用灰色样式"],
            ["dark", "使用暗黑样式"],
          ]) {
            await click(".menu-bar > button", "样式");
            await click(".popup-menu button", title);
            await wait(300);
            assert.equal(
              await run(
                'document.querySelectorAll("#scene [data-area-icon]").length',
              ),
              2,
            );
            await shot("area-symbols-" + preset);
          }
          const hitInfo = await run(
            `(()=>{const e=document.querySelector('#scene [data-area-icon=parking]'),r=e.getBoundingClientRect(),q=new DOMPoint(r.x+r.width/2,r.y+r.height/2).matrixTransform(document.getElementById('map').getScreenCTM().inverse());return{world:{x:q.x,y:q.y},hit:__ofmpHitDebug(q),elements:document.elementsFromPoint(r.x+r.width/2,r.y+r.height/2).slice(0,5).map(el=>[el.tagName,el.getAttribute('data-id'),el.closest('[data-area-icon]')?.dataset.areaIcon]),size:{x:r.x,y:r.y,w:r.width,h:r.height}}})()`,
          );
          console.log(JSON.stringify({ hitInfo }));
          await click("#scene [data-area-icon=parking]");
          assert.deepEqual(
            await run("__ofmpSelectionSummary().selected"),
            ["parking"],
            JSON.stringify(await run("__ofmpSelectionSummary()")),
          );
          await click(".property-tabs button", "图层");
          await click(".layer-style-button");
          await until('!!document.querySelector("#layerStyle[open]")');
          await click("#layerStyle .form-tabs button", "图标");
          await click("#areaIconEnabled");
          await click("#layerStyle button", "应用");
          await wait(200);
          assert.equal(
            await run(
              'document.querySelectorAll("#scene [data-area-icon=parking]").length',
            ),
            0,
          );
          await click(".layer-style-button");
          await click("#layerStyle .form-tabs button", "图标");
          await click("#areaIconEnabled");
          await click("#areaIconSize");
          await input.keyDown("Control");
          await input.key("a");
          await input.keyUp("Control");
          await wc.debugger.sendCommand("Input.insertText", { text: "20" });
          await input.key("Tab");
          await shot("area-icon-style-control");
          await click("#layerStyle button", "应用");
          await wait(200);
          assert.equal(await run("fixture.styles.parking.areaIcon.sizePx"), 20);
          assert.equal(
            await run(
              'document.querySelectorAll("#scene [data-area-icon=parking]").length',
            ),
            1,
          );
          await click(".layer-style-button");
          await click("#layerStyle .form-tabs button", "图标");
          await click("#areaIconLargeArea");
          await setNumber("#areaIconMinZoom", 18);
          await click("#layerStyle button", "应用");
          await wait(200);
          assert.equal(
            await run(
              'document.querySelectorAll("#scene [data-area-icon=parking]").length',
            ),
            0,
          );
          await click(".layer-style-button");
          await click("#layerStyle .form-tabs button", "图标");
          await setNumber("#areaIconMinZoom", 16.5);
          await setNumber("#areaIconMaxZoom", 16.75);
          await click("#layerStyle button", "应用");
          await wait(200);
          assert.equal(
            await run(
              'document.querySelectorAll("#scene [data-area-icon=parking]").length',
            ),
            0,
          );
          await click(".layer-style-button");
          await click("#layerStyle .form-tabs button", "图标");
          await setNumber("#areaIconMaxZoom", 18);
          await setNumber("#areaIconOpacity", 0.6);
          await shot("area-icon-visibility-controls");
          await click("#layerStyle button", "应用");
          await wait(200);
          assert.equal(
            await run(
              'document.querySelectorAll("#scene [data-area-icon=parking]").length',
            ),
            1,
          );
          assert.equal(
            await run(
              'document.querySelector("#scene [data-area-icon=parking]").getAttribute("opacity")',
            ),
            "0.6",
          );
        },
      );
      await check(
        "rail layer identity is not offered as contradictory per-object properties",
        async () => {
          await load(
            `addFeature(p,'rail',[{x:100,y:150},{x:900,y:150}],{id:'rail',properties:{usage:'branch',highspeed:'yes'}});`,
          );
          await input.click(await at(500, 150));
          await click(".property-tabs button", "对象");
          assert.equal(
            await run("fixture.features[0].properties.usage"),
            "main",
          );
          assert.equal(
            await run("fixture.features[0].properties.highspeed"),
            "no",
          );
          assert.ok(
            await run(
              '![...document.querySelectorAll("#properties select,#properties input")].some(e=>["usage","highspeed","railway"].includes(e.name)||["usage","highspeed","railway"].includes(e.dataset.property))',
            ),
          );
          await shot("rail-properties");
        },
      );
      await check(
        "toolbar minimum is exactly the boundary between left and right tool groups",
        async () => {
          await load();
          await wait(250);
          const minimum = win.getMinimumSize()[0];
          assert.ok(minimum > 1000 && minimum < 1600, minimum);
          win.setSize(600, 900);
          await wait(250);
          const measured = await run(
            `(()=>{const [left,right]=document.querySelector('.canvas-bar').children;const a=left.lastElementChild.getBoundingClientRect(),b=right.firstElementChild.getBoundingClientRect();return{gap:b.left-a.right,size:getComputedStyle(left.querySelector('svg')).width,width:innerWidth}})()`,
          );
          assert.equal(measured.size, "18px");
          assert.ok(
            measured.gap >= 7 && measured.gap < 12,
            JSON.stringify(measured),
          );
          await shot("minimum-window");
          win.setSize(1500, 1000);
          await wait(200);
          return { minimum, measured };
        },
      );
      const openScatter = async (range) => {
        await click("#fillTool");
        await click("[data-fill-type=scatter]");
        await choose("[data-scatter-range]", range);
        await wait(300);
      };
      await check(
        "existing-area scatter previews exact points, commits them, rerolls, then suppresses a saturated region",
        async () => {
          await load(context);
          await openScatter("area");
          await input.move(await at(250, 590));
          await until(
            'document.querySelectorAll("[data-scatter-preview]").length>0',
          );
          const planned = await run(
            '[...document.querySelectorAll("[data-scatter-preview]")].map(e=>({x:+e.getAttribute("cx"),y:+e.getAttribute("cy")}))',
          );
          await shot("scatter-preview");
          await input.click(await at(250, 590));
          await until('fixture.features.some(f=>f.category==="bench")');
          const current = () =>
            run(
              'fixture.features.filter(f=>f.category==="bench").map(f=>fixture.nodes[f.nodes[0]])',
            );
          const placed = await current();
          assert.deepEqual(placed, planned);
          await shot("scatter-created");
          await input.key("Tab");
          await until(
            'document.querySelector("[data-fill-status]").textContent.includes("已散布")',
          );
          assert.notDeepEqual(await current(), placed);
          const count = (await current()).length;
          await input.click(await at(250, 590));
          await wait(600);
          assert.ok((await current()).length <= count + 1);
          await shot("scatter-saturation");
          const focus = (await current())[0];
          await input.drag(await at(focus.x, focus.y), await center("#map"), {
            button: "middle",
          });
          for (let i = 0; i < 8; i++) await click("#zoomIn");
          await wait(300);
          const painted = await run(
            'fixture.features.filter(f=>f.category==="bench"&&document.querySelector(`#scene [data-id="${f.id}"]`)).length',
          );
          assert.ok(
            painted > 0,
            "generated facilities must actually render at the style visibility zoom",
          );
          await shot("scatter-created-visible");
          return { count };
        },
      );
      await check(
        "drawing a scatter mask starts immediately and confirmation creates facilities inside it",
        async () => {
          await load(context);
          await openScatter("draw");
          assert.equal(await run("__ofmpSelectionSummary().tool"), "polygon");
          for (const p of [
            [30, 310],
            [970, 310],
            [970, 670],
            [30, 670],
          ])
            await input.click(await at(...p));
          await input.key("Enter");
          await until('fixture.features.some(f=>f.category==="bench")');
          const points = await run(
            'fixture.features.filter(f=>f.category==="bench").map(f=>fixture.nodes[f.nodes[0]])',
          );
          assert.ok(
            points.every(
              (p) => p.x >= 30 && p.x <= 970 && p.y >= 310 && p.y <= 670,
            ),
          );
          await shot("drawn-scatter");
          return { count: points.length };
        },
      );
      await check(
        "block scatter selects a road-bounded block and supports waste baskets",
        async () => {
          await load(
            context +
              `addFeature(p,'primary',[{x:20,y:300},{x:980,y:300},{x:980,y:680},{x:20,y:680},{x:20,y:300}],{extensions:{smartRoad:{enabled:false}}});`,
          );
          await openScatter("block");
          await choose("[data-scatter-category]", "waste_basket");
          await input.move(await at(250, 590));
          await until(
            'document.querySelectorAll("[data-scatter-preview]").length>0',
          );
          await shot("block-waste-preview");
          await input.click(await at(250, 590));
          await until('fixture.features.some(f=>f.category==="waste_basket")');
          const points = await run(
            'fixture.features.filter(f=>f.category==="waste_basket").map(f=>fixture.nodes[f.nodes[0]])',
          );
          assert.ok(
            points.every(
              (p) => p.x >= 20 && p.x <= 980 && p.y >= 300 && p.y <= 680,
            ),
          );
          return { count: points.length };
        },
      );
      await check(
        "signals use built-up range, show real topology anchors and suppress a second click",
        async () => {
          await load(
            `addFeature(p,'residential',${rect(20, 20, 960, 660)});for(const x of [100,350,650,900])addFeature(p,'primary',[{x,y:30},{x,y:670}],{extensions:{smartRoad:{enabled:false}}});for(const y of [100,250,400,550])addFeature(p,'secondary',[{x:30,y},{x:970,y}],{extensions:{smartRoad:{enabled:false}}});`,
          );
          await openScatter("block");
          await choose("[data-scatter-category]", "traffic_signals");
          assert.equal(
            await run('document.querySelector("[data-scatter-range]").value'),
            "built",
          );
          await click(".fill-advanced summary");
          assert.equal(
            await run(
              'getComputedStyle(document.querySelector("[data-scatter-density]").closest("label")).display',
            ),
            "none",
          );
          assert.equal(
            await run(
              'getComputedStyle(document.querySelector("[data-scatter-seed]").closest("label")).display',
            ),
            "none",
          );
          await input.move(await at(500, 350));
          await until(
            'document.querySelectorAll("[data-scatter-preview]").length===16',
          );
          await shot("signals-preview");
          await input.click(await at(500, 350));
          await until(
            'fixture.features.filter(f=>f.category==="traffic_signals").length===16',
          );
          const fixed = await run(
            'fixture.features.filter(f=>f.category==="traffic_signals").map(f=>({id:f.id,point:fixture.nodes[f.nodes[0]]}))',
          );
          for (const key of ["Tab", "Enter", "Tab"]) {
            await input.key(key);
            await wait(100);
          }
          assert.deepEqual(
            await run(
              'fixture.features.filter(f=>f.category==="traffic_signals").map(f=>({id:f.id,point:fixture.nodes[f.nodes[0]]}))',
            ),
            fixed,
          );
          await input.click(await at(500, 350));
          await wait(500);
          assert.equal(
            await run(
              'fixture.features.filter(f=>f.category==="traffic_signals").length',
            ),
            16,
          );
          await shot("signals-created");
          return { count: 16 };
        },
      );
      await check(
        "crosswalk scatter follows ground pedestrian intersections",
        async () => {
          await load(
            `addFeature(p,'residential',${rect(20, 20, 960, 660)});addFeature(p,'primary',[{x:30,y:350},{x:970,y:350}],{extensions:{smartRoad:{enabled:false}}});for(const x of [200,500,800])addFeature(p,'footway',[{x,y:100},{x,y:600}],{extensions:{smartRoad:{enabled:false}}});`,
          );
          await openScatter("built");
          await choose("[data-scatter-category]", "crossing");
          if (!(await run('document.querySelector(".fill-advanced").open')))
            await click(".fill-advanced summary");
          await setNumber("[data-scatter-density]", 10);
          assert.equal(
            await run(
              'Number(document.querySelector("[data-scatter-density]").value)',
            ),
            10,
          );
          await input.move(await at(500, 200));
          await until(
            'document.querySelectorAll("[data-scatter-preview]").length===3',
          );
          await input.click(await at(500, 200));
          await until(
            'fixture.features.filter(f=>f.category==="crossing").length===3',
          );
          await shot("crossings-created");
          return { count: 3 };
        },
      );
      await check(
        "actual OSM neighbourhood hosts cafes, restaurants and ATMs through native fill controls",
        async () => {
          const source = JSON.parse(
            await fs.readFile(
              path.join(
                root,
                ".desktop-test/scatter-context-2026-10-31/tokyo.fixture.json",
              ),
              "utf8",
            ),
          );
          const body = `const fixtureData=${JSON.stringify(source)};const outer=fixtureData.rings[0],minX=Math.min(...outer.map(p=>p.x)),minY=Math.min(...outer.map(p=>p.y));p.extent={width:fixtureData.extent.width,height:fixtureData.extent.height};const shift=q=>({x:q.x-minX,y:q.y-minY});for(const f of fixtureData.features){const cat=f.role==='building'?({retail:'building_retail',mall:'building_retail',department_store:'building_retail',hotel:'building_hotel',supermarket:'building_supermarket',commercial:'building_commercial',office:'building_office',housing:'apartments',industrial:'warehouse',public:'building_civic',bank:'building_commercial'}[f.hostUse]||'building'):f.category;const pts=f.rings[0].map(shift);if(f.geometry==='polygon'&&pts[0].x===pts.at(-1).x&&pts[0].y===pts.at(-1).y)pts.pop();const added=addFeature(p,cat,pts,{id:f.id,properties:f.hostUse==='retail'?{building:'retail',shop:'yes'}:f.hostUse==='department_store'?{shop:'department_store'}:{},style:f.geometry==='line'&&f.widthM>0?{widthM:f.widthM}:{},extensions:{smartRoad:{enabled:false}}});if(f.rings.length>1)added.holes=f.rings.slice(1).map(r=>r.slice(0,-1).map(q=>{const id=crypto.randomUUID();p.nodes[id]=shift(q);return id;}));}for(const q of fixtureData.observed.bank)addFeature(p,'bank',[shift(q)]);`;
          await load(
            body +
              `addFeature(p,'residential',[{x:0,y:0},{x:p.extent.width,y:0},{x:p.extent.width,y:p.extent.height},{x:0,y:p.extent.height}]);`,
          );
          await openScatter("area");
          const counts = {};
          for (const category of ["cafe", "restaurant", "atm"]) {
            await choose("[data-scatter-category]", category);
            await input.move(
              await at(source.extent.width / 2, source.extent.height / 2),
            );
            const start = Date.now();
            await until(
              'document.querySelectorAll("[data-scatter-preview]").length>0',
            );
            const preview = await run(
              'document.querySelectorAll("[data-scatter-preview]").length',
            );
            await shot("osm-" + category + "-preview");
            await input.click(
              await at(source.extent.width / 2, source.extent.height / 2),
            );
            await until(
              `fixture.features.some(f=>f.category===${JSON.stringify(category)})`,
            );
            const actual = await run(
              `fixture.features.filter(f=>f.category===${JSON.stringify(category)}).length`,
            );
            assert.equal(actual, preview);
            counts[category] = { count: actual, elapsedMs: Date.now() - start };
            await shot("osm-" + category + "-created");
          }
          assert.ok(
            await run(
              'fixture.features.filter(f=>f.category==="cafe").length>0',
            ),
          );
          await input.key("Escape");
          const target = await run(
            '(()=>{const f=fixture.features.find(f=>f.category==="restaurant");return fixture.nodes[f.nodes[0]]})()',
          );
          const mapCenter = () =>
            run(
              '(()=>{const r=document.getElementById("map").getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()',
            );
          const pan = async () => {
            for (let i = 0; i < 35; i++) {
              const a = await at(target.x, target.y),
                b = await mapCenter(),
                dx = b.x - a.x,
                dy = b.y - a.y;
              if (Math.hypot(dx, dy) < 3) return;
              await input.drag(
                b,
                {
                  x: b.x + Math.max(-220, Math.min(220, dx)),
                  y: b.y + Math.max(-160, Math.min(160, dy)),
                },
                { button: "middle", steps: 4 },
              );
            }
          };
          await pan();
          while (
            (await run('document.getElementById("map").getScreenCTM().a')) < 4
          ) {
            await input.wheel(await mapCenter(), -100);
            await wait(60);
          }
          await pan();
          await wait(400);
          assert.ok(
            await run(
              'document.querySelectorAll("[data-id][data-marker], [data-source-point]").length>0 || document.getElementById("map").innerHTML.includes("restaurant")',
            ),
          );
          await shot("osm-commercial-visible");
          return { counts };
        },
      );
      console.log(JSON.stringify({ output, results, errors }));
      clearTimeout(timer);
      app.exit(results.every((r) => r.pass) && !errors.length ? 0 : 1);
    } catch (e) {
      console.error(e);
      clearTimeout(timer);
      app.exit(1);
    }
  }),
);
require(
  process.env.OFMP_FACILITIES_PACKAGED
    ? path.join(
        root,
        "release/1.0.0/OFMP-win32-x64/resources/app/electron/main.cjs",
      )
    : "../../electron/main.cjs",
);
