const { selectPlanetProjection } = require('../helpers/desktop-planet-controls.cjs');
const { app, dialog } = require("electron");
const fs = require("node:fs/promises"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const root = require("../helpers/project-root.cjs"),
  { createNativeInput } = require("../helpers/desktop-native-input.cjs");
const sourcePath =
  process.env.OFMP_COMPLEX_PROJECT || "C:/Users/18169/Downloads/玭城.ofmp";
const output = path.join(
  root,
  ".desktop-test",
  "planet-performance-" + Date.now(),
);
app.setPath("userData", path.join(output, "profile"));
// Keep covered test windows rendering normally while screenshots and logs are
// inspected in Codex. These flags affect test scheduling, never map quality.
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
app.commandLine.appendSwitch("disable-background-timer-throttling");
app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");
dialog.showSaveDialog = async () => ({
  canceled: false,
  filePath: path.join(output, "stress.ofmp"),
});
const timer = setTimeout(() => {
  console.error("Stress timeout");
  app.exit(2);
}, 900000);
app.on("browser-window-created", (_, win) =>
  win.webContents.once("did-finish-load", async () => {
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    const input = await createNativeInput(wc),
      run = (c) => wc.executeJavaScript(c),
      wait = (ms = 150) => new Promise((r) => setTimeout(r, ms)),
      results = [],
      errors = [];
    wc.on("console-message", (...args) => {
      const e = args[0];
      if ((e.level || args[1]) === "error" || (e.level || args[1]) >= 3) {
        errors.push(e.message || args[2]);
        console.error(errors.at(-1));
      }
    });
    const until = async (expression, limit = 600) => {
      for (let n = 0; n < limit; n++) {
        if (await run(expression)) return;
        await wait(100);
      }
      throw Error("Timeout " + expression);
    };
    const click = async (selector) => {
      const p = await run(
        `(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Missing '+${JSON.stringify(selector)});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
      );
      await input.click(p);
      await wait();
    };
    const fill = async (selector, value) => {
      await click(selector);
      await input.keyDown("Control");
      await input.key("a");
      await input.keyUp("Control");
      await wc.debugger.sendCommand("Input.insertText", {
        text: String(value),
      });
    };
    const file = async (selector, filePath) => {
      const doc = await wc.debugger.sendCommand("DOM.getDocument");
      const q = await wc.debugger.sendCommand("DOM.querySelector", {
        nodeId: doc.root.nodeId,
        selector,
      });
      assert.ok(q.nodeId, selector);
      await wc.debugger.sendCommand("DOM.setFileInputFiles", {
        nodeId: q.nodeId,
        files: [filePath],
      });
    };
    const report = async (row) => {
      results.push(row);
      console.log(JSON.stringify(row));
      await fs.writeFile(
        path.join(output, "results.json"),
        JSON.stringify({ sourcePath, results, errors }, null, 2),
      );
    };
    const selectProjection = async (value) => {
      if (await run(`!document.querySelector('.planet-globe').hidden`))
        await selectPlanetProjection(run, 'last-map');
      await click('#planetProjection');
      await input.key("Home");
      for (let n = 0; n < ["mercator", "north", "south"].indexOf(value); n++)
        await input.key("ArrowDown");
      await input.key("Enter");
      await until(
        `document.querySelector('.planet-globe').__planetViewportProbe().projection===${JSON.stringify(value)}`,
      );
    };
    const focusRegion = async (longitude, latitude) => {
      const dense = await run(
        `(()=>{const bins=new Map();for(const f of Object.values(window.stressPlanet.extensions.planetAtlas.features)){if(f.extensions?.svgSource)continue;const b=f.geoBounds,x=(b.west+b.east)/2,y=(b.south+b.north)/2;if(Math.abs(x-(${longitude}))>2||Math.abs(y-(${latitude}))>2)continue;const key=Math.round(x/.005)+':'+Math.round(y/.005),v=bins.get(key)||{n:0,x:0,y:0};v.n++;v.x+=x;v.y+=y;bins.set(key,v)}const best=[...bins.values()].sort((a,b)=>b.n-a.n)[0];return best?{longitude:best.x/best.n,latitude:best.y/best.n,count:best.n}:null})()`,
      );
      assert.ok(dense?.count > 20, JSON.stringify(dense));
      longitude = dense.longitude;
      latitude = dense.latitude;
      const r = await run(
        `(()=>{const r=document.getElementById('map').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2,w:r.width,h:r.height}})()`,
      );
      const globe = await run(
        `!document.querySelector('.planet-globe').hidden`,
      );
      if (globe) {
        const state = await run(`window.stressPlanet.extensions.planet`);
        await input.drag(
          r,
          {
            x: r.x + ((state.longitude - longitude) * state.zoom) / 0.25,
            y: r.y + ((latitude - state.latitude) * state.zoom) / 0.25,
          },
          { button: "middle", steps: 8 },
        );
      } else {
        for (let n = 0; n < 100; n++) {
          if (
            await run(
              `document.querySelector('.planet-globe').__planetViewportProbe().w>=2*Math.PI*window.stressPlanet.extensions.planet.radius`,
            )
          )
            break;
          await input.wheel(r, 100);
        }
        const target = await run(
          `(async()=>{const{projectCoordinate}=await import('./src/planet/coordinates.js'),v=document.querySelector('.planet-globe').__planetViewportProbe(),q=projectCoordinate(${longitude},${latitude},{...window.stressPlanet.extensions.planet,editorProjection:v.projection});return{x:(v.x+v.w/2-q.x)/v.w*${r.w},y:(v.y+v.h/2-q.y)/v.h*${r.h}}})()`,
        );
        await input.drag(
          r,
          { x: r.x + target.x, y: r.y + target.y },
          { button: "middle", steps: 8 },
        );
      }
      const recenter = async () => {
        if (globe) return;
        const d = await run(
          `(async()=>{const{projectCoordinate}=await import('./src/planet/coordinates.js'),v=document.querySelector('.planet-globe').__planetViewportProbe(),q=projectCoordinate(${longitude},${latitude},{...window.stressPlanet.extensions.planet,editorProjection:v.projection});return{x:(v.x+v.w/2-q.x)/v.w*${r.w},y:(v.y+v.h/2-q.y)/v.h*${r.h}}})()`,
        );
        if (Math.hypot(d.x, d.y) > 1)
          await input.drag(
            r,
            {
              x: r.x + Math.max(-r.w * 0.4, Math.min(r.w * 0.4, d.x)),
              y: r.y + Math.max(-r.h * 0.4, Math.min(r.h * 0.4, d.y)),
            },
            { button: "middle", steps: 2, settle: 20 },
          );
      };
      // Keep all native pan endpoints inside the viewport. At a hemisphere
      // switch the requested center can be several screen widths away; one
      // oversized drag is not a reliable focus operation on Windows.
      if(!globe)for(let n=0;n<20;n++)await recenter();
      for (let n = 0; n < 100; n++) {
        if (n % 5 === 0) await recenter();
        if (
          await run(
            `(!document.querySelector('.planet-globe').hidden?Math.log2(window.stressGlobe.screenScale(window.stressPlanet.extensions.planet)*156543.033928):Number(document.getElementById('zoomLabel').textContent.match(/Z ([-\\d.]+)/)[1]))>=14`,
          )
        )
          break;
        const anchor=globe?r:await run(`(async()=>{const{projectCoordinate}=await import('./src/planet/coordinates.js'),v=document.querySelector('.planet-globe').__planetViewportProbe(),q=projectCoordinate(${longitude},${latitude},{...window.stressPlanet.extensions.planet,editorProjection:v.projection});return{x:${r.x}+Math.max(-${r.w}*.45,Math.min(${r.w}*.45,(q.x-v.x-v.w/2)/v.w*${r.w})),y:${r.y}+Math.max(-${r.h}*.45,Math.min(${r.h}*.45,(q.y-v.y-v.h/2)/v.h*${r.h}))}})()`);
        await input.wheel(anchor, -100);
      }
      for (let n = 0; n < 5; n++) await recenter();
      await wait(900);
      const state = await run(
        `(()=>{const v=document.querySelector('.planet-globe').__planetViewportProbe(),r=document.getElementById('map').getBoundingClientRect();return{zoom:Number(document.getElementById('zoomLabel').textContent.match(/Z ([-\\d.]+)/)[1]),view:v}})()`,
      );
      assert.ok(state.zoom >= 14, JSON.stringify(state));
      const visible = await run(
        `(async()=>{const{planetWindow}=await import('./src/planet/atlas.js'),p=window.stressPlanet,g=window.stressGlobe,box=${globe ? "g.visibleWindow(p.extensions.planet,0)" : "document.querySelector('.planet-globe').__planetViewportProbe()"};return planetWindow(p,box,{includeReferences:false}).features.filter(f=>!f.extensions?.svgSource).length})()`,
      );
      assert.ok(
        visible > 100,
        "focus must contain real map objects: " + visible,
      );
      await report({
        name: "focus-" + (globe ? "globe" : state.view.projection),
        longitude,
        latitude,
        ...state,
        visibleFeatures: visible,
      });
    };
    const snapshot = async (name,attempt=0) => {
      const r = await run(
        `(()=>{const r=document.getElementById('viewport').getBoundingClientRect();return{x:Math.ceil(r.x+30),y:Math.ceil(r.y+80),width:Math.floor(r.width-60),height:Math.floor(r.height-120)}})()`,
      );
      const image = await wc.capturePage(r),
        pixels = image.toBitmap(),
        colors = new Set();
      for (let i = 0; i < pixels.length; i += 64)
        colors.add(
          ((pixels[i] >> 3) << 10) |
            ((pixels[i + 1] >> 3) << 5) |
            (pixels[i + 2] >> 3),
        );
      await fs.writeFile(path.join(output, name + ".png"), image.toPNG());
      if(colors.size<=80&&attempt<8){
        await report({name:'await-paint-'+name,attempt,probe:await run(`document.querySelector('.planet-globe').__planetRenderProbe()`)});
        await wait(1000);return snapshot(name,attempt+1);
      }
      assert.ok(
        colors.size > 80,
        "performance screenshot is empty: " + colors.size,
      );
    };
    const measure = async (name) => {
      await wait(1400);
      await wc.debugger.sendCommand("Profiler.enable");
      await wc.debugger.sendCommand("Profiler.start");
      await run(
        `window.frameLongTasks=[];window.frameTaskObserver?.disconnect();window.frameTaskObserver=new PerformanceObserver(list=>window.frameLongTasks.push(...list.getEntries().map(e=>e.duration)));window.frameTaskObserver.observe({type:'longtask'});window.frameTimes=[];window.frameRun=true;window.frameLast=performance.now();window.frameViewUpdates=0;window.frameObserver?.disconnect();window.frameObserver=new MutationObserver(()=>window.frameViewUpdates++);window.frameObserver.observe(document.getElementById('map'),{attributes:true,attributeFilter:['viewBox']});function frameTick(t){if(!window.frameRun)return;window.frameTimes.push(t-window.frameLast);window.frameLast=t;requestAnimationFrame(frameTick)}requestAnimationFrame(frameTick);`,
      );
      const r = await run(
          `(()=>{const r=document.getElementById('map').getBoundingClientRect();return{x:r.x+r.width*.5,y:r.y+r.height*.5,w:r.width,h:r.height}})()`,
        ),
        before = await run(
          `document.querySelector('.planet-globe').__planetRenderProbe()`,
        ),
        start = performance.now();
      await input.drag(
        { x: r.x - 80, y: r.y - 40 },
        { x: r.x + 80, y: r.y + 40 },
        { button: "middle", steps: 60, stepDelay: 8 },
      );
      for (let n = 0; n < 4; n++) {
        await input.wheel({ x: r.x, y: r.y }, n < 2 ? -100 : 100);
        await wait(30);
      }
      const metrics = await run(
        `(()=>{window.frameRun=false;window.frameObserver.disconnect();window.frameTaskObserver.disconnect();const a=window.frameTimes.filter(x=>x>0).sort((a,b)=>a-b);return{longTasks:window.frameLongTasks,frames:a.length,p50:a[Math.floor(a.length*.5)],p95:a[Math.floor(a.length*.95)],max:a.at(-1),viewUpdates:window.frameViewUpdates,probe:document.querySelector('.planet-globe').__planetRenderProbe(),viewport:document.querySelector('.planet-globe').__planetViewportProbe(),zoom:document.getElementById('zoomLabel').textContent}})()`,
      );
      const profile = await wc.debugger.sendCommand("Profiler.stop");
      await fs.writeFile(
        path.join(output, name + ".cpuprofile"),
        JSON.stringify(profile.profile),
      );
      await report({
        name,
        elapsed: performance.now() - start,
        before,
        ...metrics,
        memory: app.getAppMetrics().find((m) => m.pid === wc.getOSProcessId())
          ?.memory,
      });
      await snapshot(name);
      assert.equal(
        metrics.probe.decoded,
        before.decoded,
        "camera motion must not decode source images",
      );
      assert.equal(
        metrics.probe.globeUploads,
        before.globeUploads,
        "camera motion must not replace globe imagery",
      );
      if (!process.env.OFMP_PERF_REPORT_ONLY) assert.ok(
        metrics.p95 < 50,
        "p95 frame gap exceeds 50 ms: " + JSON.stringify(metrics),
      );
      if (!process.env.OFMP_PERF_REPORT_ONLY) assert.ok(
        metrics.max < 200,
        "main-thread stall exceeds 200 ms: " + JSON.stringify(metrics),
      );
    };
    try {
      await fs.mkdir(output, { recursive: true });
      const stressSource = path.join(output, "input.ofmp");
      await fs.copyFile(sourcePath, stressSource);
      const sourceBytes = await fs.readFile(stressSource);
      await report({
        name: "source",
        bytes: sourceBytes.length,
        sha256: require("node:crypto")
          .createHash("sha256")
          .update(sourceBytes)
          .digest("hex"),
      });
      win.setSize(1600, 1050);
      wc.focus();
      await wait(500);
      await run(
        `(async()=>{const{GlobeView}=await import('./src/planet/globe.js'),render=GlobeView.prototype.render;GlobeView.prototype.render=function(...a){window.stressGlobe=this;return render.apply(this,a)};const{createPlanet}=await import('./src/planet/project.js');const p=createPlanet();p.extensions.planet.graticule=true;window.stressPlanet=p;await window.__ofmpLoadProjectForTest(p)})()`,
      );
      // Entering the planet workspace hides the ordinary inspector and changes
      // the map's aspect ratio. Let its normal ResizeObserver settle before
      // measuring preservation of that initial camera during an import.
      await until(`(()=>{const v=document.querySelector('.planet-globe').__planetViewportProbe(),m=document.getElementById('map');return Math.abs(v.h/v.w-m.clientHeight/m.clientWidth)<1e-6})()`);
      await run('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
      const places = process.env.OFMP_STRESS_FOCUS==='south'?[[30,-70]]:[
          [30, 70],
          [30, -70],
          [30, 25],
          [30, 25],
        ],
        count = Number(process.env.OFMP_STRESS_IMPORTS) || 4;
      for (let i = 0; i < count; i++) {
        const importCamera = await run(
          `({view:document.querySelector('.planet-globe').__planetViewportProbe(),longitude:window.stressPlanet.extensions.planet.longitude,latitude:window.stressPlanet.extensions.planet.latitude,zoom:window.stressPlanet.extensions.planet.zoom})`,
        );
        const start = performance.now();
        await file(
          '#viewport input[type="file"][accept=".ofmp"]',
          stressSource,
        );
        await until(`!!document.getElementById('planetPlacement')?.open`);
        await fill("#longitude", places[i % 4][0]);
        await fill("#latitude", places[i % 4][1]);
        await click("#planetPlacementApply");
        await until(
          `!document.getElementById('planetPlacement')?.open&&document.getElementById('operationProgress')?.hidden!==false`,
        );
        await wait(200);
        assert.deepEqual(
          await run(
            `({view:document.querySelector('.planet-globe').__planetViewportProbe(),longitude:window.stressPlanet.extensions.planet.longitude,latitude:window.stressPlanet.extensions.planet.latitude,zoom:window.stressPlanet.extensions.planet.zoom})`,
          ),
          importCamera,
          "import must preserve camera",
        );
        const stats = await run(
          `({features:Object.keys(window.stressPlanet.extensions.planetAtlas.features).length,nodes:Object.keys(window.stressPlanet.extensions.planetAtlas.nodes).length,references:Object.keys(window.stressPlanet.extensions.planetAtlas.references).length,probe:document.querySelector('.planet-globe').__planetRenderProbe()})`,
        );
        assert.ok(stats.features >= (i + 1) * 3318);
        await report({
          name: "import-" + (i + 1),
          milliseconds: performance.now() - start,
          ...stats,
        });
      }
      if (process.env.OFMP_STRESS_HISTORY) {
        const save=async()=>{await click('#save');await until(`document.getElementById('saveState').textContent==='项目已保存'`);return JSON.parse(await fs.readFile(path.join(output,'stress.ofmp'),'utf8'));};
        const before=await save();
        await input.keyDown('Control');await input.key('z');await input.keyUp('Control');
        await until(`parseInt(document.getElementById('count').textContent)===${(count-1)*3323}`);
        await input.keyDown('Control');await input.keyDown('Shift');await input.key('z');await input.keyUp('Shift');await input.keyUp('Control');
        await until(`parseInt(document.getElementById('count').textContent)===${count*3323}`);
        const after=await save(),{sameProjectState}=await import('../../src/editor/state/project-equality.js');
        assert.ok(sameProjectState(before,after),'native undo/redo and save preserve every geographic coordinate, feature, reference and style');
        dialog.showOpenDialog=async()=>({canceled:false,filePaths:[path.join(output,'stress.ofmp')]});
        await run(`(async()=>{const value=await desktop.openProject();window.stressPlanet=JSON.parse(value.data);await __ofmpLoadProjectForTest(window.stressPlanet)})()`);
        assert.ok((await run('__ofmpMemoryDebug().historyEntries'))>=count,'reopening must restore persisted history independent of node dictionary order');
        await report({name:'geographic-history-roundtrip',pass:true,features:Object.keys(after.extensions.planetAtlas.features).length,nodes:Object.keys(after.extensions.planetAtlas.nodes).length});
      }
      if(!process.env.OFMP_STRESS_FOCUS){
        await focusRegion(30, 25);
        await measure("dense-globe");
        await selectProjection("mercator");
        await focusRegion(30, 25);
        await measure("dense-mercator");
      }
      // Each hemisphere contains a full copy of the real source. Native pan
      // and wheel must actually reach it; clicking a layer name is not a focus.
      for (const [projection, index] of [
        ["north", 0],
        ["south", 1],
      ]) {
        if(process.env.OFMP_STRESS_FOCUS&&process.env.OFMP_STRESS_FOCUS!==projection)continue;
        await wc.debugger.sendCommand("Profiler.enable");
        await wc.debugger.sendCommand("Profiler.start");
        const start = performance.now();
        await selectProjection(projection);
        const milliseconds = performance.now() - start;
        const switchProfile = await wc.debugger.sendCommand("Profiler.stop");
        await fs.writeFile(
          path.join(output, "switch-" + projection + ".cpuprofile"),
          JSON.stringify(switchProfile.profile),
        );
        await report({ name: "switch-" + projection, milliseconds });
        if (!process.env.OFMP_PERF_REPORT_ONLY) assert.ok(
          milliseconds < 2000,
          "switching projection must not serialize the whole atlas",
        );
        await focusRegion(30, index === 0 ? 70 : -70);
        await measure("dense-" + projection);
      }
      assert.deepEqual(errors, []);
      clearTimeout(timer);
      console.log(JSON.stringify({ output, results }));
      app.exit(0);
    } catch (e) {
      console.error(e.stack);
      await report({ name: "failure", error: e.stack });
      await snapshot("failure").catch(() => {});
      clearTimeout(timer);
      app.exit(1);
    }
  }),
);
require("../../electron/main.cjs");
