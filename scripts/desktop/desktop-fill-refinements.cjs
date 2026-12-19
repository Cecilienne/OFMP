const { app } = require('electron'),
  fs = require('node:fs/promises'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const root = require('../helpers/project-root.cjs'),
  { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const output = path.join(root, '.desktop-test', 'fill-refinements-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timer = setTimeout(() => app.exit(2), 600000);
app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents,
      input = await createNativeInput(wc),
      run = (s) => wc.executeJavaScript(s),
      wait = (ms) => new Promise((r) => setTimeout(r, ms)),
      results = [];
    wc.on('console-message', (e) => {
      if (e.level === 'error' || e.level >= 3) console.error('Renderer', e.message);
    });
    const at = (x, y) =>
      run(
        `(()=>{const p=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:p.x,y:p.y}})()`,
      );
    async function click(selector) {
      const q = await run(
        `(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Missing '+${JSON.stringify(selector)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
      );
      await input.click(q);
      await wait(100);
    }
    async function until(s) {
      for (let i = 0; i < 600; i++) {
        if (await run(s)) return;
        await wait(100);
      }
      throw Error('Timeout ' + s + ' ' + (await run('document.querySelector("[data-fill-status]")?.textContent')));
    }
    async function choose(id, text) {
      await click('#layerSearch');
      await input.keyDown('Control');
      await input.key('a');
      await input.keyUp('Control');
      await wc.debugger.sendCommand('Input.insertText', { text });
      await wait(100);
      await click('[data-category="' + id + '"] .layer-name');
    }
    async function shot(name, selector = '.inspector') {
      const r = await run(
        `(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:Math.ceil(r.x),y:Math.ceil(r.y),width:Math.floor(r.width),height:Math.floor(r.height)}})()`,
      );
      await fs.writeFile(path.join(output, name + '.png'), (await wc.capturePage(r)).toPNG());
    }
    async function load() {
      await input.key('Escape');
      await run(
        `(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:600,height:450};p.extensions.display.lodEnabled=false;for(const [a,b]of [[[100,100],[360,100]],[[360,100],[360,320]],[[360,320],[100,320]],[[100,320],[100,100]]])addFeature(p,'tertiary',[{x:a[0],y:a[1]},{x:b[0],y:b[1]}],{extensions:{smartRoad:{enabled:false}},style:{widthM:8}});addFeature(p,'building',[{x:150,y:140},{x:190,y:140},{x:190,y:180},{x:150,y:180}],{id:'house'});await window.__ofmpLoadProjectForTest(p)})()`,
      );
      await wait(300);
    }
    async function begin(id, text) {
      await load();
      await choose(id, text);
      await input.key('y');
      await until('window.__ofmpInputDebug().tool==="fill"');
    }
    async function check(name, fn) {
      console.log('START', name);
      try {
        await fn();
        results.push({ name, pass: true });
      } catch (error) {
        results.push({ name, pass: false, error: error.stack });
        await shot('failed-' + results.length).catch(() => {});
      }
      console.log(JSON.stringify(results.at(-1)));
      await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2));
    }
    try {
      await fs.mkdir(output, { recursive: true });
      win.setSize(1600, 1050);
      wc.focus();
      wc.setBackgroundThrottling(false);
      await until('typeof window.__ofmpLoadProjectForTest==="function"');
      await check('fill exposes ordinary inspector tabs and only its own tab performs fill', async () => {
        await begin('building', '建筑');
        assert.ok(
          await run('!!document.querySelector(".property-tabs [data-tab=layer]")'),
          'fill removed ordinary tabs',
        );
        await click('.property-tabs [data-tab=layer]');
        assert.equal(await run('window.__ofmpInputDebug().tool'), 'select');
        await input.move(await at(240, 230));
        await wait(250);
        assert.equal(await run('!!document.querySelector("[data-fill-preview]")'), false);
        await input.click(await at(170, 160));
        assert.ok(await run('window.__ofmpInputDebug().selected.includes("house")'));
        await click('.property-tabs [data-tab=fill]');
        assert.equal(await run('window.__ofmpInputDebug().tool'), 'fill');
        await shot('common-tabs');
      });
      await check('C switches straight to remembered building layer without a picker or draft', async () => {
        await begin('residential', '住宅用地');
        await input.key('c');
        assert.equal(await run('!!document.querySelector(".layer-picker")'), false);
        assert.equal(await run('window.__ofmpInputDebug().tool'), 'fill');
        assert.ok(await run('!!document.querySelector("[data-fill-style]")'));
        assert.equal(
          await run(
            '(async()=>{const{category}=await import("./src/editor/model/model.js");return category(window.__ofmpSelectionSummary().active).group})()',
          ),
          '建筑',
        );
      });
      await check('Z selects a land layer through the picker without starting polygon drawing', async () => {
        await begin('building', '建筑');
        await input.key('z');
        assert.ok(await run('!!document.querySelector(".layer-picker")'));
        await input.key('ArrowDown');
        await input.key('Enter');
        assert.equal(await run('window.__ofmpInputDebug().tool'), 'fill');
        assert.equal(
          await run(
            '(async()=>{const{category}=await import("./src/editor/model/model.js");return category(window.__ofmpSelectionSummary().active).group})()',
          ),
          '用地',
        );
        assert.ok(await run('!!document.querySelector(".property-tabs [data-tab=fill]")'));
      });
      await check('fill survives sidebar changes, undo and redo without isolating a category', async () => {
        await begin('residential', '住宅用地');
        await input.click(await at(260, 250));
        await until('window.__ofmpInputDebug().featureCount===6');
        await choose('park', '绿地');
        await input.keyDown('Control');
        await input.key('z');
        await input.keyUp('Control');
        await until('window.__ofmpInputDebug().featureCount===5');
        assert.equal(await run('window.__ofmpInputDebug().tool'), 'fill');
        assert.ok(await run('!!document.querySelector(".property-tabs [data-tab=layer]")'));
        assert.equal(await run('window.__ofmpSelectionSummary().viewOnly'), null);
        await input.keyDown('Control');
        await input.keyDown('Shift');
        await input.key('z');
        await input.keyUp('Shift');
        await input.keyUp('Control');
        await until('window.__ofmpInputDebug().featureCount===6');
        assert.equal(await run('window.__ofmpInputDebug().tool'), 'fill');
        await shot('undo-restored-tabs');
      });
      await check('fill subtabs restore the last selected layer of each category', async () => {
        await begin('building', '建筑');
        assert.ok(await run('!!document.querySelector("[data-fill-type=land]")'), 'no land/building subtabs');
        await choose('building_office', '写字楼');
        await click('[data-fill-type=land]');
        assert.equal(await run('window.__ofmpInputDebug().tool'), 'fill');
        await choose('commercial', '商业用地');
        await click('[data-fill-type=building]');
        assert.equal(await run('window.__ofmpSelectionSummary().active'), 'building_office');
        await click('[data-fill-type=land]');
        assert.equal(await run('window.__ofmpSelectionSummary().active'), 'commercial');
        await shot('land-subtab');
        await click('[data-fill-type=building]');
        await shot('building-subtab');
      });
      await check('fill does not enter a building-only or land-only display through layer controls', async () => {
        await begin('building', '建筑');
        await click('[data-category="building"] [data-action="view"]');
        assert.equal(await run('window.__ofmpSelectionSummary().viewOnly'), null);
        assert.equal(await run('window.__ofmpInputDebug().tool'), 'fill');
        await input.key('z');
        await input.key('c');
        assert.equal(await run('!!document.querySelector(".layer-picker")'), false);
        assert.equal(await run('window.__ofmpInputDebug().tool'), 'fill');
      });
      await check('subtabs also remember layers selected before entering the fill tool', async () => {
        await load();
        await choose('commercial', '商业用地');
        await choose('building_office', '写字楼');
        await input.key('y');
        await click('[data-fill-type=land]');
        assert.equal(await run('window.__ofmpSelectionSummary().active'), 'commercial');
        await click('[data-fill-type=building]');
        assert.equal(await run('window.__ofmpSelectionSummary().active'), 'building_office');
      });
      await check('mouse confirmation in the land picker chooses a layer without filling or drawing', async () => {
        await begin('building', '建筑');
        const before = await run('window.__ofmpInputDebug().featureCount');
        await input.move(await at(260, 250));
        await input.key('z');
        await click('.layer-picker .picker-row.current');
        assert.equal(await run('window.__ofmpInputDebug().tool'), 'fill');
        assert.equal(await run('!!document.querySelector(".layer-picker")'), false);
        assert.equal(await run('window.__ofmpInputDebug().featureCount'), before);
      });
      await check('undo on a common tab keeps that tab inactive for filling and Y reopens the fill tab', async () => {
        await begin('residential', '住宅用地');
        await input.click(await at(260, 250));
        await until('window.__ofmpInputDebug().featureCount===6');
        await click('.property-tabs [data-tab=layer]');
        await input.keyDown('Control');
        await input.key('z');
        await input.keyUp('Control');
        await until('window.__ofmpInputDebug().featureCount===5');
        assert.equal(await run('window.__ofmpInputDebug().tool'), 'select');
        assert.ok(await run('!!document.querySelector(".property-tabs [data-tab=layer].active")'));
        await input.key('y');
        assert.equal(await run('window.__ofmpInputDebug().tool'), 'fill');
        assert.ok(await run('!!document.querySelector(".property-tabs [data-tab=fill].active")'));
      });
    } catch (error) {
      results.push({ name: 'harness', pass: false, error: error.stack });
    }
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
