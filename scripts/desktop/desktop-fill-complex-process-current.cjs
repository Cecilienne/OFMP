const { app } = require('electron'),
  fs = require('node:fs/promises'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const root = require('../helpers/project-root.cjs'),
  { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const base = path.join(root, '.desktop-test/performance-2026-10-30'),
  output = path.join(root,process.env.OFMP_PROCESS_OUTPUT||'.desktop-test/performance-2026-10-30','process-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timer = setTimeout(() => app.exit(2), 480000);
app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents,
      input = await createNativeInput(wc),
      results = [],
      wait = (ms = 100) => new Promise((r) => setTimeout(r, ms));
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
        await wait();
      }
      throw Error(
        'Timeout ' + expression + ' ' + (await run('document.querySelector("[data-fill-status]")?.textContent')),
      );
    };
    const click = async (selector) => {
      const p = await run(
        `(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Missing '+${JSON.stringify(selector)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
      );
      await input.click(p);
      await wait();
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
    const select = async (selector, value) => {
      const index = await run(
        `[...document.querySelector(${JSON.stringify(selector)}).options].findIndex(o=>o.value===${JSON.stringify(value)})`,
      );
      assert.ok(index >= 0);
      await click(selector);
      await input.key('Home');
      for (let i = 0; i < index; i++) await input.key('ArrowDown');
      await input.key('Enter');
      await wait(150);
    };
    const source = JSON.parse(await fs.readFile(process.env.OFMP_PROCESS_SOURCE||path.join(base, 'source.ofmp'), 'utf8')),
      edge = JSON.parse(await fs.readFile(path.join(base, 'edge-target.json'), 'utf8'));
    async function load(q, land = false, targetScale = 4) {
      await input.key('Escape');
      await run(
        `(async()=>{const{addFeature}=await import('./src/editor/model/model.js');const p=${JSON.stringify(source)};p.id='complex-process';p.name='复杂地图生成验收';${land ? `addFeature(p,'park',${JSON.stringify(edge.rings[0].slice(0, -1))},{id:'audit-land',name:'验收用地'});` : ''}window.processProject=p;await __ofmpLoadProjectForTest(p)})()`,
      );
      await wait(300);
      const box = await run(
        `(()=>{const r=document.getElementById('map').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
      );
      await input.drag(await at(q.x, q.y), box, { button: 'middle', steps: 4 });
      while ((await run('document.getElementById("map").getScreenCTM().a')) < targetScale) {
        await wc.debugger.sendCommand('Input.dispatchMouseEvent', {
          type: 'mouseWheel',
          ...box,
          deltaX: 0,
          deltaY: -100,
        });
        await wait(30);
      }
      await input.drag(await at(q.x, q.y), box, { button: 'middle', steps: 4 });
      await click('#layerSearch');
      await input.keyDown('Control');
      await input.key('a');
      await input.keyUp('Control');
      await wc.debugger.sendCommand('Input.insertText', { text: '建筑' });
      await click('[data-category="building"] .layer-name');
      await click('#fillTool');
      await until('!!document.querySelector("[data-fill-mode]")');
      await wait(350);
      await run('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
    }
    async function generated(name, action) {
      const before = await run('processProject.features.map(f=>f.id)'),
        count = before.length,
        start = performance.now();
      await action();
      await until('document.querySelector("[data-fill-status]")?.textContent.includes("已生成")');
      const ms = performance.now() - start,
        features = await run(
          `processProject.features.filter(f=>f.extensions?.buildingGenerator&&!${JSON.stringify(before)}.includes(f.id)).map(f=>({id:f.id,category:f.category,meta:f.extensions.buildingGenerator,nodes:f.nodes.map(id=>processProject.nodes[id])}))`,
        );
      assert.ok(features.length);
      await shot(name + '-result');
      return { ms, count: features.length, added: (await run('processProject.features.length')) - count, features };
    }
    async function check(name, action) {
      if (process.env.OFMP_PROCESS_CASE && !name.startsWith(process.env.OFMP_PROCESS_CASE)) return;
      console.log('START ' + name);
      try {
        results.push({ name, pass: true, ...(await action()) });
      } catch (e) {
        results.push({ name, pass: false, error: e.stack });
        console.error(e.stack);
        await shot(name + '-failure').catch(() => {});
      }
      await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2));
      console.log(JSON.stringify({ ...results.at(-1), features: undefined }));
    }
    try {
      await fs.mkdir(output, { recursive: true });
      win.setSize(1600, 1050);
      win.setPosition(-16000, 0);
      wc.focus();
      wc.setBackgroundThrottling(false);
      await until('typeof __ofmpLoadProjectForTest==="function"');
      await check('land', async () => {
        const q = { x: 14312.849576131912, y: 11716.6439246961 };
        await load({ x: 14344, y: 11752 }, false, 2.5);
        await select('[data-fill-style]', 'japan');
        await select('[data-fill-mode]', 'land');
        const start = performance.now();
        await input.move(await at(q.x, q.y));
        await until('!!document.querySelector("[data-fill-preview]")');
        const previewMs = performance.now() - start;
        await shot('land-preview');
        const result = await generated('land', async () => input.click(await at(q.x, q.y)));
        assert.ok(result.count > 3);
        return { previewMs, ...result };
      });
      await check('polygon', async () => {
        await load({ x: 13900, y: 12100 });
        await select('[data-fill-style]', 'global-commercial');
        await select('[data-fill-mode]', 'draw');
        assert.equal(await run('__ofmpInputDebug().tool'), 'polygon');
        for (const [x, y] of [
          [13850, 12060],
          [13950, 12060],
          [13950, 12140],
          [13850, 12140],
        ])
          await input.click(await at(x, y));
        await shot('polygon-draft');
        return generated('polygon', async () => input.key(process.env.OFMP_SKETCH_FINISH || 'Enter'));
      });
      await check('line', async () => {
        await load({ x: 13910, y: 12110 });
        await select('[data-fill-style]', 'north-america');
        await select('[data-fill-mode]', 'line');
        if (process.env.OFMP_ROW_ORIENTATION)
          await select('[data-fill-option=houseOrientation]', process.env.OFMP_ROW_ORIENTATION);
        assert.equal(await run('__ofmpInputDebug().tool'), 'line');
        for (const [x, y] of [
          [13860, 12120],
          [13920, 12120],
          [13980, 12105],
        ])
          await input.click(await at(x, y));
        await shot('line-draft');
        const result = await generated('line', async () => input.key(process.env.OFMP_SKETCH_FINISH || 'Enter'));
        assert.ok(result.count >= 4);
        const old = result.features.map((f) => f.id);
        await input.key('Tab');
        await until('document.querySelector("[data-fill-status]")?.textContent.includes("已重新生成")');
        assert.ok(await run(`${JSON.stringify(old)}.every(id=>!processProject.features.some(f=>f.id===id))`));
        await shot('line-rerolled');
        await input.keyDown('Control');
        await input.key('z');
        await input.keyUp('Control');
        assert.ok(await run(`${JSON.stringify(old)}.every(id=>__ofmpInputDebug().featureNodes.some(f=>f.id===id))`));
        const orientation = process.env.OFMP_ROW_ORIENTATION || 'long-perpendicular';
        assert.equal(await run('document.querySelector("[data-fill-option=houseOrientation]").value'), orientation);
        await select('[data-fill-mode]', 'single');
        await select('[data-fill-mode]', 'line');
        assert.equal(
          await run('document.querySelector("[data-fill-option=houseOrientation]").value'),
          orientation,
          'switching modes lost row orientation',
        );
        return result;
      });
      await check('city-edge', async () => {
        const q = { x: 19012.393363543266, y: 16913.066759856203 };
        await load(q);
        await select('[data-fill-mode]', 'block');
        await select('[data-fill-style]', 'china');
        if (!(await run('document.querySelector("[data-fill-option=ignoreLowRoads]").checked')))
          await click('[data-fill-option=ignoreLowRoads]');
        const start = performance.now();
        await input.move(await at(q.x, q.y));
        await until('!!document.querySelector("[data-fill-preview]")');
        const previewMs = performance.now() - start;
        await shot('city-edge-preview');
        return { previewMs, ...(await generated('city-edge', async () => input.click(await at(q.x, q.y)))) };
      });
      for(const entry of process.env.OFMP_LAND_CASES?JSON.parse(process.env.OFMP_LAND_CASES):[{name:'',x:13900,y:12100}])await check('land-fill'+(entry.name?'-'+entry.name:''), async () => {
        const q = { x:entry.x,y:entry.y };
        await load(q, false, 2);
        await click('[data-fill-type=land]');
        assert.equal(await run('document.querySelector("[data-fill-type=land]").getAttribute("aria-selected")'),'true','land tab did not activate');
        for(const option of ['ignoreLowRoads','excludeBuildings','excludeLand'])if(entry[option]!==undefined&&await run(`document.querySelector('[data-fill-option=${option}]').checked`)!==entry[option])await click(`[data-fill-option=${option}]`);
        if(entry.buildingFit!==undefined){await click('.fill-advanced summary');await click('[data-fill-option=buildingFit]');await input.key('Home');for(let i=0;i<Math.round(entry.buildingFit/.05);i++)await input.key('ArrowRight');}
        const start = performance.now();
        console.log('LAND_READY',entry.name,await run('JSON.stringify({active:__ofmpInputDebug().active,tool:__ofmpInputDebug().tool,settings:processProject.extensions.smartFill.mode,options:processProject.extensions.smartFill.land})'));
        await input.move(await at(q.x, q.y));
        await until('!!document.querySelector("[data-fill-preview]")');
        const previewMs = performance.now() - start;
        await shot('land-fill'+(entry.name?'-'+entry.name:'')+'-preview');
        if(process.env.OFMP_FIT_AUDIT){
          const initial=await run('document.querySelector("[data-fill-preview]").getAttribute("d")');
          await click('.fill-advanced summary');await click('[data-fill-option=buildingFit]');await input.key('Home');
          await input.move(await at(q.x,q.y));await until('!!document.querySelector("[data-fill-preview]")&&!document.querySelector("[data-fill-status]").textContent.includes("识别")');
          const loose=await run('document.querySelector("[data-fill-preview]").getAttribute("d")');assert.notEqual(initial,loose,'building-fit slider reused the previous open-site selection');
          await click('[data-fill-option=buildingFit]');await input.key('Home');for(let i=0;i<10;i++)await input.key('ArrowRight');
          await input.move(await at(q.x,q.y));await until('!!document.querySelector("[data-fill-preview]")&&!document.querySelector("[data-fill-status]").textContent.includes("识别")');
          assert.equal(await run('Number(document.querySelector("[data-fill-option=buildingFit]").value)'),.5);
          const restored=await run('document.querySelector("[data-fill-preview]").getAttribute("d")');assert.notEqual(restored,loose);await shot('land-default-frontage-preview');
        }
        const before = await run('processProject.features.map(f=>f.id)');
        await input.click(await at(q.x, q.y));
        await until('document.querySelector("[data-fill-status]")?.textContent.includes("已填充")');
        await shot('land-fill'+(entry.name?'-'+entry.name:'')+'-result');
        const features = await run(
          `processProject.features.filter(f=>!${JSON.stringify(before)}.includes(f.id)).map(f=>({id:f.id,category:f.category,points:f.nodes.map(id=>processProject.nodes[id]),rings:[f.nodes,...(f.holes||[])].map(ids=>ids.map(id=>processProject.nodes[id]))}))`,
        );
        assert.equal(features.length, 1);
        return { previewMs, features };
      });
      console.log(
        JSON.stringify({
          output,
          passed: results.filter((r) => r.pass).length,
          failed: results.filter((r) => !r.pass).length,
        }),
      );
      clearTimeout(timer);
      app.exit(results.every((r) => r.pass) ? 0 : 1);
    } catch (e) {
      console.error(e.stack);
      await shot('fatal').catch(() => {});
      clearTimeout(timer);
      app.exit(1);
    }
  }),
);
require('../../electron/main.cjs');
