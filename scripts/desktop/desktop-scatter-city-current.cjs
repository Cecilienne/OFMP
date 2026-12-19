const { app } = require("electron"),
  fs = require("node:fs/promises"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const root = require("../helpers/project-root.cjs"),
  { createNativeInput } = require("../helpers/desktop-native-input.cjs");
const output = path.join(
  root,
  ".desktop-test/scatter-city-2026-10-31/native-" + Date.now(),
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
      if(process.env.OFMP_CITY_CASE&&!name.startsWith(process.env.OFMP_CITY_CASE))return;
      console.log("START " + name);
      try {
        results.push({ name, pass: true, ...(await fn()) });
      } catch (e) {
        results.push({ name, pass: false, error: e.stack,workerEvents:await run('window.__scatterWorkerEvents'),status:await run('document.querySelector("[data-fill-status]")?.textContent') });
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
      await run(`(()=>{window.__scatterWorkerEvents=[];const Native=Worker;window.Worker=class extends Native{constructor(...args){super(...args);this.addEventListener('message',e=>__scatterWorkerEvents.push({reply:e.data.id,error:e.data.error,result:e.data.result?{kind:e.data.result.kind,count:e.data.result.scatter?.length}:undefined}));this.addEventListener('error',e=>__scatterWorkerEvents.push({error:e.message}));}postMessage(m,...args){__scatterWorkerEvents.push({post:m.id,mode:m.mode,type:m.type,category:m.facilityCategory,all:m.scatterCategories?.length});return super.postMessage(m,...args);}}})()`);
      const openScatter = async () => {
        await input.key("Escape");
        await click("#layerSearch");
        await input.keyDown("Control");
        await input.key("a");
        await input.keyUp("Control");
        await wc.debugger.sendCommand("Input.insertText", { text: "长椅" });
        await click('[data-category="bench"] .layer-name');
        await input.key("f");
        await until('!!document.querySelector("[data-fill-type=scatter]")');
        await click("[data-fill-type=scatter]");
        await until('!!document.querySelector("[data-scatter-range]")');
      };
      const synthetic = `p.extent={width:4000,height:1000};addFeature(p,'residential',[{x:30,y:30},{x:1800,y:30},{x:1800,y:900},{x:30,y:900}],{id:'city-a'});addFeature(p,'residential',[{x:3000,y:30},{x:3900,y:30},{x:3900,y:900},{x:3000,y:900}],{id:'city-b'});for(const y of [150,300,450,600,750])addFeature(p,'footway',[{x:60,y},{x:1750,y}],{extensions:{smartRoad:{enabled:false}}});`;
      await check(
        "built-up is the default, viewport range is gone, facility selects retain the fill page",
        async () => {
          await load(synthetic);
          await openScatter();
          assert.equal(
            await run('document.querySelector("[data-scatter-range]").value'),
            "built",
          );
          assert.ok(
            !(await run(
              '[...document.querySelector("[data-scatter-range]").options].some(o=>o.value==="view")',
            )),
          );
          for (const type of [
            "restaurant",
            "atm",
            "bus_stop",
            "traffic_signals",
            "bench",
          ]) {
            await choose("[data-scatter-category]", type);
            assert.equal(
              await run(
                'document.querySelector(".property-tabs .active").dataset.tab',
              ),
              "fill",
            );
            assert.ok(
              await run(
                'document.querySelector("[data-scatter-category]").getClientRects().length>0',
              ),
            );
          }
          await shot("range-and-facility-controls");
          return {};
        },
      );
      await check(
        "built city coverage persists per type, skips the finished city, and undo restores the unprocessed range",
        async () => {
          await input.move(await at(600, 500));
          await until(
            'document.querySelectorAll("[data-scatter-preview]").length>0',
          );
          const before = await run(
            'document.querySelectorAll("[data-scatter-preview]").length',
          );
          await shot("built-area-preview");
          await input.click(await at(600, 500));
          await until('fixture.features.some(f=>f.category==="bench")');
          assert.ok(
            await run(
              'fixture.extensions.facilityScatter.areas.some(a=>a.category==="bench")',
            ),
          );
          await input.move(await at(650, 500));
          await until(
            'document.querySelector("[data-fill-status]").textContent.includes("已完成本类")',
          );
          await shot("already-scattered-excluded");
          await choose("[data-scatter-category]", "waste_basket");
          await input.move(await at(600, 500));
          await until(
            'document.querySelectorAll("[data-scatter-preview]").length>0',
          );
          await shot("another-type-still-available");
          await input.keyDown("Control");
          await input.key("z");
          await input.keyUp("Control");
          await wait(250);
          await choose("[data-scatter-category]", "bench");
          await input.move(await at(600, 500));
          await until(
            'document.querySelectorAll("[data-scatter-preview]").length>0',
          );
          assert.equal(
            await run(
              '__ofmpInputDebug().featureNodes.filter(f=>f.category==="bench").length',
            ),
            0,
          );
          return { previewCount: before };
        },
      );
      await check(
        "explicit area chooses the smaller containing polygon; built coverage resets per type and survives reload",
        async () => {
          await load(
            `addFeature(p,'residential',${rect(20, 20, 960, 660)});${context}`,
          );
          await openScatter();
          await choose("[data-scatter-category]", "bench");
          await choose("[data-scatter-range]", "area");
          await input.move(await at(250, 590));
          await until(
            'document.querySelectorAll("[data-scatter-preview]").length>0',
          );
          const outline = await run(
            'document.querySelector("[data-fill-preview=scatter]").getAttribute("d")',
          );
          assert.ok(
            outline.includes("300"),
            "selected the underlying residential region instead of the smaller park",
          );
          await input.click(await at(250, 590));
          await until('fixture.features.some(f=>f.category==="bench")');
          const coverage = await run(
            'fixture.extensions.facilityScatter.areas.find(a=>a.category==="bench").parts',
          );
          assert.ok(coverage.flat(2).every((p) => p.y >= 300));
          await run(
            "window.savedScatter=JSON.stringify(fixture);__ofmpLoadProjectForTest(window.fixture=JSON.parse(savedScatter))",
          );
          await wait(300);
          await openScatter();
          await choose("[data-scatter-category]", "bench");
          await choose("[data-scatter-range]", "built");
          await input.move(await at(250, 590));
          await until(
            'document.querySelector("[data-fill-status]").textContent.includes("预览" )',
          );
          assert.ok(
            await run(
              "JSON.stringify(fixture.extensions.facilityScatter.areas)===JSON.stringify(JSON.parse(savedScatter).extensions.facilityScatter.areas)",
            ),
          );
          await click(".fill-advanced summary");
          assert.equal(
            await run(
              'document.querySelector("[data-scatter-reset]").disabled',
            ),
            false,
          );
          await click("[data-scatter-reset]");
          assert.ok(
            await run(
              '!fixture.extensions.facilityScatter.areas.some(a=>a.category==="bench")',
            ),
          );
          assert.ok(
            await run('fixture.features.some(f=>f.category==="bench")'),
          );
          await shot("explicit-area-and-reset");
          return {};
        },
      );
      await check(
        "drawing a scope starts at once and Tab confirms it",
        async () => {
          await load(context);
          await openScatter();
          await choose("[data-scatter-category]", "bench");
          await choose("[data-scatter-range]", "draw");
          assert.equal(await run("__ofmpSelectionSummary().tool"), "polygon");
          for (const q of [
            [30, 310],
            [970, 310],
            [970, 670],
            [30, 670],
          ])
            await input.click(await at(...q));
          await input.key("Tab");
          await until('fixture.features.some(f=>f.category==="bench")');
          assert.ok(
            await run(
              'fixture.features.filter(f=>f.category==="bench").every(f=>{const p=fixture.nodes[f.nodes[0]];return p.x>=30&&p.x<=970&&p.y>=310&&p.y<=670})',
            ),
          );
          await shot("draw-scope-tab");
          return {};
        },
      );
      await check(
        "the reported one-way T remains unregulated; a genuine two-way crossing gets a fixed signal",
        async () => {
          for (const [name, oneway, expected] of [
            ["oneway", "-1", 0],
            ["two-way", "no", 1],
          ]) {
            await load(
              `addFeature(p,'residential',[{x:20,y:20},{x:980,y:20},{x:980,y:680},{x:20,y:680}]);addFeature(p,'primary',[{x:40,y:400},{x:960,y:400}],{properties:{oneway:${JSON.stringify(oneway)}},extensions:{smartRoad:{enabled:false}}});addFeature(p,'tertiary',[{x:500,y:400},{x:500,y:50}],{properties:{oneway:${JSON.stringify(name === "oneway" ? "yes" : "no")}},extensions:{smartRoad:{enabled:false}}});`,
            );
            await openScatter();
            await choose("[data-scatter-category]", "traffic_signals");
            await input.move(await at(600, 500));
            await until(
              'document.querySelector("[data-fill-status]").textContent.includes("预览 ' +
                expected +
                ' 个")&&document.querySelectorAll("[data-scatter-preview]").length==='+expected,
            );
            assert.equal(
              await run(
                'document.querySelectorAll("[data-scatter-preview]").length',
              ),
              expected,
            );
            await shot("signals-" + name + "-T");
          }
          return {};
        },
      );
      await check(
        "bus stops occupy outer passenger curbs on a pair of ordinary opposing one-way roads",
        async () => {
          await load(
            `p.extent={width:3200,height:800};addFeature(p,'residential',[{x:20,y:20},{x:3180,y:20},{x:3180,y:780},{x:20,y:780}]);for(const [id,y,oneway]of [['east',320,'yes'],['west',280,'-1']])addFeature(p,'primary',[{x:30,y},{x:3170,y}],{id,properties:{oneway},style:{widthM:12},extensions:{smartRoad:{enabled:false}}});addFeature(p,'motorway',[{x:30,y:600},{x:3170,y:600}],{style:{widthM:24},extensions:{smartRoad:{enabled:false}}});`,
          );
          await openScatter();
          await choose("[data-scatter-category]", "bus_stop");
          await input.move(await at(1600, 450));
          await until(
            'document.querySelectorAll("[data-scatter-preview]").length>0',
          );
          const expected = await run(
            'document.querySelectorAll("[data-scatter-preview]").length',
          );
          await shot("bus-pair-preview");
          await input.click(await at(1600, 450));
          await until('fixture.features.some(f=>f.category==="bus_stop")');
          const points = await run(
            'fixture.features.filter(f=>f.category==="bus_stop").map(f=>fixture.nodes[f.nodes[0]])',
          );
          assert.equal(points.length, expected);
          assert.ok(points.every((p) => p.y < 274 || (p.y > 326 && p.y < 370)));
          await shot("bus-pair-created");
          return { count: points.length };
        },
      );
      const mapCenter = () =>
        run(
          '(()=>{const r=document.getElementById("map").getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()',
        );
      const pan = async (q) => {
        for (let i = 0; i < 70; i++) {
          const a = await at(q.x, q.y),
            b = await mapCenter(),
            dx = b.x - a.x,
            dy = b.y - a.y;
          if (Math.hypot(dx, dy) < 3) return;
          await input.drag(
            b,
            {
              x: b.x + Math.max(-260, Math.min(260, dx)),
              y: b.y + Math.max(-180, Math.min(180, dy)),
            },
            { button: "middle", steps: 3 },
          );
        }
        throw Error("pan did not settle");
      };
      await check(
        "actual saved city scatters facilities over the entire built-up area and the preview is independent of the viewport",
        async () => {
          const source = await fs.readFile(
            path.join(
              root,
              process.env.OFMP_SCATTER_SOURCE ||
                ".desktop-test/scatter-city-2026-10-31/source.ofmp",
            ),
            "utf8",
          );
          await input.key("Escape");
          await run(
            `window.fixture=${source};__ofmpLoadProjectForTest(fixture)`,
          );
          console.log('CITY loaded');
          await wait(600);
          await pan({ x: 14500, y: 10900 });
          for (let zoomStep=0;zoomStep<40&&
            (await run('document.getElementById("map").getScreenCTM().a')) < 0.3
          ;zoomStep++) {
            await input.wheel(await mapCenter(), -100);
            await wait(60);
          }
          await pan({ x: 14500, y: 10900 });
          console.log('CITY positioned');
          await openScatter();
          console.log('CITY scatter opened');
          const counts = {};
          for (const category of [
            "restaurant",
            "cafe",
            "fast_food",
            "clothes",
            "atm",
            "bus_stop",
            "bench",
            "traffic_signals",
          ]) {
            console.log('CITY category',category);
            await choose("[data-scatter-category]", category);
            assert.equal(
              await run(
                'document.querySelector(".property-tabs .active").dataset.tab',
              ),
              "fill",
            );
            await input.move(await at(14500, 10900));
            const start = Date.now();
            await until(
              'document.querySelectorAll("[data-scatter-preview]").length>0',
            );
            const count = await run(
              'document.querySelectorAll("[data-scatter-preview]").length',
            );
            const outline = await run(
              'document.querySelector("[data-fill-preview=scatter]").getAttribute("d")',
            );
            await shot("city-" + category + "-preview");
            if (category === "restaurant") {
              await input.wheel(await mapCenter(), -100);
              await wait(150);
              await pan({ x: 14500, y: 10900 });
              assert.equal(
                await run(
                  'document.querySelector("[data-fill-preview=scatter]").getAttribute("d")',
                ),
                outline,
                "viewport changed the selected city",
              );
            }
            const ids = await run(
              "__ofmpInputDebug().featureNodes.map(f=>f.id)",
            );
            await input.click(await at(14500, 10900));
            await until(
              `__ofmpInputDebug().featureNodes.filter(f=>f.category===${JSON.stringify(category)}&&!${JSON.stringify(ids)}.includes(f.id)).length>0`,
            );
            const created = await run(
              `__ofmpInputDebug().featureNodes.filter(f=>f.category===${JSON.stringify(category)}&&!${JSON.stringify(ids)}.includes(f.id)).length`,
            );
            assert.equal(created, count);
            counts[category] = { count, ms: Date.now() - start };
            await shot("city-" + category + "-created");
            if (category === "restaurant") {
              const mall = await run(
                '(async()=>{const {containsPoint}=await import("./src/editor/geometry/rings.js");const restaurants=fixture.features.filter(f=>f.category==="restaurant"&&f.extensions?.scatter).map(f=>fixture.nodes[f.nodes[0]]);return fixture.features.filter(f=>f.category==="building_retail").map(f=>{const ps=f.nodes.map(id=>fixture.nodes[id]),xs=ps.map(p=>p.x),ys=ps.map(p=>p.y),w=Math.max(...xs)-Math.min(...xs),h=Math.max(...ys)-Math.min(...ys);return{id:f.id,x:(Math.max(...xs)+Math.min(...xs))/2,y:(Math.max(...ys)+Math.min(...ys))/2,size:w*h,count:restaurants.filter(p=>containsPoint(fixture,f,p)).length}}).sort((a,b)=>(Number(b.id==="30fee150-9b7f-4372-9a5e-d78ca17c0bff")-Number(a.id==="30fee150-9b7f-4372-9a5e-d78ca17c0bff"))||b.size-a.size)[0]})()',
              );
              assert.ok(
                mall,
                "missing feedback mall",
              );
              counts.mallDetail = mall;
              const overview = await run(
                'document.getElementById("map").getScreenCTM().a',
              );
              await pan(mall);
              while (
                (await run('document.getElementById("map").getScreenCTM().a')) <
                3
              ) {
                await input.wheel(await mapCenter(), -100);
                await wait(50);
              }
              await pan(mall);
              await shot("city-restaurant-mall-detail");
              while (
                (await run('document.getElementById("map").getScreenCTM().a')) >
                overview * 1.01
              ) {
                await input.wheel(await mapCenter(), 100);
                await wait(50);
              }
              await pan({ x: 14500, y: 10900 });
            }
            await input.move(await at(14510, 10900));
            await until(
              'document.querySelector("[data-fill-status]").textContent.includes("已完成本类")',
            );
          }
          await input.key("Escape");
          if (counts.mallDetail) {
            const overview = await run(
              'document.getElementById("map").getScreenCTM().a',
            );
            await pan(counts.mallDetail);
            while (
              (await run('document.getElementById("map").getScreenCTM().a')) < 3
            ) {
              await input.wheel(await mapCenter(), -100);
              await wait(50);
            }
            await pan(counts.mallDetail);
            await shot("city-mall-mixed-detail");
            await shot("city-mall-map", "#map");
            while (
              (await run('document.getElementById("map").getScreenCTM().a')) >
              overview * 1.01
            ) {
              await input.wheel(await mapCenter(), 100);
              await wait(50);
            }
          }
          const q = await run(
            '(()=>{const f=fixture.features.find(f=>f.category==="bus_stop"&&f.extensions?.scatter);return fixture.nodes[f.nodes[0]]})()',
          );
          const row = await run(
            '(()=>{const markers=fixture.features.filter(f=>f.extensions?.scatter?.host);return fixture.features.filter(f=>["building","apartments","building_commercial"].includes(f.category)).map(f=>{const ps=f.nodes.map(id=>fixture.nodes[id]),xs=ps.map(p=>p.x),ys=ps.map(p=>p.y),w=Math.max(...xs)-Math.min(...xs),h=Math.max(...ys)-Math.min(...ys),count=markers.filter(p=>p.extensions.scatter.host===f.id).length;return{id:f.id,x:(Math.max(...xs)+Math.min(...xs))/2,y:(Math.max(...ys)+Math.min(...ys))/2,w,h,count}}).filter(p=>p.count>=2&&Math.max(p.w,p.h)<140&&Math.max(p.w,p.h)>2*Math.min(p.w,p.h)).sort((a,b)=>b.count-a.count)[0]})()',
          );
          if (row) {
            await pan(row);
            while (
              (await run('document.getElementById("map").getScreenCTM().a')) < 4
            ) {
              await input.wheel(await mapCenter(), -100);
              await wait(50);
            }
            await pan(row);
            await shot("city-shopfront-row-detail");
            counts.rowDetail = row;
          }
          const neighbourhoods = await run(
            `(()=>{const groups={housing:['house','apartments'],office:['building_office'],commercial:['building_commercial'],ordinary:['building']},markers=fixture.features.filter(f=>f.extensions?.scatter?.host),counts=new Map();for(const f of markers)counts.set(f.extensions.scatter.host,(counts.get(f.extensions.scatter.host)||0)+1);return Object.entries(groups).flatMap(([group,ids])=>{const candidates=fixture.features.filter(f=>ids.includes(f.category)&&counts.has(f.id)).map(f=>{const ps=f.nodes.map(id=>fixture.nodes[id]),xs=ps.map(p=>p.x),ys=ps.map(p=>p.y);return{group,id:f.id,x:(Math.min(...xs)+Math.max(...xs))/2,y:(Math.min(...ys)+Math.max(...ys))/2,count:counts.get(f.id)}}).sort((a,b)=>a.x-b.x||a.y-b.y);return candidates.length?[candidates[Math.floor(candidates.length/2)]]:[]})})()`,
          );
          for (const scene of neighbourhoods) {
            while (
              (await run('document.getElementById("map").getScreenCTM().a')) >
              4.5
            ) {
              await input.wheel(await mapCenter(), 100);
              await wait(40);
            }
            while (
              (await run('document.getElementById("map").getScreenCTM().a')) < 3
            ) {
              await input.wheel(await mapCenter(), -100);
              await wait(40);
            }
            await pan(scene);
            await shot("city-neighbourhood-" + scene.group);
            await shot("city-neighbourhood-" + scene.group+"-map", "#map");
          }
          assert.ok(
            neighbourhoods.length >= 2,
            "need multiple non-mall neighbourhoods for visual review",
          );
          counts.neighbourhoods = neighbourhoods;
          await fs.writeFile(
            path.join(output, "scatter-demo.ofmp"),
            await run(
              'JSON.stringify({...fixture,id:crypto.randomUUID(),name:"设施散布验收示例（存档副本）"})',
            ),
          );
          await pan(q);
          while (
            (await run('document.getElementById("map").getScreenCTM().a')) < 4
          ) {
            await input.wheel(await mapCenter(), -100);
            await wait(40);
          }
          await pan(q);
          await shot("city-bus-curb-detail");
          return { counts };
        },
      );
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
        "release/1.0.0/OFMP-win32-x64/resources/app/electron/main.cjs",
      )
    : "../../electron/main.cjs",
);
