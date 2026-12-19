const { app } = require('electron');
const fs = require('node:fs/promises'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const root = require('../helpers/project-root.cjs'),
  { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const output = path.join(root, '.desktop-test', 'fill-regressions-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timer = setTimeout(() => app.exit(2), 600000);
app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents,
      input = await createNativeInput(wc),
      run = (s) => wc.executeJavaScript(s),
      wait = (ms) => new Promise((r) => setTimeout(r, ms)),
      results = [];
    const at = (x, y) =>
      run(
        `(()=>{const q=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:q.x,y:q.y}})()`,
      );
    const click = async (selector) => {
      const q = await run(
        `(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Missing '+${JSON.stringify(selector)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
      );
      await input.click(q);
    };
    const shot = async (name) => {
      const r = await run(
        `(()=>{const r=document.getElementById('viewport').getBoundingClientRect();return{x:Math.ceil(r.x),y:Math.ceil(r.y),width:Math.floor(r.width),height:Math.floor(r.height)}})()`,
      );
      await fs.writeFile(path.join(output, name + '.png'), (await wc.capturePage(r)).toPNG());
    };
    const check = async (name, fn) => {
      console.log('START', name);
      try {
        const detail = await fn();
        results.push({ name, pass: true, detail });
      } catch (error) {
        results.push({ name, pass: false, error: error.stack });
        await shot('failed-' + results.length).catch(() => {});
      }
      console.log(JSON.stringify(results.at(-1)));
      await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2));
    };
    const load = async (body) => {
      await run(
        `(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:600,height:400};p.extensions.display.lodEnabled=false;${body};window.regFixture=p;await window.__ofmpLoadProjectForTest(p);})()`,
      );
      await wait(350);
    };
    const choose = async (id, name) => {
      await click('#layerSearch');
      await input.keyDown('Control');
      await input.key('a');
      await input.keyUp('Control');
      await wc.debugger.sendCommand('Input.insertText', { text: name });
      await wait(120);
      await click('[data-category="' + id + '"] .layer-name');
    };
    try {
      await fs.mkdir(output, { recursive: true });
      win.setSize(1600, 1050);
      wc.focus();
      wc.setBackgroundThrottling(false);
      await wait(600);
      await check('ground casings fuse across different heights without changing crossing fill', async () => {
        await load(
          `addFeature(p,'primary',[{x:100,y:200},{x:500,y:200}],{id:'low',level:0,style:{widthM:40},extensions:{smartRoad:{enabled:false}}});addFeature(p,'building',[{x:50,y:50},{x:80,y:50},{x:80,y:80},{x:50,y:80}],{level:1});addFeature(p,'secondary',[{x:300,y:60},{x:300,y:340}],{id:'high',level:2,style:{widthM:24},extensions:{smartRoad:{enabled:false}}});`,
        );
        const info = await run(
          `(()=>{const p=document.querySelector('#scene [data-id="high"] path[stroke]');return{width:+p.getAttribute('stroke-width'),color:p.getAttribute('stroke'),mask:!!document.querySelector('#ground-casing-fusion')}})()`,
        );
        await run('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
        const point = await at(300 - info.width / 2, 200),
          size = await run('({width:innerWidth,height:innerHeight})'),
          // Native one-DIP captures can straddle device pixels at 150% Windows
          // scaling. Sample the full frame after resizing to input coordinates.
          sample = (await wc.capturePage()).resize(size),
          b = sample.toBitmap(),
          index = (Math.round(point.y) * size.width + Math.round(point.x)) * 4,
          rgb = [b[index + 2], b[index + 1], b[index]];
        assert.ok(Math.max(...rgb) - Math.min(...rgb) > 30, 'crossing still contains a neutral casing: ' + rgb);
        assert.equal(info.mask, true);
        await shot('ground-crossing');
        return { ...info, rgb };
      });
      await check('ground fusion mask follows the node while the pointer is held', async () => {
        await input.click(await at(300, 120));
        await wait(160);
        assert.ok(await run('window.__ofmpInputDebug().selected.includes("high")'));
        const before = await run('document.querySelector("[data-ground-mask=high]").getAttribute("d")'),
          from = await at(300, 60),
          to = await at(360, 80);
        await input.move(from);
        await input.down(from);
        await input.move(to, 1);
        await wait(240);
        const held = await run('document.querySelector("[data-ground-mask=high]").getAttribute("d")');
        assert.notEqual(held, before);
        await shot('ground-node-held');
        await input.up(to);
        await wait(160);
      });
      await check('island water subtraction changes before pointer release', async () => {
        await load(
          `addFeature(p,'sea',[{x:40,y:40},{x:560,y:40},{x:560,y:360},{x:40,y:360}],{id:'sea'});addFeature(p,'island',[{x:200,y:120},{x:350,y:120},{x:350,y:260},{x:200,y:260}],{id:'island'});`,
        );
        await input.click(await at(200, 190));
        await wait(200);
        assert.ok(await run('window.__ofmpInputDebug().selected.includes("island")'));
        const original = await run('document.querySelector("#scene path[data-id=sea]").getAttribute("d")'),
          from = await at(200, 120),
          to = await at(150, 100);
        await input.move(from);
        await input.down(from);
        await input.move(to, 1);
        await wait(300);
        const held = await run(
          'Array.from(document.querySelectorAll("#scene path[data-id=sea]")).filter(e=>!e.closest("[visibility=hidden]")).map(e=>e.getAttribute("d")).join("|")',
        );
        assert.notEqual(held, original);
        assert.ok(held.includes('150') || held.includes('149'), 'water retained the old island vertex');
        await shot('island-held');
        await input.up(to);
        await wait(250);
        await shot('island-released');
      });
      for (const [id, name] of [
        ['rail', '干线铁路'],
        ['river', '河流'],
        ['park', '绿地'],
        ['water', '湖泊'],
        ['building', '建筑'],
      ])
        await check('native production preview ' + id, async () => {
          await load('');
          await choose(id, name);
          await input.key('Tab');
          await input.click(await at(150, 120));
          await input.click(await at(350, 120));
          await input.move(await at(350, 280));
          await wait(200);
          assert.ok(
            await run('!!document.querySelector("[data-smart-preview] [data-id]")'),
            'only a generic outline was previewed',
          );
          await shot('preview-' + id);
          if (!['rail', 'river'].includes(id)) await input.click(await at(350, 280));
          await input.key('Enter');
          assert.equal(
            await run('window.__ofmpInputDebug().featureNodes.some(f=>f.category===' + JSON.stringify(id) + ')'),
            true,
          );
        });
      await check('canvas outside frame participates in actual drawing snaps', async () => {
        await load('');
        await choose('rail', '干线铁路');
        await input.key('Tab');
        await input.click(await at(2, 150));
        await input.click(await at(100, 150));
        await input.key('Enter');
        await wait(150);
        const q = await run('window.__ofmpInputDebug().featureNodes.find(f=>f.category==="rail").points[0]');
        assert.equal(q.x, 0);
        return q;
      });
      await check('repeated smart endpoints and subsequent centre node drag never move unrelated paths', async () => {
        await load(`addFeature(p,'street',[{x:490,y:40},{x:490,y:360}],{id:'target',style:{widthM:6}});`);
        await choose('primary', '主干道');
        for (const pair of [
          [
            [100, 200],
            [490, 200],
          ],
          [
            [490, 200],
            [490, 300],
          ],
          [
            [490, 200],
            [350, 300],
          ],
        ]) {
          await input.key('Tab');
          for (const q of pair) await input.click(await at(...q));
          await input.key('Enter');
          await wait(200);
        }
        const before = await run('window.__ofmpInputDebug().featureNodes.filter(f=>f.id==="target"||f.smart)');
        assert.equal(before.filter((f) => f.smart).length, 3);
        await click('#snap');
        const from = await at(490, 200),
          to = await at(450, 160);
        await input.drag(from, to);
        await wait(200);
        const after = await run('window.__ofmpInputDebug().featureNodes.filter(f=>f.id==="target"||f.smart)');
        const targetBefore = before.find((f) => f.id === 'target').points,
          targetAfter = after.find((f) => f.id === 'target').points;
        // Generated junction stations may be re-partitioned on the target line;
        // its existing physical geometry and manual endpoints must stay fixed.
        assert.deepEqual(targetAfter[0], targetBefore[0]);
        assert.deepEqual(targetAfter.at(-1), targetBefore.at(-1));
        assert.ok(
          targetAfter.every((q) => q.x === 490 && q.y >= 40 && q.y <= 360),
          'unrelated target geometry moved',
        );
        const altered = after.filter(
          (f) => f.smart && JSON.stringify(f) !== JSON.stringify(before.find((b) => b.id === f.id)),
        );
        assert.equal(altered.length, 1, 'a design-node drag changed other roads');
        await shot('smart-repeated-endpoints');
        return { changed: altered.map((f) => f.id) };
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
