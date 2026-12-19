const { app } = require('electron'),
  fs = require('node:fs/promises'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const root = require('../helpers/project-root.cjs'),
  { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const output = path.join(root, '.desktop-test', 'smart-fill-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timeout = setTimeout(() => app.exit(2), 600000);
app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents,
      run = (s) => wc.executeJavaScript(s),
      wait = (ms) => new Promise((r) => setTimeout(r, ms)),
      results = [];
    wc.on('console-message', (e) => {
      if (e.level === 'error' || e.level >= 3) console.error('Renderer:', e.message);
    });
    const input = await createNativeInput(wc);
    async function until(s) {
      for (let i = 0; i < 900; i++) {
        if (await run(s)) return;
        await wait(100);
      }
      throw Error('Timeout ' + s + ' ' + (await run('document.querySelector("[data-fill-status]")?.textContent')));
    }
    async function click(s) {
      const q = await run(
        `(()=>{const e=document.querySelector(${JSON.stringify(s)});if(!e)throw Error('Missing '+${JSON.stringify(s)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
      );
      await input.click(q);
      await wait(100);
    }
    const at = (x, y) =>
      run(
        `(()=>{const q=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:q.x,y:q.y}})()`,
      );
    async function shot(name, selector = '#viewport') {
      const rect = await run(
        `(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:Math.max(0,Math.floor(r.x)),y:Math.max(0,Math.floor(r.y)),width:Math.floor(r.width),height:Math.floor(r.height)}})()`,
      );
      await fs.writeFile(path.join(output, name + '.png'), (await wc.capturePage(rect)).toPNG());
    }
    async function check(name, fn) {
      console.log('START ' + name);
      try {
        await fn();
        results.push({ name, pass: true });
      } catch (e) {
        results.push({ name, pass: false, error: e.stack });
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
      await run(`(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:600,height:450};p.extensions.display.lodEnabled=false;
  for(const [a,b]of [[[100,100],[360,100]],[[360,100],[360,320]],[[360,320],[100,320]],[[100,320],[100,100]]])addFeature(p,'tertiary',[{x:a[0],y:a[1]},{x:b[0],y:b[1]}],{extensions:{smartRoad:{enabled:false}},style:{widthM:8}});
  window.fillFixture=p;await window.__ofmpLoadProjectForTest(p);})()`);
      await wait(500);
      await check('Y opens fill tab, hover previews land, native click commits one polygon and Y closes', async () => {
        await input.key('y');
        await until('!!document.querySelector("[data-fill-layer]")');
        assert.equal(await run('window.__ofmpInputDebug().tool'), 'fill');
        await input.move(await at(220, 200));
        await until('!!document.querySelector("[data-fill-preview=land]")');
        await shot('land-hover');
        await shot('land-panel', '.inspector');
        const before = await run('window.__ofmpInputDebug().featureNodes.length');
        await input.click(await at(220, 200));
        await until('window.__ofmpInputDebug().featureNodes.length>' + before);
        assert.equal(await run('window.__ofmpInputDebug().featureNodes.length'), before + 1);
        await shot('land-created');
        await input.key('y');
        assert.equal(await run('window.__ofmpInputDebug().tool'), 'select');
      });
      await check('building mode follows chosen layer and generates real template footprints', async () => {
        await click('#layerSearch');
        await wc.debugger.sendCommand('Input.insertText', { text: '建筑' });
        await wait(150);
        await click('[data-category="building"] .layer-name');
        await input.key('y');
        await until('!!document.querySelector("[data-fill-style]")');
        await input.move(await at(220, 200));
        await until('!!document.querySelector("[data-fill-preview=building]")');
        await shot('building-panel', '.inspector');
        const before = await run('window.__ofmpInputDebug().featureNodes.length');
        await input.click(await at(220, 200));
        await until('document.querySelector("[data-fill-status]")?.textContent.includes("已生成")');
        assert.ok(await run('window.__ofmpInputDebug().featureNodes.length>' + before));
        await shot('buildings-created');
      });
      await check(
        'advanced controls fit the inspector and draw mode uses normal polygon Enter confirmation',
        async () => {
          await click('.fill-advanced summary');
          await shot('building-advanced', '.inspector');
          const overflow = await run(
            'Array.from(document.querySelectorAll(".fill-tool input,.fill-tool select")).some(e=>{const a=e.getBoundingClientRect(),b=document.querySelector(".inspector").getBoundingClientRect();return a.right>b.right+1||a.left<b.left-1})',
          );
          assert.equal(overflow, false);
          await click('[data-fill-mode]');
          await input.key('Home');
          await input.key('ArrowDown');
          await input.key('ArrowDown');
          await input.key('Enter');
          await click('[data-fill-draw]');
          assert.equal(await run('window.__ofmpInputDebug().tool'), 'polygon');
          for (const q of [
            [400, 100],
            [540, 100],
            [540, 240],
            [400, 240],
          ])
            await input.click(await at(...q));
          await shot('draw-area-preview');
          await input.key('Enter');
          await until('document.querySelector("[data-fill-status]")?.textContent.includes("已生成")');
          assert.equal(await run('window.__ofmpInputDebug().tool'), 'polygon');
          await shot('draw-area-buildings');
        },
      );
      for (const confirm of ['Escape', 'double-click'])
        await check(
          'drawn building target confirms with ' + confirm + ' and one undo removes the whole result',
          async () => {
            if (await run('window.__ofmpInputDebug().tool==="fill"')) await input.key('y');
            await run(
              `(async()=>{const{createProject}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:600,height:450};p.extensions.display.lodEnabled=false;await window.__ofmpLoadProjectForTest(p);})()`,
            );
            await wait(250);
            await input.key('y');
            await until('!!document.querySelector("[data-fill-mode]")');
            await click('[data-fill-mode]');
            await input.key('Home');
            await input.key('ArrowDown');
            await input.key('ArrowDown');
            await input.key('Enter');
            await click('[data-fill-draw]');
            for (const q of [
              [150, 100],
              [400, 100],
              [400, 300],
            ])
              await input.click(await at(...q));
            if (confirm === 'double-click') await input.click(await at(150, 300), { count: 2 });
            else {
              await input.click(await at(150, 300));
              await input.key('Escape');
            }
            await until('document.querySelector("[data-fill-status]")?.textContent.includes("已生成")');
            assert.ok(await run('window.__ofmpInputDebug().featureCount>0'));
            await shot('confirmed-' + confirm);
            await input.keyDown('Control');
            await input.key('z');
            await input.keyUp('Control');
            await wait(300);
            assert.equal(await run('window.__ofmpInputDebug().featureCount'), 0);
          },
        );
      await check('oversized open block previews a small city-edge patch before generation', async () => {
        if (await run('window.__ofmpInputDebug().tool==="fill"')) await input.key('y');
        await run(
          `(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:600,height:450};p.extensions.display.lodEnabled=false;addFeature(p,'tertiary',[{x:60,y:200},{x:550,y:200}],{style:{widthM:8},extensions:{smartRoad:{enabled:false}}});await window.__ofmpLoadProjectForTest(p);})()`,
        );
        await wait(250);
        await input.key('y');
        await input.move(await at(300, 240));
        await until('!!document.querySelector("[data-fill-preview=building]")');
        assert.ok(await run('document.querySelector("[data-fill-preview=building]").getBBox().width<250'));
        await shot('city-edge-hover');
        await input.click(await at(300, 240));
        await until('document.querySelector("[data-fill-status]")?.textContent.includes("已生成")');
        await shot('city-edge-buildings');
      });
    } catch (error) {
      console.error(error);
      results.push({ name: 'harness', pass: false, error: error.stack });
    }
    console.log(
      JSON.stringify({
        output,
        passed: results.filter((x) => x.pass).length,
        failed: results.filter((x) => !x.pass).length,
      }),
    );
    clearTimeout(timeout);
    app.exit(results.every((x) => x.pass) ? 0 : 1);
  }),
);
require('../../electron/main.cjs');
