const { app } = require('electron'),
  fs = require('node:fs/promises'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const root = require('../helpers/project-root.cjs'),
  { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const output = path.join(root, '.desktop-test/performance-2026-10-30/ui-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timer = setTimeout(() => app.exit(2), 240000);
app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents,
      input = await createNativeInput(wc),
      run = async (expression) => {
        const r = await wc.debugger.sendCommand('Runtime.evaluate', {
          expression,
          awaitPromise: true,
          returnByValue: true,
        });
        if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
        return r.result.value;
      },
      wait = (ms = 120) => new Promise((r) => setTimeout(r, ms)),
      results = [];
    const click = async (selector) => {
      const p = await run(
        `(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('missing '+${JSON.stringify(selector)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
      );
      await input.click(p);
      await wait();
    };
    const at = (x, y) =>
      run(
        `(()=>{const p=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:p.x,y:p.y}})()`,
      );
    const load = (code) =>
      run(
        `(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:500,height:350};p.extensions.display.lodEnabled=false;p.extensions.display.snap=false;${code};window.roundProject=p;await __ofmpLoadProjectForTest(p)})()`,
      );
    const check = async (name, fn) => {
      if (process.env.OFMP_ROUND_CASE && !name.startsWith(process.env.OFMP_ROUND_CASE)) return;
      console.log('START ' + name);
      try {
        await fn();
        results.push({ name, pass: true });
      } catch (e) {
        results.push({ name, pass: false, error: e.stack });
        console.error(e.stack);
      }
      await fs.writeFile(path.join(output, name.split(' ')[0] + '.png'), (await wc.capturePage()).toPNG());
      await fs.writeFile(path.join(output, 'result.json'), JSON.stringify(results, null, 2));
    };
    try {
      await fs.mkdir(output, { recursive: true });
      win.setSize(1550, 1020);
      wc.focus();
      await wait(650);
      await check('engineering road and rail constraints are independent and persist through reopening', async () => {
        await load('');
        await click('[data-category=primary] .layer-name');
        await click('#engineeringTool');
        const values = () =>
          run(
            `[...document.querySelectorAll('.engineering-output-layer')][0].parentElement.querySelectorAll('input[type=number]')`,
          ).catch(() => null);
        const fields = () =>
          run(
            `(()=>{const p=document.querySelector('.engineering-output-layer').parentElement;return [...p.querySelectorAll('label')].filter(l=>l.textContent.match(/最小半径|最大曲率/)).map(l=>({text:l.textContent,value:Number(l.querySelector('input').value)}))})()`,
          );
        const edit = async (label, value) => {
          const q = await run(
            `(()=>{const e=[...document.querySelectorAll('.engineering-output-layer')][0].parentElement;const i=[...e.querySelectorAll('label')].find(l=>l.textContent.includes(${JSON.stringify(label)})).querySelector('input');const r=i.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
          );
          await input.click(q);
          await input.keyDown('Control');
          await input.key('a');
          await input.keyUp('Control');
          await wc.debugger.sendCommand('Input.insertText', { text: String(value) });
          await input.key('Tab');
          await wait();
        };
        await edit('最小半径', 123);
        await edit('最大曲率', 0.00025);
        await click('#engineeringTool');
        await click('#layerSearch');
        await wc.debugger.sendCommand('Input.insertText', { text: '干线铁路' });
        await click('[data-category=rail] .layer-name');
        await click('#engineeringTool');
        const rail = await fields();
        assert.notEqual(rail[0].value, 123, 'rail inherited road minimum radius');
        await edit('最小半径', 456);
        await edit('最大曲率', 0.00005);
        await click('#engineeringTool');
        await click('#layerSearch');
        await input.keyDown('Control');
        await input.key('a');
        await input.keyUp('Control');
        await wc.debugger.sendCommand('Input.insertText', { text: '主干道' });
        await click('[data-category=primary] .layer-name');
        await click('#engineeringTool');
        assert.deepEqual(
          (await fields()).map((x) => x.value),
          [123, 0.00025],
        );
        await click('#engineeringTool');
        const saved = await run('JSON.stringify(roundProject)');
        await run(`__ofmpLoadProjectForTest(${saved})`);
        await click('#engineeringTool');
        assert.deepEqual(
          (await fields()).map((x) => x.value),
          [123, 0.00025],
        );
      });
      await check('side-range allows middle-button panning after choosing its first point', async () => {
        await load(
          `addFeature(p,'primary',[{x:50,y:170},{x:440,y:170}],{id:'smart',extensions:{smartRoad:{enabled:true}},style:{widthM:10}})`,
        );
        await input.click(await at(180, 170));
        await click('.property-tabs [data-tab=road]');
        await click('[data-side-range=true]');
        await input.click(await at(130, 170));
        const before = await run('document.getElementById("map").getAttribute("viewBox")');
        await input.drag(await at(250, 230), await at(290, 250), { button: 'middle', steps: 8 });
        assert.notEqual(
          await run('document.getElementById("map").getAttribute("viewBox")'),
          before,
          'middle pan was consumed by range hover',
        );
        assert.ok(await run('!!document.querySelector("[data-side-range-preview]")'));
        await input.click(await at(330, 170));
        assert.equal(await run('roundProject.features.find(f=>f.id==="smart").extensions.smartRoadSections.length'), 1);
      });
      await check('hidden place label cannot be selected through its unpainted text box', async () => {
        for (const preset of ['osm-carto', 'gray', 'dark']) {
          const bundle = JSON.parse(
            await fs.readFile(path.join(root, 'assets/style-presets', preset + '.style'), 'utf8'),
          );
          await load(
            `const {applyStyleBundle}=await import('./src/editor/model/style-io.js');applyStyleBundle(p,${JSON.stringify(bundle)},{replace:true});for(const [id,priority]of[['label_city',1000],['label_town',1]]){p.styles[id].label={...p.styles[id].label,sizePx:32,priority,marginPx:0};p.extensions.display.minZoom[id]=0;p.extensions.display.maxZoom[id]=24;}addFeature(p,'label_town',[{x:250,y:150}],{id:'hidden',name:'BBBBBBBBBB'});addFeature(p,'label_city',[{x:200,y:150}],{id:'visible',name:'AAAAAAAAAA'})`,
          );
          const rendered = await run('[...document.querySelectorAll("#scene [data-label]")].map(n=>n.dataset.label)');
          console.log(JSON.stringify({ preset, rendered }));
          assert.ok(rendered.includes('visible'));
          assert.ok(!rendered.includes('hidden'), 'fixture did not suppress the colliding label');
          await input.click(await at(250, 150));
          assert.ok(!(await run('__ofmpInputDebug().selected.includes("hidden")')), 'invisible label was selected');
        }
      });
      await check(
        'camera applies a burst of native wheel steps and immediately edits the correct world position',
        async () => {
          await load('');
          await wait(500);
          await run(
            'window.cameraWheels=[];document.getElementById("map").addEventListener("wheel",e=>cameraWheels.push(e.deltaY),{passive:true})',
          );
          const q = await at(240, 160),
            before = await run(
              `(()=>{const e=document.getElementById('map'),m=e.getScreenCTM(),p=new DOMPoint(${q.x},${q.y}).matrixTransform(m.inverse());return{scale:m.a,x:p.x,y:p.y}})()`,
            );
          await Promise.all(
            Array.from({ length: 6 }, () =>
              wc.debugger.sendCommand('Input.dispatchMouseEvent', {
                type: 'mouseWheel',
                ...q,
                deltaX: 0,
                deltaY: -100,
              }),
            ),
          );
          await run('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
          const after = await run(
            `(()=>{const m=document.getElementById('map').getScreenCTM(),p=new DOMPoint(${q.x},${q.y}).matrixTransform(m.inverse());return{scale:m.a,x:p.x,y:p.y}})()`,
          );
          console.log(JSON.stringify({ before, after, wheels: await run('cameraWheels') }));
          assert.ok(Math.abs(after.scale / before.scale - 4) < 0.001);
          assert.ok(Math.hypot(after.x - before.x, after.y - before.y) < 1 / before.scale);
          await click('#layerSearch');
          await input.keyDown('Control');
          await input.key('a');
          await input.keyUp('Control');
          await wc.debugger.sendCommand('Input.insertText', { text: '自定义点' });
          await click('[data-category=custom_point] .layer-name');
          await input.key('Tab');
          await wc.debugger.sendCommand('Input.dispatchMouseEvent', {
            type: 'mouseWheel',
            ...q,
            deltaX: 0,
            deltaY: -100,
          });
          await input.click(q);
          const f = await run('__ofmpInputDebug().featureNodes.at(-1)');
          assert.equal(f.category, 'custom_point');
          assert.ok(Math.hypot(f.points[0].x - before.x, f.points[0].y - before.y) < 1);
          const current = await run('document.getElementById("map").getScreenCTM().a');
          await wc.debugger.sendCommand('Input.dispatchMouseEvent', {
            type: 'mouseWheel',
            ...q,
            deltaX: 0,
            deltaY: -4000,
          });
          await run('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
          const limited = await run('document.getElementById("map").getScreenCTM().a');
          assert.ok(
            Math.abs(limited / (current * 2 ** (Math.floor(Math.log2(500 / current) * 3) / 3)) - 1) < 0.001,
            'a coalesced burst discarded valid steps before the zoom limit',
          );
        },
      );
      await check('Tab confirms ordinary lines, polygons and continued paths', async () => {
        for (const [category, name, coords] of [
          [
            'custom_line',
            '自定义线',
            [
              [80, 100],
              [280, 100],
            ],
          ],
          [
            'custom_polygon',
            '自定义面',
            [
              [80, 100],
              [280, 100],
              [180, 230],
            ],
          ],
        ]) {
          await load('');
          await click('#layerSearch');
          await input.keyDown('Control');
          await input.key('a');
          await input.keyUp('Control');
          await wc.debugger.sendCommand('Input.insertText', { text: name });
          await click(`[data-category=${category}] .layer-name`);
          await input.key('Tab');
          for (const [x, y] of coords) await input.click(await at(x, y));
          await input.key('Tab');
          await wait();
          const features = await run('__ofmpInputDebug().featureNodes');
          assert.equal(features.length, 1, 'Tab discarded the drawn path');
          assert.equal(features[0].category, category);
          assert.equal(features[0].points.length, coords.length);
          if (category === 'custom_line') {
            await input.key('Escape');
            await input.click(await at(170, 100));
            await input.move(await at(280, 100));
            await input.key('Tab');
            await input.click(await at(360, 130));
            await input.key('Tab');
            await wait();
            const continued = await run('__ofmpInputDebug().featureNodes');
            assert.equal(continued.length, 1);
            assert.equal(continued[0].id, features[0].id);
            assert.equal(continued[0].points.length, 3);
          }
        }
      });
      console.log(JSON.stringify({ output, results }));
      clearTimeout(timer);
      app.exit(results.every((r) => r.pass) ? 0 : 1);
    } catch (e) {
      console.error(e.stack);
      clearTimeout(timer);
      app.exit(1);
    }
  }),
);
require('../../electron/main.cjs');
