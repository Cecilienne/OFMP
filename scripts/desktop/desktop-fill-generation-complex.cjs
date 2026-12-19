const { app, dialog } = require('electron'),
  fs = require('node:fs/promises'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const root = require('../helpers/project-root.cjs'),
  { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const output = path.join(root, '.desktop-test', 'fill-generation-complex-' + Date.now()),
  fixture = path.join(root, '.desktop-test', 'fill-generation-audit');
app.setPath('userData', path.join(output, 'profile'));
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path.join(fixture, 'source.ofmp')] });
const timeout = setTimeout(() => app.exit(2), 900000);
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
    const at = (q) =>
      run(
        `(()=>{const q=new DOMPoint(${q.x},${q.y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:q.x,y:q.y}})()`,
      );
    const until = async (s) => {
      for (let i = 0; i < 1200; i++) {
        if (await run(s)) return;
        if (i === 200)
          console.log(
            'WAIT',
            s,
            await run(
              '({status:document.querySelector("[data-fill-status]")?.textContent,tool:window.__ofmpInputDebug().tool})',
            ),
          );
        await wait(100);
      }
      throw Error('Timeout ' + s + ' ' + (await run('document.querySelector("[data-fill-status]")?.textContent')));
    };
    const click = async (s) => {
      const q = await run(
        `(()=>{const e=document.querySelector(${JSON.stringify(s)});if(!e)throw Error('Missing '+${JSON.stringify(s)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
      );
      await input.click(q);
    };
    const shot = async (name, selector = '#viewport') => {
      const r = await run(
        `(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:Math.ceil(r.x),y:Math.ceil(r.y),width:Math.floor(r.width),height:Math.floor(r.height)}})()`,
      );
      await fs.writeFile(path.join(output, name + '.png'), (await wc.capturePage(r)).toPNG());
    };
    const choose = async (id, text) => {
      await click('#layerSearch');
      await input.keyDown('Control');
      await input.key('a');
      await input.keyUp('Control');
      await wc.debugger.sendCommand('Input.insertText', { text });
      await wait(150);
      await click('[data-category="' + id + '"] .layer-name');
    };
    const focus = async (q, scale) => {
      console.log('FOCUS_START', q, scale);
      const rect = await run(
        '(()=>{const r=document.getElementById("map").getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()',
      );
      // Keep the press inside the viewport even when the next target is outside
      // the current view; an off-screen press cannot start a real map pan.
      for (let step = 0; step < 100; step++) {
        const point = await at(q),
          dx = rect.x - point.x,
          dy = rect.y - point.y;
        if (Math.hypot(dx, dy) < 12) break;
        const ratio = Math.min(1, 220 / Math.max(Math.abs(dx), Math.abs(dy)));
        await input.drag(
          rect,
          { x: rect.x + dx * ratio, y: rect.y + dy * ratio },
          { button: 'middle', steps: 6, stepDelay: 10 },
        );
      }
      for (let i = 0; i < 20; i++) {
        const current = await run('document.getElementById("map").getScreenCTM().a');
        if (current <= scale * 1.2) break;
        await input.wheel(await at(q), 100);
        await wait(120);
      }
      for (let i = 0; i < 45; i++) {
        const current = await run('document.getElementById("map").getScreenCTM().a');
        if (i % 5 === 0) console.log('FOCUS_ZOOM', i, current);
        if (current >= scale) break;
        await input.wheel(await at(q), -100);
        await wait(150);
      }
      console.log('FOCUS_DONE');
      await wait(500);
    };
    const check = async (name, fn) => {
      console.log('START', name);
      try {
        results.push({ name, pass: true, detail: await fn() });
      } catch (error) {
        results.push({
          name,
          pass: false,
          error: error.stack,
          status: await run('document.querySelector("[data-fill-status]")?.textContent'),
        });
        await shot('failed-' + results.length).catch(() => {});
      }
      console.log(JSON.stringify(results.at(-1)));
      await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2));
    };
    try {
      await fs.mkdir(output, { recursive: true });
      win.setSize(1600, 1050);
      wc.focus();
      wc.setBackgroundThrottling(false);
      await wait(600);
      await run(
        '(async()=>{const r=await window.desktop.openProject();await window.__ofmpLoadProjectForTest(JSON.parse(r.data));})()',
      );
      const summary = await run('window.__ofmpPerformanceSummary()');
      assert.ok(summary.features > 3000);
      assert.ok(summary.nodes > 160000);
      await check('saved Jinque street: the enclosed small block is not merged across its roads', async () => {
        const q = { x: 13960, y: 11824 };
        await focus(q, 8);
        await choose('residential', '住宅用地');
        await input.key('y');
        for (const [key, value] of [
          ['ignoreLowRoads', false],
          ['excludeBuildings', false],
        ])
          if ((await run('document.querySelector("[data-fill-option=' + key + ']").checked')) !== value)
            await click('[data-fill-option=' + key + ']');
        await input.move(await at(q));
        await until('!!document.querySelector("[data-fill-preview=land]")');
        const outside = await run(
          'document.querySelector("[data-fill-preview]").isPointInFill(new DOMPoint(13960,11807))',
        );
        assert.equal(outside, false, 'preview swallowed neighbouring block');
        const a = await at({ x: 13920, y: 11798 }),
          b = await at({ x: 14010, y: 11845 });
        await fs.writeFile(
          path.join(output, 'jinque-small-block.png'),
          (
            await wc.capturePage({
              x: Math.round(a.x),
              y: Math.round(a.y),
              width: Math.round(b.x - a.x),
              height: Math.round(b.y - a.y),
            })
          ).toPNG(),
        );
        const count = await run('window.__ofmpInputDebug().featureCount');
        await input.click(await at(q));
        await until('window.__ofmpInputDebug().featureCount>' + count);
        assert.equal(await run('window.__ofmpInputDebug().featureCount'), count + 1);
        await shot('real-land-options', '.inspector');
      });
      await check(
        'complex saved map: real template generation and Tab replacement preserve existing objects',
        async () => {
          await input.key('c');
          await focus({ x: 14380, y: 10885 }, 5);
          await input.move(await at({ x: 14380, y: 10885 }));
          await until('!!document.querySelector("[data-fill-preview=building]")');
          await shot('building-target');
          const before = await run('window.__ofmpInputDebug().featureNodes.map(f=>f.id)');
          await input.click(await at({ x: 14380, y: 10885 }));
          await until('document.querySelector("[data-fill-status]")?.textContent.includes("已生成")');
          const batch = await run('window.__ofmpInputDebug().featureNodes.map(f=>f.id)');
          await shot('building-first');
          await input.key('Tab');
          await until('document.querySelector("[data-fill-status]")?.textContent.includes("已重新生成")');
          const after = await run('window.__ofmpInputDebug().featureNodes.map(f=>f.id)');
          assert.ok(before.every((id) => after.includes(id)));
          assert.ok(batch.filter((id) => !before.includes(id)).every((id) => !after.includes(id)));
          await shot('building-regenerated');
          return { original: before.length, first: batch.length - before.length, second: after.length - before.length };
        },
      );
    } catch (error) {
      results.push({ name: 'harness', pass: false, error: error.stack });
    }
    console.log(JSON.stringify({ output, results }));
    clearTimeout(timeout);
    app.exit(results.every((r) => r.pass) ? 0 : 1);
  }),
);
require('../../electron/main.cjs');
