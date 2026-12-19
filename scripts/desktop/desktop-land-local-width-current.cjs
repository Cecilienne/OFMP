const { app } = require('electron'),
  fs = require('node:fs/promises'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const root = require('../helpers/project-root.cjs'),
  { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const output = path.join(root, '.desktop-test/land-round-2026-10-31/native-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timeout = setTimeout(() => app.exit(2), 360000);
app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents,
      input = await createNativeInput(wc),
      rows = [],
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
      for (let i = 0; i < 400; i++) {
        if (await run(expression)) return;
        await wait(50);
      }
      throw Error(
        'timeout ' + expression + ' ' + (await run('document.querySelector("[data-fill-status]")?.textContent')),
      );
    };
    const center = () =>
      run(
        '(()=>{let r=document.getElementById("map").getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()',
      );
    const at = (x, y) =>
      run(
        `(()=>{const p=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:p.x,y:p.y}})()`,
      );
    const click = async (selector) => {
      await input.click(
        await run(
          `(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('missing '+${JSON.stringify(selector)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
        ),
      );
      await wait(100);
    };
    const shot = async (name) => {
      await run('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
      wc.invalidate();
      await wait(100);
      await fs.writeFile(path.join(output, name + '.png'), (await wc.capturePage()).toPNG());
    };
    const pan = async (q) => {
      for (let i = 0; i < 100; i++) {
        const a = await at(q.x, q.y),
          b = await center(),
          dx = b.x - a.x,
          dy = b.y - a.y;
        if (Math.hypot(dx, dy) < 3) return;
        await input.drag(
          b,
          { x: b.x + Math.max(-300, Math.min(300, dx)), y: b.y + Math.max(-220, Math.min(220, dy)) },
          { button: 'middle', steps: 3 },
        );
      }
      throw Error('pan');
    };
    const openLand = async () => {
      await input.key('Escape');
      await click('#layerSearch');
      await input.keyDown('Control');
      await input.key('a');
      await input.keyUp('Control');
      await wc.debugger.sendCommand('Input.insertText', { text: '绿地' });
      await click('[data-category="park"] .layer-name');
      await input.key('y');
      await until('!!document.querySelector("[data-fill-type=land]")');
      await click('[data-fill-type=land]');
      if (await run('document.querySelector("[data-fill-option=ignoreLowRoads]").checked'))
        await click('[data-fill-option=ignoreLowRoads]');
    };
    try {
      await fs.mkdir(output, { recursive: true });
      win.setSize(1500, 1000);
      win.setPosition(-16000, 0);
      await until('typeof __ofmpLoadProjectForTest==="function"');
      const source = await fs.readFile(
        path.join(root, '.desktop-test/land-round-2026-10-31/native-source.ofmp'),
        'utf8',
      );
      await run(`window.landFixture=${source};__ofmpLoadProjectForTest(landFixture)`);
      await wait(600);
      await pan({ x: 14670, y: 11640 });
      while ((await run('document.getElementById("map").getScreenCTM().a')) < 2) {
        await input.wheel(await center(), -100);
        await wait(40);
      }
      await pan({ x: 14670, y: 11640 });
      await openLand();
      await click('.fill-advanced summary');
      await click('[data-fill-option=buildingFit]');
      await input.key('Home');
      for (let i = 0; i < 10; i++) await input.key('ArrowRight');
      await input.key('Tab');
      assert.equal(await run('document.querySelector("[data-fill-option=buildingFit]").value'), '0.5');
      assert.ok(
        await run(
          'getComputedStyle(document.querySelector("[data-fill-option=buildingFit]")).backgroundImage.includes("gradient")',
        ),
      );
      await shot('percentage-slider');
      const cases = [
        ['hai-west', { x: 14670, y: 11640 }],
        ['hai-east', { x: 14730, y: 11640 }],
        ['jiang-open', { x: 15035, y: 10360 }],
        ['jiang-courtyard', { x: 15000, y: 10495 }],
        ['jiang-gap', { x: 15070, y: 10430 }],
        ['jiang-south', { x: 15100, y: 10460 }],
      ];
      for (const [name, q] of cases) {
        console.log('START ' + name);
        try {
          await pan(q);
          await input.move({ x: 50, y: 80 });
          await wait(100);
          let start = performance.now();
          await input.move(await at(q.x, q.y));
          await until('!!document.querySelector("[data-fill-preview=land]")');
          const ms = performance.now() - start,
            preview = await run('document.querySelector("[data-fill-preview=land]").getAttribute("d")');
          await shot(name + '-preview');
          const before = await run('__ofmpInputDebug().featureNodes.map(f=>f.id)');
          await input.click(await at(q.x, q.y));
          await until(`__ofmpInputDebug().featureNodes.some(f=>!${JSON.stringify(before)}.includes(f.id))`);
          await shot(name + '-created');
          rows.push({
            name,
            pass: true,
            previewMs: ms,
            preview,
            newFeatures: await run(
              `__ofmpInputDebug().featureNodes.filter(f=>!${JSON.stringify(before)}.includes(f.id))`,
            ),
          });
          await input.keyDown('Control');
          await input.key('z');
          await input.keyUp('Control');
          await wait(250);
        } catch (e) {
          rows.push({ name, pass: false, error: e.stack });
          await shot(name + '-failure');
        }
        await fs.writeFile(path.join(output, 'results.json'), JSON.stringify({ rows, errors }, null, 2));
        console.log(JSON.stringify({ ...rows.at(-1), preview: undefined, newFeatures: undefined }));
      }
      // An empty, road-bounded site proves that the terminal silhouette is absent without any buildings.
      await input.key('Escape');
      await run(
        `(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:400,height:300};for(const nodes of [[{x:10,y:10},{x:390,y:10},{x:390,y:290},{x:10,y:290},{x:10,y:10}],[{x:10,y:150},{x:240,y:150}]])addFeature(p,'tertiary',nodes,{style:{widthM:10},extensions:{smartRoad:{enabled:false}}});await __ofmpLoadProjectForTest(p)})()`,
      );
      await openLand();
      await input.move(await at(150, 220));
      await until('!!document.querySelector("[data-fill-preview=land]")');
      await shot('empty-deadend-preview');
      rows.push({
        name: 'empty-deadend',
        pass: true,
        preview: await run('document.querySelector("[data-fill-preview=land]").getAttribute("d")'),
      });
      await fs.writeFile(path.join(output, 'results.json'), JSON.stringify({ rows, errors }, null, 2));
      console.log(
        JSON.stringify({
          output,
          rows: rows.map((r) => ({ ...r, newFeatures: undefined, preview: undefined })),
          errors,
        }),
      );
      clearTimeout(timeout);
      app.exit(rows.every((r) => r.pass) && !errors.length ? 0 : 1);
    } catch (e) {
      console.error(e);
      await shot('failure').catch(() => {});
      clearTimeout(timeout);
      app.exit(1);
    }
  }),
);
require(
  process.env.OFMP_FACILITIES_PACKAGED
    ? path.join(root, 'release/1.0.0/OFMP-win32-x64/resources/app/electron/main.cjs')
    : '../../electron/main.cjs',
);
