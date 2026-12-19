const { app, dialog } = require('electron'),
  fs = require('node:fs/promises'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const root = require('../helpers/project-root.cjs'),
  { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const output = path.join(root, '.desktop-test/scatter-display-roads-2026-11-01/native-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
dialog.showSaveDialog = async () => ({ canceled: false, filePath: path.join(output, 'saved.ofmp') });
const timer = setTimeout(() => app.exit(2), 480000);
app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents,
      input = await createNativeInput(wc),
      results = [],
      errors = [],
      wait = (ms) => new Promise((r) => setTimeout(r, ms));
    wc.setBackgroundThrottling(false);
    wc.on('console-message', (_, level, message) => {
      if (level === 3) errors.push(message);
    });
    const run = async (expression) => {
      const r = await wc.debugger.sendCommand('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    };
    const until = async (expression) => {
      for (let i = 0; i < 600; i++) {
        if (await run(expression)) return;
        await wait(50);
      }
      throw Error(
        'timeout ' + expression + ' ' + (await run('document.querySelector("[data-fill-status]")?.textContent')),
      );
    };
    const center = (s, text) =>
      run(
        `(()=>{const es=[...document.querySelectorAll(${JSON.stringify(s)})],e=${text ? `es.find(e=>(e.querySelector(':scope > span')?.textContent||e.textContent).trim()===${JSON.stringify(text)})` : 'es[0]'};if(!e)throw Error('missing '+${JSON.stringify(s + ' ' + text)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
      );
    const click = async (s, t) => {
      await input.click(await center(s, t));
      await wait(100);
    };
    const at = (x, y) =>
      run(
        `(()=>{const p=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:p.x,y:p.y}})()`,
      );
    const key = async (binding) => {
      const p = binding.split('+'),
        k = p.pop(),
        mods = p.map((m) => ({ ctrl: 'Control', alt: 'Alt', shift: 'Shift' })[m]);
      for (const m of mods) await input.keyDown(m);
      await input.key(k);
      for (const m of mods.reverse()) await input.keyUp(m);
      await wait(100);
    };
    const value = async (s, v) => {
      await click(s);
      await key('ctrl+a');
      await wc.debugger.sendCommand('Input.insertText', { text: String(v) });
      await input.key('Tab');
      await wait(120);
    };
    const choose = async (s, v) => {
      const n = await run(
        `[...document.querySelector(${JSON.stringify(s)}).options].findIndex(o=>o.value===${JSON.stringify(v)})`,
      );
      assert.ok(n >= 0, s + v);
      await click(s);
      await input.key('Home');
      for (let i = 0; i < n; i++) await input.key('ArrowDown');
      await input.key('Enter');
      await input.key('Tab');
      await wait(150);
    };
    const shot = async (name) => {
      await run('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
      await fs.writeFile(path.join(output, name + '.png'), (await wc.capturePage()).toPNG());
    };
    const load = async (body) => {
      await input.key('Escape');
      await run(
        `(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:2000,height:1300};p.extensions.display.snap=false;p.extensions.display.lodEnabled=false;${body};window.fixture=p;await __ofmpLoadProjectForTest(p)})()`,
      );
      await wait(350);
    };
    const rect = (x, y, w, h) => `[{x:${x},y:${y}},{x:${x + w},y:${y}},{x:${x + w},y:${y + h}},{x:${x},y:${y + h}}]`;
    const layer = async (id, search) => {
      await click('#layerSearch');
      await key('ctrl+a');
      await wc.debugger.sendCommand('Input.insertText', { text: search });
      await click('[data-category="' + id + '"] .layer-name');
    };
    const openScatter = async () => {
      await layer('bench', '长椅');
      await input.key('f');
      await until('!!document.querySelector("[data-fill-type=scatter]")');
      await click('[data-fill-type=scatter]');
    };
    const check = async (name, fn) => {
      if (process.env.OFMP_NEW_CASE && !name.startsWith(process.env.OFMP_NEW_CASE)) return;
      console.log('START ' + name);
      try {
        results.push({ name, pass: true, ...(await fn()) });
      } catch (e) {
        results.push({ name, pass: false, error: e.stack });
        await shot('failure-' + results.length);
      }
      console.log(JSON.stringify(results.at(-1)));
      await fs.writeFile(path.join(output, 'results.json'), JSON.stringify({ results, errors }, null, 2));
    };
    try {
      await fs.mkdir(output, { recursive: true });
      win.setSize(1600, 1100);
      win.setPosition(-16000, 0);
      await until('typeof __ofmpLoadProjectForTest==="function"');
      await wait(400);
      await check(
        'facility chooser keeps preview and a map click immediately scatters the selected layer',
        async () => {
          await load(
            `addFeature(p,'residential',${rect(80, 80, 1800, 1100)});addFeature(p,'park',${rect(100, 100, 1750, 1050)});for(const y of [300,500,700,900])addFeature(p,'footway',[{x:150,y},{x:1800,y}]);`,
          );
          await openScatter();
          await input.move(await at(700, 650));
          await until('document.querySelectorAll("[data-scatter-preview]").length>0');
          await input.key('a');
          await until('!!document.querySelector(".layer-picker")');
          const number = await run(
            `(async()=>{const{orderedLayers}=await import('./src/editor/ui/layer-picker.js');return orderedLayers(fixture,'设施').findIndex(c=>c.id==='waste_basket')+1})()`,
          );
          for (const digit of String(number)) await input.key(digit);
          await input.move(await at(700, 650));
          await until(
            'document.querySelector(".picker-row.current").dataset.pickerCategory==="waste_basket"&&document.querySelectorAll("[data-scatter-preview]").length>0',
          );
          await shot('chooser-preview');
          await input.click(await at(700, 650));
          await until('fixture.features.some(f=>f.category==="waste_basket")');
          assert.equal(await run('document.querySelector(".property-tabs .active").dataset.tab'), 'fill');
          assert.equal(await run('document.querySelector("[data-scatter-category]").value'), 'waste_basket');
          assert.equal(await run('fixture.features.filter(f=>f.category==="bench").length'), 0);
          await shot('chooser-committed');
          return { created: await run('fixture.features.filter(f=>f.category==="waste_basket").length') };
        },
      );
      await check(
        'all facilities uses one undo step and independent saved coverage for every available layer',
        async () => {
          await load(
            `addFeature(p,'commercial',${rect(100, 100, 1750, 1050)});addFeature(p,'park',${rect(120, 800, 1600, 300)});for(const y of [350,650,950])addFeature(p,'footway',[{x:130,y},{x:1800,y}]);for(const [id,points]of [['a',[{x:150,y:500},{x:1800,y:500}]],['b',[{x:1000,y:140},{x:1000,y:1120}]]])addFeature(p,'primary',points,{id,style:{widthM:20},extensions:{smartRoad:{enabled:false}}});for(let i=0;i<6;i++)addFeature(p,i===0?'building_retail':'building_commercial',${rect(180, 150, 180, 160)}.map(q=>({x:q.x+i*250,y:q.y})));`,
          );
          await openScatter();
          await click('[data-scatter-all]');
          assert.equal(await run('document.querySelector("[data-scatter-category]").disabled'), true);
          await input.move(await at(700, 750));
          await until('document.querySelectorAll("[data-scatter-preview]").length>0');
          await shot('all-preview');
          const base = await run('fixture.features.length');
          await input.click(await at(700, 750));
          await until(
            'fixture.features.length>' +
              base +
              '&&document.querySelector("[data-fill-status]").textContent.startsWith("已散布")',
          );
          const types = await run('fixture.extensions.facilityScatter.areas.map(a=>a.category)'),
            count = await run('fixture.features.length-' + base);
          assert.equal(types.length, 49);
          assert.ok(count > 20);
          await shot('all-created');
          await key('ctrl+z');
          assert.equal(await run('__ofmpInputDebug().featureNodes.length'), base);
          await key('ctrl+shift+z');
          assert.equal(await run('__ofmpInputDebug().featureNodes.length'), base + count);
          return { types: types.length, count };
        },
      );
      await check(
        'generic visibility permission and one place-name zoom pair work through all three style interfaces',
        async () => {
          const evidence = [];
          for (const preset of ['1', '2', '3']) {
            await load(
              `addFeature(p,'building',${rect(300, 300, 300, 200)},{id:'building'});addFeature(p,'label_city',[{x:900,y:600}],{id:'city',name:'测试城市'});`,
            );
            await key('ctrl+alt+' + preset);
            await input.click(await at(450, 400));
            await click('.property-tabs button', '图层');
            await click('.layer-style-button');
            await until('!!document.querySelector("#layerStyle[open]")');
            if (!(await run('document.querySelector("#allowVisibility").checked'))) await click('#allowVisibility');
            await click('#layerStyle .form-tabs button', '显示级别');
            assert.equal(await run('document.querySelector("#minZoom").closest("label").hidden'), true);
            assert.ok(await run('document.querySelectorAll(".style-range-row").length>0'));
            await shot('visibility-layer-' + preset);
            await click('#layerStyle button', '应用');
            await click('.property-tabs button', '对象');
            await until('!!document.querySelector("#featureMinZoom")');
            await value('#featureMinZoom', 8);
            await value('#featureMaxZoom', 21);
            assert.equal(await run('fixture.features.find(f=>f.id==="building").display.maxZoom'), 21);
            await layer('label_city', '城市');
            await click('.property-tabs button', '图层');
            await click('.layer-style-button');
            await until('!!document.querySelector("#layerStyle[open]")');
            assert.equal(await run('document.querySelector("#allowVisibility").checked'), true);
            assert.equal(await run('!!document.querySelector("#labelMinZoom,#labelMaxZoom")'), false);
            await click('#layerStyle .form-tabs button', '显示级别');
            assert.equal(await run('document.querySelector("#minZoom").closest("label").hidden'), true);
            await shot('visibility-place-' + preset);
            await click('#layerStyle button', '应用');
            evidence.push({ preset });
          }
          return { evidence };
        },
      );
      await check('legacy ranges above z24 load and save through the actual file button', async () => {
        await load(
          `p.extensions.display.styleRanges.bench=[{minZoom:17,maxZoom:24.999,style:{iconSizePx:12}}];addFeature(p,'label_city',[{x:900,y:600}],{name:'保存检查'});`,
        );
        await click('#saveAs');
        await until('document.getElementById("saveState").textContent.includes("已保存")');
        const saved = JSON.parse(await fs.readFile(path.join(output, 'saved.ofmp'), 'utf8'));
        assert.ok(saved.extensions.display.styleRanges.bench.every((r) => r.maxZoom <= 24));
        return { range: saved.extensions.display.styleRanges.bench };
      });
      await check('Haiyan Avenue source-node drags retain its two short local tunnel intervals', async () => {
        const source = JSON.parse(
            await fs.readFile(path.join(root, '.desktop-test/scatter-display-roads-2026-11-01/source.ofmp'), 'utf8'),
          ),
          parentId = 'c000fafc-a908-4dbc-9c90-8350e521b9ad',
          memberIds = ['68785215-a94b-4940-88d0-b04299d2e3d4', '2ad9e007-6232-4b19-a7c9-803c2da0911f'];
        source.features = source.features.filter((f) => [parentId, ...memberIds].includes(f.id));
        source.references = [];
        source.relations = [];
        await input.key('Escape');
        await run(`window.fixture=${JSON.stringify(source)};__ofmpLoadProjectForTest(fixture)`);
        await wait(400);
        const nodeIndex = 20,
          q = source.nodes[source.features.find((f) => f.id === parentId).nodes[nodeIndex]],
          mapCenter = () => center('#map');
        const pan = async () => {
          for (let i = 0; i < 70; i++) {
            const a = await at(q.x, q.y),
              b = await mapCenter(),
              dx = b.x - a.x,
              dy = b.y - a.y;
            if (Math.hypot(dx, dy) < 3) return;
            await input.drag(
              b,
              { x: b.x + Math.max(-260, Math.min(260, dx)), y: b.y + Math.max(-180, Math.min(180, dy)) },
              { button: 'middle', steps: 3 },
            );
          }
          throw Error('pan did not settle');
        };
        await pan();
        while (await run('document.getElementById("map").getScreenCTM().a<1.5')) {
          await input.wheel(await mapCenter(), -100);
          await wait(80);
        }
        await pan();
        await click('[data-tool=select]');
        await input.click(await at(q.x, q.y));
        assert.ok(
          (await run('__ofmpInputDebug().selected')).includes(parentId),
          'click the design centreline, rather than a generated member',
        );
        const summarize = (p) =>
          p.features
            .filter((f) => memberIds.includes(f.id))
            .map((f) => {
              const stations = [0];
              for (let i = 1; i < f.nodes.length; i++) {
                const a = p.nodes[f.nodes[i - 1]],
                  b = p.nodes[f.nodes[i]];
                stations.push(stations.at(-1) + Math.hypot(b.x - a.x, b.y - a.y));
              }
              return {
                id: f.id,
                structure: f.structure,
                spans: (f.spans || []).map((s) => ({
                  kind: s.kind,
                  from: stations[f.nodes.indexOf(s.from)] / stations.at(-1),
                  to: stations[f.nodes.indexOf(s.to)] / stations.at(-1),
                })),
              };
            });
        const before = summarize(source);
        await shot('haiyan-before');
        for (let i = 0; i < 4; i++) {
          const point = await run(
            `fixture.nodes[fixture.features.find(f=>f.id===${JSON.stringify(parentId)}).nodes[${nodeIndex}]]`,
          );
          await input.drag(
            await at(point.x, point.y),
            await at(point.x + (i % 2 ? -10 : 20), point.y + (i % 2 ? 8 : -12)),
            { steps: 10, settle: 180 },
          );
        }
        await click('#saveAs');
        await wait(300);
        const saved = JSON.parse(await fs.readFile(path.join(output, 'saved.ofmp'), 'utf8')),
          after = summarize(saved);
        for (const f of after) {
          assert.equal(f.structure, 'ground');
          assert.equal(f.spans.length, 1);
          assert.equal(f.spans[0].kind, 'tunnel');
          assert.ok(
            f.spans[0].from > 0.45 && f.spans[0].to < 0.7,
            'a local tunnel must not expand to the whole member',
          );
        }
        const updated = saved.nodes[saved.features.find((f) => f.id === parentId).nodes[nodeIndex]];
        assert.ok(Math.hypot(updated.x - q.x, updated.y - q.y) > 5, 'the node actually moved');
        await shot('haiyan-after');
        return { before, after };
      });
      await check('adjacent outline-only surfaces prefer the polygon containing the pointer', async () => {
        await load(
          `addFeature(p,'park',${rect(200, 250, 700, 600)},{id:'left'});addFeature(p,'residential',${rect(900, 250, 700, 600)},{id:'right'});`,
        );
        await click('[data-tool=select]');
        const evidence = [];
        for (const [x, id] of [
          [896, 'left'],
          [904, 'right'],
        ]) {
          await input.click(await at(x, 550));
          assert.deepEqual(await run('__ofmpInputDebug().selected'), [id]);
          evidence.push({ x, id });
          await input.key('Escape');
        }
        await shot('surface-contained-hit');
        return { evidence };
      });
      await check('newly drawn city extension adds its new junction without duplicating the old signals', async () => {
        await load(
          `p.extent={width:3000,height:1800};p.defaults.primary={smartRoadEnabled:false,properties:{oneway:'no'}};addFeature(p,'residential',${rect(50, 50, 1450, 1500)});for(const [id,points]of [['a',[{x:100,y:800},{x:1450,y:800}]],['b',[{x:800,y:100},{x:800,y:1450}]]])addFeature(p,'primary',points,{id,properties:{oneway:'no'},style:{widthM:20},extensions:{smartRoad:{enabled:false}}});`,
        );
        await openScatter();
        await choose('[data-scatter-category]', 'traffic_signals');
        await input.move(await at(700, 700));
        await until('document.querySelectorAll("[data-scatter-preview]").length===1');
        await input.click(await at(700, 700));
        await until('fixture.features.filter(f=>f.category==="traffic_signals").length===1');
        await shot('city-before-extension');
        await choose('[data-scatter-category]', 'bus_stop');
        await click('.fill-advanced > summary');
        await value('[data-scatter-density]', 3);
        await input.move(await at(700, 700));
        await until('document.querySelectorAll("[data-scatter-preview]").length>0');
        await input.click(await at(700, 700));
        await until('fixture.features.some(f=>f.category==="bus_stop")');
        const oldStops = await run(
          'fixture.features.filter(f=>f.category==="bus_stop").map(f=>({id:f.id,...fixture.nodes[f.nodes[0]],direction:f.extensions.scatter.direction}))',
        );
        await input.key('Escape');
        await layer('residential', '住宅用地');
        await click('[data-tool=draw]');
        for (const q of [
          [1450, 50],
          [2850, 50],
          [2850, 1550],
          [1450, 1550],
        ])
          await input.click(await at(...q));
        await input.key('Enter');
        await wait(150);
        await input.key('Escape');
        await layer('primary', '主干道');
        await click('[data-tool=draw]');
        for (const q of [
          [1450, 800],
          [2800, 800],
        ])
          await input.click(await at(...q));
        await input.key('Enter');
        await wait(150);
        await input.key('Escape');
        await click('[data-tool=draw]');
        for (const q of [
          [2100, 100],
          [2100, 1450],
        ])
          await input.click(await at(...q));
        await input.key('Enter');
        await input.key('Escape');
        await shot('city-extension-drawn');
        await openScatter();
        await choose('[data-scatter-category]', 'traffic_signals');
        await input.move(await at(700, 700));
        await until('document.querySelectorAll("[data-scatter-preview]").length===1');
        await input.click(await at(700, 700));
        await until('fixture.features.filter(f=>f.category==="traffic_signals").length===2');
        const positions = await run(
          'fixture.features.filter(f=>f.category==="traffic_signals").map(f=>fixture.nodes[f.nodes[0]])',
        );
        assert.ok(positions.some((q) => Math.abs(q.x - 2100) < 10));
        assert.equal(positions.filter((q) => Math.abs(q.x - 800) < 10).length, 1);
        await shot('city-new-junction-added');
        await input.move(await at(750, 700));
        await until('document.querySelector("[data-fill-status]").textContent.includes("已完成本类")');
        await choose('[data-scatter-category]', 'bus_stop');
        await input.move(await at(700, 700));
        await until('document.querySelectorAll("[data-scatter-preview]").length>0');
        await shot('city-bus-extension-preview');
        await input.click(await at(700, 700));
        await until('fixture.features.filter(f=>f.category==="bus_stop").length>' + oldStops.length);
        const allStops = await run(
            'fixture.features.filter(f=>f.category==="bus_stop").map(f=>({id:f.id,...fixture.nodes[f.nodes[0]],direction:f.extensions.scatter.direction}))',
          ),
          newStops = allStops.filter((p) => !oldStops.some((q) => q.id === p.id)),
          data = await run(
            `import('./src/editor/scatter/bus.js').then(m=>({minimum:m.BUS_SCATTER_DATA.withinGroupSpacing10,station:m.BUS_SCATTER_DATA.stationSpacing10,median:m.BUS_SCATTER_DATA.stationSpacingMedian}))`,
          );
        assert.ok(newStops.some((p) => p.x > 1600));
        for (const p of newStops)
          for (const q of oldStops) {
            const d = Math.hypot(p.x - q.x, p.y - q.y);
            assert.ok(d >= data.minimum - 1e-6, 'new city duplicated an existing platform');
            if (
              p.direction &&
              q.direction &&
              p.direction.x * q.direction.x + p.direction.y * q.direction.y > Math.SQRT1_2
            )
              assert.ok(d >= data.station - 1e-6, 'seam creates two too-close stops on the same travel side');
          }
        assert.ok(
          allStops.some((p) => Math.abs(p.x - 1450) < 2 * data.median && Math.abs(p.y - 800) < 50),
          'the route seam has an artificial long station gap',
        );
        await shot('city-bus-extension-created');
        return { positions, oldStops: oldStops.length, newStops: newStops.length };
      });
      await check('saved city all-facilities scatter is complete on repeat and has commercial hosts', async () => {
        const source = await fs.readFile(
          path.join(root, '.desktop-test/scatter-display-roads-2026-11-01/source.ofmp'),
          'utf8',
        );
        await input.key('Escape');
        await run(`window.fixture=${source};__ofmpLoadProjectForTest(fixture)`);
        await wait(500);
        const middle = () =>
          run(
            '(()=>{const r=document.getElementById("map").getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()',
          );
        const pan = async (q) => {
          for (let i = 0; i < 80; i++) {
            const a = await at(q.x, q.y),
              b = await middle(),
              dx = b.x - a.x,
              dy = b.y - a.y;
            if (Math.hypot(dx, dy) < 3) return;
            await input.drag(
              b,
              { x: b.x + Math.max(-320, Math.min(320, dx)), y: b.y + Math.max(-240, Math.min(240, dy)) },
              { button: 'middle', steps: 3 },
            );
          }
          throw Error('pan failed');
        };
        const zoom = async (scale) => {
          for (let i = 0; i < 45; i++) {
            const current = await run('document.getElementById("map").getScreenCTM().a');
            if (current >= scale * 0.9 && current <= scale * 1.1) return;
            await input.wheel(await middle(), current < scale ? -100 : 100);
            await wait(60);
          }
        };
        const point = { x: 14500, y: 10900 };
        await pan(point);
        await zoom(0.32);
        await pan(point);
        await openScatter();
        await click('[data-scatter-all]');
        const base = await run('fixture.features.length'),
          started = Date.now();
        await input.move(await at(point.x, point.y));
        await until('document.querySelectorAll("[data-scatter-preview]").length>100');
        const previewCount = await run('document.querySelectorAll("[data-scatter-preview]").length'),
          previewMs = Date.now() - started;
        await shot('saved-city-all-preview');
        await input.click(await at(point.x, point.y));
        await until(
          'fixture.features.length>' +
            base +
            '&&document.querySelector("[data-fill-status]").textContent.startsWith("已散布")',
        );
        const count = await run('fixture.features.length-' + base);
        assert.equal(count, previewCount);
        assert.equal(await run('new Set(fixture.extensions.facilityScatter.areas.map(a=>a.category)).size'), 49);
        await shot('saved-city-all-created');
        const stats = await run(
          `(()=>{const byType={},byHost={};for(const f of fixture.features.slice(${base})){byType[f.category]=(byType[f.category]||0)+1;const id=f.extensions?.scatter?.host,h=fixture.features.find(h=>h.id===id);if(h)byHost[h.category]=(byHost[h.category]||0)+1;}return{byType,byHost}})()`,
        );
        assert.ok(stats.byHost.building_commercial > 0, 'commercial buildings received no facilities');
        await input.move(await at(point.x + 20, point.y));
        await until('document.querySelector("[data-fill-status]").textContent.includes("已完成本类")');
        assert.equal(await run('document.querySelectorAll("[data-scatter-preview]").length'), 0);
        await input.key('Escape');
        const scenes = await run(
          `(()=>{const hosts=fixture.features.filter(f=>f.geometry==='polygon'&&['building_retail','building_commercial','apartments','park'].includes(f.category)).map(f=>{const ps=f.nodes.map(id=>fixture.nodes[id]),x=Math.min(...ps.map(p=>p.x)),y=Math.min(...ps.map(p=>p.y)),x2=Math.max(...ps.map(p=>p.x)),y2=Math.max(...ps.map(p=>p.y));return{id:f.id,category:f.category,x:(x+x2)/2,y:(y+y2)/2,size:(x2-x)*(y2-y)}});return ['building_retail','building_commercial','apartments','park'].map(category=>hosts.filter(f=>f.category===category).sort((a,b)=>b.size-a.size)[0]).filter(Boolean)})()`,
        );
        for (const [i, scene] of scenes.entries()) {
          await zoom(0.32);
          await pan(scene);
          await zoom(3.6);
          await pan(scene);
          await shot('saved-city-host-' + i + '-' + scene.category);
        }
        await fs.writeFile(
          path.join(output, 'saved-city-stats.json'),
          JSON.stringify({ previewMs, count, ...stats, scenes }, null, 2),
        );
        await fs.writeFile(path.join(output, 'generated.ofmp'), await run('JSON.stringify(fixture)'));
        return { previewMs, count, ...stats, scenes };
      });
      console.log(JSON.stringify({ output, results, errors }));
      clearTimeout(timer);
      app.exit(results.every((r) => r.pass) && !errors.length ? 0 : 1);
    } catch (e) {
      console.error(e);
      await shot('fatal').catch(() => {});
      clearTimeout(timer);
      app.exit(1);
    }
  }),
);
require(
  process.env.OFMP_FACILITIES_PACKAGED
    ? path.join(root, 'release/1.0.0/OFMP-win32-x64/resources/app/electron/main.cjs')
    : '../../electron/main.cjs',
);
