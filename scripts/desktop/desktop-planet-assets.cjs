const { selectPlanetProjection } = require('../helpers/desktop-planet-controls.cjs');
const { app, dialog } = require("electron");
const fs = require("node:fs/promises"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const root = require("../helpers/project-root.cjs"),
  { createNativeInput } = require("../helpers/desktop-native-input.cjs");
const output = path.join(root, ".desktop-test", "planet-assets-" + Date.now());
app.setPath("userData", path.join(output, "profile"));
dialog.showSaveDialog = async () => ({
  canceled: false,
  filePath: path.join(output, "crop.ofmp"),
});
const transforms =
  !!process.env.OFMP_ASSET_TRANSFORMS || process.argv.includes("--transforms");
const timer = setTimeout(() => app.exit(2), 360000);
app.on("browser-window-created", (_, win) =>
  win.webContents.once("did-finish-load", async () => {
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    const input = await createNativeInput(wc),
      run = (c) => wc.executeJavaScript(c),
      wait = (n = 150) => new Promise((r) => setTimeout(r, n)),
      results = [],
      errors = [];
    const until = async (c) => {
      for (let n = 0; n < 500; n++) {
        if (await run(c)) return;
        await wait(100);
      }
      throw Error("Timeout: " + c);
    };
    const click = async (selector) => {
      assert.ok(await run(`!!document.querySelector(${JSON.stringify(selector)})`), 'Missing ' + selector);
      const p = await run(
        `(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Missing '+${JSON.stringify(selector)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
      );
      await input.click(p);
      await wait();
    };
    const fill = async (s, v) => {
      await click(s);
      await input.keyDown("Control");
      await input.key("a");
      await input.keyUp("Control");
      await wc.debugger.sendCommand("Input.insertText", { text: String(v) });
    };
    const select = async (s, v) => {
      const i = await run(
        `Array.from(document.querySelector(${JSON.stringify(s)}).options).findIndex(o=>o.value===${JSON.stringify(v)})`,
      );
      assert.ok(i >= 0);
      await click(s);
      const count = await run(
        `document.querySelector(${JSON.stringify(s)}).options.length`,
      );
      if (i === count - 1) await input.key("End");
      else {
        await input.key("Home");
        for (let n = 0; n < i; n++) await input.key("ArrowDown");
      }
      await input.key("Enter");
      await wait();
    };
    const file = async (s, p) => {
      const d = await wc.debugger.sendCommand("DOM.getDocument"),
        q = await wc.debugger.sendCommand("DOM.querySelector", {
          nodeId: d.root.nodeId,
          selector: s,
        });
      await wc.debugger.sendCommand("DOM.setFileInputFiles", {
        nodeId: q.nodeId,
        files: [p],
      });
    };
    const shot = async (name) => {
      const earthPlane = name.startsWith("earth-") && !name.endsWith("-globe");
      const r = await run(
          `(()=>{const r=document.getElementById('viewport').getBoundingClientRect();if(${earthPlane}){const a=document.querySelector('.planet-world-surface').getBoundingClientRect(),m=document.getElementById('map').getBoundingClientRect(),x=Math.ceil(Math.max(a.x,m.x)),y=Math.ceil(Math.max(a.y,m.y));return{x,y,width:Math.floor(Math.min(a.right,m.right)-x),height:Math.floor(Math.min(a.bottom,m.bottom)-y)}}return{x:Math.ceil(r.x+30),y:Math.ceil(r.y+90),width:Math.floor(r.width-60),height:Math.floor(r.height-140)}})()`,
        ),
        im = await wc.capturePage(r);
      await fs.writeFile(path.join(output, name + ".png"), im.toPNG());
      const data = im.toBitmap();
      const background = earthPlane
          ? await run(
              `(async()=>{const{canvasColor}=await import('./src/editor/model/style-theme.js');return canvasColor(window.assetsPlanet)})()`,
            )
          : null,
        bg = background?.match(/^#([0-9a-f]{6})$/i)?.[1],
        rgb = bg
          ? [
              Number.parseInt(bg.slice(4, 6), 16),
              Number.parseInt(bg.slice(2, 4), 16),
              Number.parseInt(bg.slice(0, 2), 16),
            ]
          : null;
      let colored = 0;
      for (let i = 0; i < data.length; i += 400)
        if (
          Math.max(data[i], data[i + 1], data[i + 2]) -
            Math.min(data[i], data[i + 1], data[i + 2]) >
            35 ||
          (rgb &&
            Math.max(
              Math.abs(data[i] - rgb[0]),
              Math.abs(data[i + 1] - rgb[1]),
              Math.abs(data[i + 2] - rgb[2]),
            ) > 60)
        )
          colored++;
      return colored / (data.length / 400);
    };
    const report = async (row) => {
      results.push(row);
      console.log(JSON.stringify(row));
      await fs.writeFile(
        path.join(output, "results.json"),
        JSON.stringify({ results, errors }, null, 2),
      );
    };
    wc.on("console-message", (event) => {
      if (event.level === 'error') errors.push(event.message);
    });
    try {
      await fs.mkdir(output, { recursive: true });
      win.setSize(1500, 1000);
      wc.focus();
      await wait(400);
      await wc.debugger.sendCommand("Page.enable");
      wc.debugger.on("message", (_e, m) => {
        if (m === "Page.javascriptDialogOpening")
          void wc.debugger.sendCommand("Page.handleJavaScriptDialog", {
            accept: true,
          });
      });
      const raster = await run(
        `(()=>{const c=document.createElement('canvas');c.width=c.height=128;const x=c.getContext('2d');for(const[color,a,b]of [['#ff0000',0,0],['#0000ff',64,0],['#00ff00',0,64],['#ffff00',64,64]]){x.fillStyle=color;x.fillRect(a,b,64,64)}return{png:c.toDataURL(),jpg:c.toDataURL('image/jpeg',.95)}})()`,
      );
      for (const ext of ["png", "jpg"])
        await fs.writeFile(
          path.join(output, "quadrants." + ext),
          Buffer.from(raster[ext].split(",")[1], "base64"),
        );
      await fs.writeFile(
        path.join(output, "quadrants.svg"),
        '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128"><rect width="64" height="64" fill="#ff0000"/><rect x="64" width="64" height="64" fill="#0000ff"/><rect y="64" width="64" height="64" fill="#00ff00"/><rect x="64" y="64" width="64" height="64" fill="#ffff00"/></svg>',
      );
      await run(
        `(async()=>{const{createPlanet}=await import('./src/planet/project.js');const p=createPlanet();p.extensions.planet.view='mercator';window.assetsPlanet=p;await window.__ofmpLoadProjectForTest(p)})()`,
      );
      // Entering the editor schedules its normal aspect-ratio resize. Compare
      // import cameras only after that startup layout has actually completed.
      await until(`(()=>{const v=document.querySelector('.planet-globe').__planetViewportProbe(),m=document.getElementById('map');return Math.abs(v.h/v.w-m.clientHeight/m.clientWidth)<1e-6})()`);
      await run('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
      for (const ext of ["png", "jpg", "svg", "tif"]) {
        const importView = await run(
          `document.querySelector('.planet-globe').__planetViewportProbe()`,
        );
        const before = await run(
            "Object.keys(window.assetsPlanet.extensions.planetAtlas.references).length",
          ),
          start = performance.now();
        await file(
          "#fileImport",
          ext === "tif"
            ? path.join(root, "test-fixtures/global-blue-marble-8km.tif")
            : path.join(output, "quadrants." + ext),
        );
        if (ext !== "tif") {
          await until(`document.getElementById('importDialog')?.open`);
          await select("#sourceUnit", "width");
          await select("#worldUnit", "m");
          await select("#importPlacement", "view");
          await fill("#importScale", 12000000);
          await click("#confirmImport");
        }
        await until(
          `Object.keys(window.assetsPlanet.extensions.planetAtlas.references).length>${before}&&document.getElementById('operationProgress')?.hidden!==false`,
        );
        assert.deepEqual(
          await run(
            `document.querySelector('.planet-globe').__planetViewportProbe()`,
          ),
          importView,
          "import must not reset the active viewport",
        );
        const refs = await run(
          `Object.values(window.assetsPlanet.extensions.planetAtlas.references).map(r=>({id:r.id,name:r.name,kind:r.kind}))`,
        );
        await report({
          name: "native import " + ext,
          milliseconds: performance.now() - start,
          refs,
        });
      }
      const ids = await run(
        `Object.fromEntries(Object.values(window.assetsPlanet.extensions.planetAtlas.references).map(r=>[r.name.split('.').at(-1),r.id]))`,
      );
      await click(
        `[data-planet-reference="${ids.png}"] [data-action="visible"]`,
      );
      await click(
        `[data-planet-reference="${ids.jpg}"] [data-action="opacity"]`,
      );
      await fill('.layer-opacity-popup input[type="number"]', 57);
      await input.key("Enter");
      await input.key("Escape");
      assert.equal(
        await run(
          `window.assetsPlanet.extensions.layers.hidden.includes('reference:${ids.png}')`,
        ),
        true,
      );
      const original = await run(
        `JSON.stringify(window.assetsPlanet.extensions.planetAtlas.references)`,
      );
      for (const projection of ["mercator", "north", "south", "globe"]) {
        if (projection === "globe") await selectPlanetProjection(run, 'globe');
        else await select('#planetProjection', projection);
        await wait(600);
        const fraction = await shot("mixed-" + projection);
        assert.ok(fraction > 0.02, "basemap pixels missing in " + projection);
        await report({
          name: "mixed image render " + projection,
          coloredFraction: fraction,
        });
      }
      await selectPlanetProjection(run, 'last-map');
      await select('#planetProjection', "mercator");
      // Select only the upper-right quadrant of the imported SVG. A full-source
      // SVG fitted into the local rectangle produces the wrong colour here.
      const svgBox = await run(
        `(()=>{const r=window.assetsPlanet.extensions.planetAtlas.references[${JSON.stringify(ids.svg)}],p=window.assetsPlanet.extensions.planet;const{west,east,north,south}=r.geoBounds;return{west,east,north,south}})()`,
      );
      await click('[data-planet="edit"]');
      for (const f of [0.65, 0.8]) {
        const q = await run(
          `(async()=>{const{projectCoordinate}=await import('./src/planet/coordinates.js'),p=window.assetsPlanet.extensions.planet,b=${JSON.stringify(svgBox)},q=projectCoordinate(b.west+(b.east-b.west)*${f},b.south+(b.north-b.south)*${f},p),m=document.getElementById('map'),r=new DOMPoint(q.x,q.y).matrixTransform(m.getScreenCTM());return{x:r.x,y:r.y}})()`,
        );
        await input.click(q);
      }
      await input.key("Enter");
      await until(
        `!document.querySelector('[data-planet="save-edit"]').hidden&&document.getElementById('operationProgress')?.hidden!==false`,
      );
      await wait(300);
      const sample = await run(
        `(async()=>{
          const host=document.querySelector('.planet-globe'),id=${JSON.stringify(ids.svg)};
          const group=document.querySelector('#referenceScene [data-reference-id="'+CSS.escape(id)+'"]');
          const ref=group?.matches('image')?group:group?.querySelector('image');
          if(!ref)throw Error('The cropped SVG reference is missing');
          const image=new Image();image.src=ref.getAttribute('href');await image.decode();
          const local=host.__planetEditProbe(),{width,height}=local.extent;
          const point=new DOMPoint(width/2,height/2).matrixTransform(document.getElementById('map').getScreenCTM());
          const actual=point.matrixTransform(ref.getScreenCTM().inverse());
          const u=(actual.x-Number(ref.getAttribute('x')))/Number(ref.getAttribute('width'));
          const v=(actual.y-Number(ref.getAttribute('y')))/Number(ref.getAttribute('height'));
          const c=document.createElement('canvas');c.width=c.height=1;
          const ctx=c.getContext('2d');
          ctx.drawImage(image,Math.floor(image.width*u),Math.floor(image.height*v),1,1,0,0,1,1);
          return {pixel:Array.from(ctx.getImageData(0,0,1,1).data),u,v};
        })()`,
      );
      await shot("svg-local-crop");
      await report({ name: "cropped SVG blue quadrant", sample });
      assert.ok(
        sample.pixel[2] > 230 && sample.pixel[0] < 20 && sample.pixel[1] < 20 && sample.pixel[3] > 245,
        "SVG crop must remain blue: " + JSON.stringify(sample),
      );
      if (transforms) {
        for (const [ext, mode, key, value] of [
          ["png", "rotate", "rotation", 15],
          ["jpg", "scale", "scaleX", 90],
          ["svg", "move", "dx", 3000000],
          ["tif", "shear", "shearX", 5],
        ]) {
          if (ext === "svg") {
            await click('[data-category="svg_path"] [data-action="view"]');
            assert.equal(await run(`!!document.querySelector('#referenceTransform')`), false,
              "an invisible selected image must release its transform capture");
            await click('[data-category="svg_path"] [data-action="view"]');
            // SVG paths own their individual editing. The retained SVG asset
            // has no separate row in the local editor.
            continue;
          }
          const row = `[data-reference-layer="${ids[ext]}"]`;
          if (await run(`document.querySelector(${JSON.stringify(row)})?.classList.contains('off')`))
            await click(`${row} [data-action="visible"]`);
          if (await run(`!!document.querySelector(${JSON.stringify(row + ' [data-action="lock"] rect[fill-opacity]')})`))
            await click(`${row} [data-action="lock"]`);
          await click(`${row} [data-action="edit"]`);
          await until("!!document.querySelector('#referenceTransform')");
          await click(`#referenceTransform [data-transform-mode="${mode}"]`);
          await fill(`#referenceTransform [name="${key}"]`, value);
          await click('#referenceTransform button[type="submit"]');
          const state = await run(
            `document.querySelector('.planet-globe').__planetEditProbe()`,
          );
          await report({ name: "native local " + ext + " " + mode, state });
        }
      }
      await click(
        `[data-reference-layer="${ids.jpg}"] [data-action="opacity"]`,
      );
      await fill('.layer-opacity-popup input[type="number"]', 43);
      await input.key("Enter");
      await input.key("Escape");
      await report({
        name: "local edited layer controls",
        state: await run(
          `document.querySelector('.planet-globe').__planetEditProbe()`,
        ),
      });
      await click('[data-planet="save-edit"]');
      await until(
        `document.querySelector('[data-planet="save-edit"]').hidden&&document.getElementById('operationProgress')?.hidden!==false`,
      );
      await wait(400);
      if (!transforms)
        assert.deepEqual(
          JSON.parse(
            await run(
              "JSON.stringify(window.assetsPlanet.extensions.planetAtlas.references)",
            ),
          ),
          JSON.parse(original),
          "unchanged crop writeback must preserve source and layer properties",
        );
      assert.equal(
        await run(
          `window.assetsPlanet.extensions.layers.opacity['reference:${ids.jpg}']`,
        ),
        0.43,
        "edited image opacity must survive local writeback",
      );
      if (transforms) {
        const sources = JSON.parse(original),
          refs = await run(
            "window.assetsPlanet.extensions.planetAtlas.references",
          );
        for (const [ext, id] of Object.entries(ids)) {
          assert.equal(
            refs[id]?.data,
            sources[id].data,
            "local " + ext + " transform discarded source outside the window",
          );
          if (ext === 'png' || ext === 'jpg') {
            assert.equal(refs[id].groundTransformed, true);
            assert.notDeepEqual(refs[id].geoBounds, sources[id].geoBounds);
          } else {
            assert.deepEqual(refs[id].geoBounds, sources[id].geoBounds);
            if (ext === 'tif') assert.ok(Object.values(refs).some(
              (r) => r.id !== id && r.sourceReferenceId === id && r.groundTransformed),
            'missing transformed GeoTIFF patch');
          }
        }
        assert.equal(Object.keys(refs).length, 5);
        for (const projection of ["mercator", "north", "south", "globe"]) {
          if (projection === "globe") await selectPlanetProjection(run, 'globe');
          else await select('#planetProjection', projection);
          await wait(500);
          assert.ok(
            (await shot("transformed-" + projection)) > 0.02,
            "transformed assets missing " + projection,
          );
        }
        assert.deepEqual(errors, []);
        console.log(JSON.stringify({ output, results }));
        clearTimeout(timer);
        return app.exit(0);
      }
      await click('[data-planet="crop"]');
      for (const f of [0.65, 0.8]) {
        const q = await run(
          `(async()=>{const{projectCoordinate}=await import('./src/planet/coordinates.js'),p=window.assetsPlanet.extensions.planet,b=${JSON.stringify(svgBox)},q=projectCoordinate(b.west+(b.east-b.west)*${f},b.south+(b.north-b.south)*${f},p),m=document.getElementById('map'),r=new DOMPoint(q.x,q.y).matrixTransform(m.getScreenCTM());return{x:r.x,y:r.y}})()`,
        );
        await input.click(q);
      }
      await input.key("Enter");
      await until(
        `document.getElementById('operationProgress')?.hidden!==false`,
      );
      assert.ok((await fs.stat(path.join(output, "crop.ofmp"))).size > 100);
      await wc.debugger.sendCommand("Page.setInterceptFileChooserDialog", {
        enabled: true,
      });
      for (const projection of ["mercator", "north", "south", "globe"]) {
        if (projection === "globe") await selectPlanetProjection(run, 'globe');
        else await select('#planetProjection', projection);
        await wait(300);
        await until(
          `document.querySelector('.planet-globe').__planetViewportProbe().mode===${JSON.stringify(projection)}`,
        );
        const before = await run(
            `document.querySelector('.planet-globe').__planetViewportProbe()`,
          ),
          revision = await run(
            `window.assetsPlanet.extensions.planetAtlas.geometryRevision||0`,
          );
        await click('[data-planet="apply"]');
        await file(
          '#viewport input[type="file"][accept=".ofmp"]',
          path.join(output, "crop.ofmp"),
        );
        await until(
          `(window.assetsPlanet.extensions.planetAtlas.geometryRevision||0)>${revision}&&document.getElementById('operationProgress')?.hidden!==false`,
        );
        await wait(600);
        const after = await run(
          `document.querySelector('.planet-globe').__planetViewportProbe()`,
        );
        await report({
          name: "file writeback preserves viewport " + projection,
          before,
          after,
        });
        assert.deepEqual(after, before);
        await shot("writeback-" + projection);
      }
      const canonical = await run(
          `({data:window.assetsPlanet.extensions.planetAtlas.references[${JSON.stringify(ids.tif)}].geo.sourceData,bounds:window.assetsPlanet.extensions.planetAtlas.references[${JSON.stringify(ids.tif)}].geoBounds,count:Object.keys(window.assetsPlanet.extensions.planetAtlas.references).length})`,
        ),
        originalTIFF = JSON.parse(original)[ids.tif];
      assert.ok(
        canonical.data === originalTIFF.geo.sourceData,
        "writeback must not replace the geographic source pixels",
      );
      assert.deepEqual(canonical.bounds, originalTIFF.geoBounds);
      assert.ok(
        canonical.count <= 8,
        "repeated writeback leaked image layers: " + canonical.count,
      );
      await click(`[data-planet-reference="${ids.tif}"] [data-action="view"]`);
      for (const projection of ["globe", "mercator", "north", "south"]) {
        if (projection === "globe") {
          if (await run(`document.querySelector('.planet-globe').hidden`))
            await selectPlanetProjection(run, 'globe');
        } else {
          if (await run(`!document.querySelector('.planet-globe').hidden`))
            await selectPlanetProjection(run, 'last-map');
          await select('#planetProjection', projection);
        }
        await until(
          `document.querySelector('.planet-globe').__planetViewportProbe().mode===${JSON.stringify(projection)}`,
        );
        await wait(500);
        const fraction = await shot("earth-after-writeback-" + projection);
        assert.ok(
          fraction > 0.02,
          "Earth texture missing after writeback " + projection,
        );
        await report({
          name: "Earth source pixels survive writeback " + projection,
          coloredFraction: fraction,
          physicalReferences: canonical.count,
        });
      }
      assert.deepEqual(errors, []);
      console.log(JSON.stringify({ output, results }));
      clearTimeout(timer);
      app.exit(0);
    } catch (e) {
      console.error(e.stack);
      await report({ name: "failure", error: e.stack });
      await shot("failure").catch(() => {});
      clearTimeout(timer);
      app.exit(1);
    }
  }),
);
require("../../electron/main.cjs");
