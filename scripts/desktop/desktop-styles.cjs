const projectRoot = require("../helpers/project-root.cjs");
const { app, dialog, screen } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const output = path.join(projectRoot, "scripts", '../.desktop-test/styles-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
let savePath;
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path.join(output, 'fixture.ofmp')] });
dialog.showSaveDialog = async () => ({ canceled: false, filePath: savePath });
const timer = setTimeout(() => app.exit(1), 90000);
app.on('browser-window-created', (_, win) => {
  const errors = [];
  win.webContents.on('console-message', (_, level, text) => {
    if (level >= 3) errors.push(text);
  });
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents,
      js = (code) => wc.executeJavaScript(code);
    wc.setBackgroundThrottling(false);
    const wait = (ms = 150) => new Promise((r) => setTimeout(r, ms));
    const key = async (keyCode) => {
      wc.sendInputEvent({ type: 'keyDown', keyCode });
      wc.sendInputEvent({ type: 'keyUp', keyCode });
      await wait();
    };
    const mouse = async (type, x, y) => {
      wc.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 });
      await wait();
    };
    const click = async (x, y) => {
      await mouse('mouseMove', x, y);
      await mouse('mouseDown', x, y);
      await mouse('mouseUp', x, y);
    };
    const world = (x, y) =>
      js(
        `(()=>{const q=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return {x:q.x,y:q.y};})()`,
      );
    let serial = 0;
    const save = async () => {
      savePath = path.join(output, 'save-' + ++serial + '.ofmp');
      // This fixture is opened from a temporary path on every run.  Use the
      // explicit save-as flow so the stubbed destination is exercised instead
      // of relying on the platform's remembered project path.
      await js("document.getElementById('saveAs').click()");
      for (let i = 0; i < 50; i++) {
        try {
          return JSON.parse(await fs.readFile(savePath, 'utf8'));
        } catch {
          await wait();
        }
      }
      throw Error('save failed');
    };
    const menu = async (text) =>
      js(
        `[...document.querySelectorAll('.menu-bar button')].find(b=>b.textContent==='文件').click();[...document.querySelectorAll('.popup-menu button')].find(b=>b.textContent.includes('${text}')).click()`,
      );
    try {
      await fs.mkdir(output, { recursive: true });
      await wait(300);
      const fixture = await js(
        `(async()=>{const m=await import('./src/editor/model/model.js');const p=m.createProject();p.extent={width:1000,height:1000};p.extensions.display={lodEnabled:false,shortcuts:{confirmLayer:"space"}};m.addFeature(p,'street',[{x:200,y:300},{x:500,y:300}]);m.addFeature(p,'primary',[{x:200,y:400},{x:500,y:400}]);m.addFeature(p,'label_suburb',[{x:350,y:350}],{name:'测试城区'});return JSON.stringify(p);})()`,
      );
      await fs.writeFile(path.join(output, 'fixture.ofmp'), fixture);
      await js("document.getElementById('open').click()");
      for (let i = 0; i < 30 && !(await js("document.getElementById('count').textContent.includes('3 个')")); i++)
        await wait(100);
      const shortcut = async (key, ctrl = false, alt = false) => {
        await js(
          `document.body.dispatchEvent(new KeyboardEvent('keydown',{key:${JSON.stringify(key)},ctrlKey:${ctrl},altKey:${alt},bubbles:true}));document.body.dispatchEvent(new KeyboardEvent('keyup',{key:${JSON.stringify(key)},ctrlKey:${ctrl},altKey:${alt},bubbles:true}));`,
        );
        await wait();
      };
      win.focus();
      await wait(600);
      const a = await world(100, 200),
        b = await world(600, 500);
      for (const [type, q] of [
        ['mouseMove', a],
        ['mouseDown', a],
        ['mouseMove', b],
        ['mouseUp', b],
      ])
        wc.sendInputEvent({ type, x: Math.round(q.x), y: Math.round(q.y), button: 'left', clickCount: 1 });
      await wait(300);
      await shortcut('Alt');
      assert.ok(await js("document.body.classList.contains('restyling-layer')"));
      assert.notEqual(await js("getComputedStyle(document.getElementById('map')).cursor"), 'crosshair');
      await shortcut('t');
      await shortcut('1');
      await shortcut('Alt');
      let p = await save();
      assert.deepEqual(
        p.features.map((f) => f.category),
        ['rail', 'rail', 'label_suburb'],
      );
      await shortcut('Alt');
      await shortcut('r');
      await shortcut('3');
      await shortcut('Escape');
      p = await save();
      assert.deepEqual(
        p.features.map((f) => f.category),
        ['rail', 'rail', 'label_suburb'],
      );
      await shortcut('c', true);
      await shortcut('r');
      await shortcut('3');
      await shortcut('v', true, true);
      p = await save();
      assert.deepEqual(
        p.features.slice(3).map((f) => f.category),
        ['primary', 'primary', 'label_suburb'],
      );
      await js("document.querySelector('[data-group=路网][data-action=opacity]').click()");
      assert.ok(await js("!!document.querySelector('.layer-opacity-popup')"));
      await js(
        "(()=>{const n=document.querySelector('.layer-opacity-popup input[type=number]');n.value=37;n.dispatchEvent(new Event('input',{bubbles:true}));})()",
      );
      assert.equal(
        await js("document.querySelector('[data-group=路网][data-action=opacity] rect').getAttribute('fill-opacity')"),
        '0.37',
      );
      assert.equal(await js("document.querySelector('[data-road-level]').getAttribute('opacity')"), '0.37');
      p = await save();
      assert.equal(p.extensions.layers.opacity['group:路网'], 0.37);
      assert.equal(await js("document.querySelectorAll('[data-action=solo]').length"), 0);
      await js("document.body.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));");
      await js("[...document.querySelectorAll('.menu-bar button')].find(e=>e.textContent==='文件').click()");
      await js(
        "[...document.querySelectorAll('.popup-menu button')].find(e=>e.textContent.includes('快捷键')).click()",
      );
      await js(
        "(()=>{const n=document.getElementById('lineDragAction');n.value='insert';n.dispatchEvent(new Event('change',{bubbles:true}));document.querySelector('#shortcutSettings .dialog-close').click();})()",
      );
      p = await save();
      assert.equal(p.extensions.display.lineDragAction, 'insert');
      const damaged = JSON.parse(fixture);
      damaged.features.push({ ...damaged.features[0], id: 'damaged', nodes: ['absent', 'absent2'] });
      await fs.writeFile(path.join(output, 'fixture.ofmp'), JSON.stringify(damaged));
      await js("document.getElementById('open').click()");
      await wait(500);
      assert.ok(await js("document.getElementById('toast').textContent.includes('部分存档已损坏')"));
      p = await save();
      assert.equal(p.features.length, 3);
      await shortcut('r');
      assert.ok(await js("document.getElementById('hint').textContent.includes('确认(Space')"));
      await shortcut(' ');
      assert.equal(await js("!!document.querySelector('.layer-picker')"), false);
      await shortcut('Escape');

      assert.equal(errors.length, 0, errors.join('\n'));
      console.log(
        'PASS: Alt mixed-geometry conversion/cancel, paste compatibility, layer opacity, X applies settings, damaged objects skipped',
      );
      console.log(output);
      clearTimeout(timer);
      app.exit(0);
    } catch (error) {
      await fs.writeFile(path.join(output, 'failure.png'), (await wc.capturePage()).toPNG());
      console.error(error.stack, errors, output);
      clearTimeout(timer);
      app.exit(1);
    }
  });
});
require("../../electron/main.cjs");
