const { app, dialog } = require('electron'),
  fs = require('node:fs/promises'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const root = require('../helpers/project-root.cjs'),
  { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const output = path.join(root, '.desktop-test/fill-robustness-2026-10-30/delivery-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
let exportFile;
dialog.showSaveDialog = async () => ({
  canceled: false,
  filePath: (exportFile = path.join(output, 'per-layer.svg')),
});
const timer = setTimeout(() => app.exit(2), 480000);
app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents,
      input = await createNativeInput(wc),
      wait = (ms) => new Promise((r) => setTimeout(r, ms)),
      results = [];
    const run = async (expression) => {
      const r = await wc.debugger.sendCommand('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    };
    const until = async (expr) => {
      for (let i = 0; i < 1200; i++) {
        if (await run(expr)) return;
        await wait(50);
      }
      throw Error('timeout ' + expr + ' ' + (await run('document.querySelector("[data-fill-status]")?.textContent')));
    };
    const click = async (selector) => {
      const p = await run(
        `(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('missing '+${JSON.stringify(selector)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
      );
      await input.click(p);
      await wait(100);
    };
    const at = (x, y) =>
      run(
        `(()=>{const p=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:p.x,y:p.y}})()`,
      );
    const shot = async (name) => {
      await run('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r))))');
      wc.invalidate();
      await wait(100);
      await fs.writeFile(path.join(output, name + '.png'), (await wc.capturePage()).toPNG());
    };
    const choose = async (selector, value) => {
      const i = await run(
        `[...document.querySelector(${JSON.stringify(selector)}).options].findIndex(o=>o.value===${JSON.stringify(value)})`,
      );
      assert.ok(i >= 0);
      await click(selector);
      await input.key('Home');
      for (let j = 0; j < i; j++) await input.key('ArrowDown');
      await input.key('Enter');
    };
    const number = async (selector, value) => {
      await click(selector);
      await input.keyDown('Control');
      await input.key('a');
      await input.keyUp('Control');
      await wc.debugger.sendCommand('Input.insertText', {
        text: String(value),
      });
      await input.key('Tab');
    };
    const load = async (body) => {
      await input.key('Escape');
      await run(
        `(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:600,height:420};p.extensions.display.snap=false;p.extensions.display.lodEnabled=false;${body};window.fixture=p;await __ofmpLoadProjectForTest(p)})()`,
      );
      await wait(250);
    };
    const check = async (name, fn) => {
      console.log('START ' + name);
      const start = performance.now();
      try {
        const detail = await fn();
        results.push({
          name,
          pass: true,
          ms: performance.now() - start,
          ...detail,
        });
      } catch (e) {
        results.push({ name, pass: false, error: e.stack });
        await shot('failure-' + results.length).catch(() => {});
      }
      await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2));
      console.log(JSON.stringify(results.at(-1)));
    };
    try {
      await fs.mkdir(output, { recursive: true });
      win.setSize(1500, 1000);
      wc.setBackgroundThrottling(false);
      await until('typeof __ofmpLoadProjectForTest==="function"');
      await check('manual inspector page survives blank selection, object types and unavailable pages', async () => {
        await load(
          `addFeature(p,'building',[{x:80,y:70},{x:190,y:70},{x:190,y:170},{x:80,y:170}],{id:'house'});addFeature(p,'street',[{x:280,y:100},{x:520,y:100}],{id:'street',extensions:{smartRoad:{enabled:false}}});`,
        );
        await input.click(await at(130, 120));
        await click('[data-tab="properties"]');
        await input.click(await at(350, 300));
        await input.click(await at(400, 100));
        assert.equal(await run('document.querySelector(".property-tabs .active").dataset.tab'), 'properties');
        await click('[data-tab="layer"]');
        await input.click(await at(130, 120));
        assert.equal(await run('document.querySelector(".property-tabs .active").dataset.tab'), 'layer');
        await click('[data-tab="properties"]');
        await input.click(await at(400, 100));
        await click('[data-tab="road"]');
        await input.click(await at(130, 120));
        await input.click(await at(400, 100));
        assert.equal(
          await run('document.querySelector(".property-tabs .active").dataset.tab'),
          'road',
          'automatic unavailable-page fallback overwrote the manual choice',
        );
        await shot('remembered-inspector');
        const savedProject = await run('JSON.stringify(fixture)');
        wc.reload();
        await wait(900);
        await until('typeof __ofmpLoadProjectForTest==="function"');
        await run(
          `(async()=>{window.fixture=JSON.parse(${JSON.stringify(savedProject)});await __ofmpLoadProjectForTest(fixture)})()`,
        );
        await wait(200);
        await input.click(await at(400, 100));
        assert.equal(
          await run('document.querySelector(".property-tabs .active").dataset.tab'),
          'road',
          'inspector memory did not survive app reload',
        );
      });
      await check('every export layer has a five metre default and independent remembered output width', async () => {
        await load(
          `addFeature(p,'street',[{x:20,y:100},{x:580,y:100}],{id:'street',extensions:{smartRoad:{enabled:false}}});addFeature(p,'tertiary',[{x:20,y:240},{x:580,y:240}],{id:'tertiary',extensions:{smartRoad:{enabled:false}}});`,
        );
        await click('#export');
        await choose('#exportMapMode', 'line');
        assert.equal(
          await run('[...document.querySelectorAll("[data-export-width]")].length'),
          await run('[...document.querySelectorAll("[data-export-leaf]")].length'),
        );
        assert.ok(await run('[...document.querySelectorAll("[data-export-width]")].every(e=>Number(e.value)===5)'));
        await number('[data-export-width="street"]', 3);
        await number('[data-export-width="tertiary"]', 7);
        await shot('per-layer-export-controls');
        await click('#confirmExport');
        await until('!document.getElementById("exportDialog").open');
        const svg = await fs.readFile(exportFile, 'utf8');
        assert.match(svg, /data-id="street"[^>]*stroke-width="3"/);
        assert.match(svg, /data-id="tertiary"[^>]*stroke-width="7"/);
        await click('#export');
        assert.equal(await run('document.querySelector("[data-export-width=street]").value'), '3');
        assert.equal(await run('document.querySelector("[data-export-width=tertiary]").value'), '7');
        await input.key('Escape');
      });
      const openFill = async (mode, style) => {
        await click('#layerSearch');
        await input.keyDown('Control');
        await input.key('a');
        await input.keyUp('Control');
        await wc.debugger.sendCommand('Input.insertText', { text: '建筑' });
        await click('[data-category="building"] .layer-name');
        await click('#fillTool');
        await until('!!document.querySelector("[data-fill-mode]")');
        await choose('[data-fill-mode]', mode);
        await choose('[data-fill-style]', style);
        await wait(350);
      };
      const batch = () =>
        run(
          'fixture.features.filter(f=>f.extensions?.buildingGenerator).map(f=>({source:f.extensions.buildingGenerator,points:f.nodes.map(id=>fixture.nodes[id])}))',
        );
      await check('twelve single-building rerolls never reuse one template building', async () => {
        await load('');
        await openFill('single', 'north-america');
        const q = await at(300, 210);
        await input.click(q);
        await until('document.querySelector("[data-fill-status]")?.textContent.includes("已生成")');
        const keys = [],
          timings = [];
        for (let i = 0; i < 12; i++) {
          if (i) {
            const start = performance.now(),
              before = await run('fixture.features.find(f=>f.extensions?.buildingGenerator)?.id');
            await input.key(i % 2 ? 'Tab' : 'Enter');
            await until(
              `fixture.features.find(f=>f.extensions?.buildingGenerator)?.id!==${JSON.stringify(before)}&&document.querySelector('[data-fill-status]')?.textContent.includes('已重新生成')`,
            );
            timings.push(performance.now() - start);
          }
          const made = await batch();
          assert.equal(made.length, 1);
          const key = made[0].source.sourceTemplateIndex + ':' + made[0].source.sourceBuildingIndex;
          assert.ok(!keys.includes(key), 'reused ' + key);
          keys.push(key);
        }
        await shot('single-reroll-12');
        return { keys, timings };
      });
      await check('six block rerolls change source combinations and retain road spacing', async () => {
        await load(
          `addFeature(p,'tertiary',[{x:80,y:60},{x:520,y:60},{x:520,y:360},{x:80,y:360},{x:80,y:60}],{id:'road',style:{widthM:10},extensions:{smartRoad:{enabled:false}}});`,
        );
        await openFill('block', 'china');
        await input.move(await at(300, 200));
        await until('!!document.querySelector("[data-fill-preview]")');
        await input.click(await at(300, 200));
        await until('document.querySelector("[data-fill-status]")?.textContent.includes("已生成")');
        const keys = [],
          timings = [];
        for (let i = 0; i < 6; i++) {
          if (i) {
            const start = performance.now(),
              before = await run('fixture.features.find(f=>f.extensions?.buildingGenerator)?.id');
            await input.key('Tab');
            await until(
              `fixture.features.find(f=>f.extensions?.buildingGenerator)?.id!==${JSON.stringify(before)}&&document.querySelector('[data-fill-status]')?.textContent.includes('已重新生成')`,
            );
            timings.push(performance.now() - start);
          }
          const made = await batch(),
            key = [...new Set(made.map((f) => f.source.sourceTemplateIndex))].sort().join(',');
          assert.ok(!keys.includes(key), 'reused whole source set ' + key);
          keys.push(key);
          for (const f of made)
            assert.ok(
              f.points.every((p) => p.x >= 86 - 1e-4 && p.x <= 514 + 1e-4 && p.y >= 66 - 1e-4 && p.y <= 354 + 1e-4),
              'building misses one metre road setback',
            );
        }
        await shot('block-reroll-6');
        return { keys, timings };
      });
    } catch (e) {
      results.push({ name: 'harness', pass: false, error: e.stack });
    }
    await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2));
    console.log(
      JSON.stringify({
        output,
        passed: results.filter((r) => r.pass).length,
        failed: results.filter((r) => !r.pass).length,
      }),
    );
    clearTimeout(timer);
    app.exit(results.every((r) => r.pass) ? 0 : 1);
  }),
);
require('../../electron/main.cjs');
