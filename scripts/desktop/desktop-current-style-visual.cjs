const { app } = require("electron"),
  fs = require("node:fs/promises"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const root = require("../helpers/project-root.cjs"),
  out = path.join(
    root,
    ".desktop-test/refinements-2026-10-28/style-visual-" + Date.now(),
  );
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.setPath("userData", path.join(out, "profile"));
const timer = setTimeout(() => app.exit(2), 240000);
app.on("browser-window-created", (_, win) =>
  win.webContents.once("did-finish-load", async () => {
    const wc = win.webContents,
      run = (s) => wc.executeJavaScript(s),
      wait = (ms) => new Promise((r) => setTimeout(r, ms)),
      rows = [];
    try {
      await fs.mkdir(out, { recursive: true });
      win.setSize(1200, 820);
      wc.setBackgroundThrottling(false);
      for (let i = 0; i < 120; i++) {
        if (await run('typeof window.__ofmpLoadProjectForTest==="function"'))
          break;
        await wait(50);
      }
      const present = async () => {
        await run("document.fonts.ready");
        wc.invalidate();
        await run(
          "new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))",
        );
        await wc.capturePage({ x: 0, y: 0, width: 1200, height: 820 });
        await wait(60);
      };
      win.show();
      win.focus();
      wc.focus();
      await run(
        'document.querySelectorAll("dialog[open]").forEach(d=>d.close());true',
      );
      const source = JSON.parse(
        await fs.readFile(
          path.join(root, ".desktop-test/refinements-2026-10-28/source.ofmp"),
        ),
      );
      await run("window.currentVisualSource=" + JSON.stringify(source));
      await run(
        `window.auditSVG=document.createElementNS('http://www.w3.org/2000/svg','svg');auditSVG.setAttribute('xmlns','http://www.w3.org/2000/svg');Object.assign(auditSVG.style,{position:'fixed',inset:'0',width:'1200px',height:'820px',zIndex:999999,pointerEvents:'none'});document.body.append(auditSVG);true`,
      );
      for (const id of ["osm", "gray", "dark"]) {
        const bundle = JSON.parse(
          await fs.readFile(
            path.join(
              root,
              "assets/style-presets/" +
                (id === "osm" ? "osm-carto" : id) +
                ".style",
            ),
          ),
        );
        await run(
          `(async()=>{const{applyStyleBundle}=await import('./src/editor/model/style-io.js');applyStyleBundle(currentVisualSource,${JSON.stringify(bundle)},{replace:true})})()`,
        );
        for (const z of [12, 14, 16, 18]) {
          const s = 2 ** z / 156543.033928,
            view = {
              x: 14500 - 600 / s,
              y: 10800 - 410 / s,
              w: 1200 / s,
              h: 820 / s,
            };
          const stats = await run(
            `(async()=>{const{drawing}=await import('./src/editor/render/render.js');auditSVG.setAttribute('viewBox',${JSON.stringify([view.x, view.y, view.w, view.h].join(" "))});auditSVG.innerHTML=drawing(currentVisualSource,{scale:${s},layoutScale:${s},viewport:${JSON.stringify(view)}});auditSVG.insertAdjacentHTML('beforeend','<rect x="${view.x + 4 / s}" y="${view.y + 4 / s}" width="${140 / s}" height="${24 / s}" fill="#ff00ff"/><text x="${view.x + 10 / s}" y="${view.y + 21 / s}" font-size="${18 / s}" fill="#000000">${id} z${z}</text>');return{labels:auditSVG.querySelectorAll('[data-label]').length,objects:auditSVG.querySelectorAll('[data-id]').length,invalid:/NaN|Infinity|undefined/.test(auditSVG.innerHTML),box:auditSVG.getAttribute('viewBox'),screen:document.elementsFromPoint(600,410).slice(0,4).map(e=>[e.tagName,e.id,e.className?.baseVal||e.className]),bounds:auditSVG.getBoundingClientRect().toJSON()}})()`,
          );
          assert.equal(stats.invalid, false);
          await present();
          await wait(400);
          await fs.writeFile(
            path.join(out, id + "-z" + z + ".png"),
            (
              await wc.capturePage({ x: 0, y: 0, width: 1200, height: 820 })
            ).toPNG(),
          );
          rows.push({ id, z, ...stats });
        }
        await run(
          `(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const{applyStyleBundle}=await import('./src/editor/model/style-io.js');const{drawing}=await import('./src/editor/render/render.js');const p=createProject();p.extent={width:400,height:270};applyStyleBundle(p,${JSON.stringify(bundle)},{replace:true});addFeature(p,'plaza',[{x:180,y:60},{x:360,y:60},{x:360,y:210},{x:180,y:210}]);addFeature(p,'pedestrian',[{x:40,y:140},{x:250,y:140}],{extensions:{smartRoad:{enabled:false}}});auditSVG.setAttribute('viewBox','0 0 400 273.333333333');auditSVG.innerHTML=drawing(p,{scale:3,layoutScale:3});return auditSVG.querySelectorAll('[data-outline-fusion]').length})()`,
        ).then((n) => assert.ok(n > 0));
        await present();
        const shot = await wc.capturePage({
          x: 0,
          y: 0,
          width: 1200,
          height: 820,
        });
        await fs.writeFile(
          path.join(out, id + "-outline-fusion.png"),
          shot.toPNG(),
        );
        const bitmap = shot.getBitmap(),
          size = shot.getSize(),
          ratio = size.width / 1200,
          pixel = (x, y) => {
            const at =
              (Math.round(y * ratio) * size.width + Math.round(x * ratio)) * 4;
            return [...bitmap.subarray(at, at + 3)];
          };
        assert.ok(
          pixel(536, 420).every((v, i) => Math.abs(v - pixel(544, 420)[i]) < 5),
          "border remains through the plaza/walkway join " + id,
        );
      }

      const parcelData = JSON.parse(
          await fs.readFile(
            path.join(
              root,
              ".desktop-test/refinements-2026-10-28/parcel-grid.json",
            ),
          ),
        ),
        osm = JSON.parse(
          await fs.readFile(
            path.join(root, "assets/style-presets/osm-carto.style"),
          ),
        );
      await run(
        `(async()=>{const{applyStyleBundle}=await import('./src/editor/model/style-io.js');applyStyleBundle(currentVisualSource,${JSON.stringify(osm)},{replace:true})})()`,
      );
      for (const entry of parcelData.gallery.filter(
        (g) =>
          g.ignoreLowRoads &&
          ((g.q.x === 13965 && !g.excludeBuildings) ||
            (g.q.x === 14525 && g.excludeBuildings) ||
            (g.q.x === 14950 && g.excludeBuildings)),
      )) {
        const flat = entry.rings.flat(),
          xs = flat.map((p) => p.x),
          ys = flat.map((p) => p.y),
          minX = Math.min(...xs) - 25,
          minY = Math.min(...ys) - 25,
          width = Math.max(...xs) - minX + 25,
          height = Math.max(...ys) - minY + 25,
          scale = Math.min(1200 / width, 820 / height),
          view = {
            x: minX - (1200 / scale - width) / 2,
            y: minY - (820 / scale - height) / 2,
            w: 1200 / scale,
            h: 820 / scale,
          },
          d = entry.rings
            .map(
              (r) =>
                r.map((p, i) => (i ? "L" : "M") + p.x + " " + p.y).join("") +
                "Z",
            )
            .join(""),
          name =
            "land-" +
            entry.q.x +
            "-" +
            entry.q.y +
            "-" +
            entry.excludeBuildings;
        await run(
          `(async()=>{const{drawing}=await import('./src/editor/render/render.js');auditSVG.setAttribute('viewBox',${JSON.stringify([view.x, view.y, view.w, view.h].join(" "))});auditSVG.innerHTML=drawing(currentVisualSource,{scale:${scale},layoutScale:${scale},viewport:${JSON.stringify(view)}});auditSVG.insertAdjacentHTML('beforeend',${JSON.stringify('<path d="' + d + '" fill="#00996a" fill-opacity=".25" stroke="#00996a" stroke-width="' + 2 / scale + '" fill-rule="evenodd"/><text x="' + (view.x + 10 / scale) + '" y="' + (view.y + 22 / scale) + '" fill="#000000" stroke="#ffffff" stroke-width="' + 2 / scale + '" paint-order="stroke" font-size="' + 16 / scale + '">' + name + "</text>")});true})()`,
        );
        await present();
        await fs.writeFile(
          path.join(out, name + ".png"),
          (
            await wc.capturePage({ x: 0, y: 0, width: 1200, height: 820 })
          ).toPNG(),
        );
        rows.push({ parcel: name, area: entry.area });
      }
      await fs.writeFile(
        path.join(out, "results.json"),
        JSON.stringify(
          {
            features: source.features.length,
            nodes: Object.keys(source.nodes).length,
            rows,
          },
          null,
          2,
        ),
      );
      console.log(JSON.stringify({ out, rows }));
      clearTimeout(timer);
      app.exit(0);
    } catch (error) {
      console.error(error.stack);
      clearTimeout(timer);
      app.exit(1);
    }
  }),
);
require("../../electron/main.cjs");
