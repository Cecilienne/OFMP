const projectRoot = require("../helpers/project-root.cjs");
const { app, dialog, screen } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const output = path.join(projectRoot, "scripts", '../.desktop-test/interactions-' + Date.now());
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
      await js("document.getElementById('save').click()");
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

      const fixture = await js(`(async()=>{
        const m=await import('./src/editor/model/model.js');
        const p=m.createProject();p.extent={width:1000,height:1000};
        p.extensions.display={lodEnabled:false,lineDragAction:'move'};
        m.addFeature(p,'water',[{x:100,y:100},{x:900,y:100},{x:900,y:900},{x:100,y:900}]);
        m.addFeature(p,'street',[{x:300,y:400},{x:600,y:400}],{name:'Selected road'});
        m.addFeature(p,'primary',[{x:400,y:400},{x:600,y:400}],{name:'Upper road'});
        return JSON.stringify(p);
      })()`);
      await fs.writeFile(path.join(output, 'fixture.ofmp'), fixture);
      await js("document.getElementById('open').click()");
      for (let i = 0; i < 30 && !(await js("document.getElementById('count').textContent.includes('3 个')")); i++)
        await wait(100);
      async function dragWorld(x, y, u, v) {
        const a = await world(x, y),
          b = await world(u, v);
        for (const [type, q] of [
          ['mouseMove', a],
          ['mouseDown', a],
          ['mouseMove', b],
          ['mouseUp', b],
        ])
          wc.sendInputEvent({ type, x: Math.round(q.x), y: Math.round(q.y), button: 'left', clickCount: 1 });
        await wait();
      }
      const shortcut = async (key, ctrl = false, alt = false) => {
        await js(
          `document.body.dispatchEvent(new KeyboardEvent('keydown',{key:${JSON.stringify(key)},ctrlKey:${ctrl},altKey:${alt},bubbles:true}));document.body.dispatchEvent(new KeyboardEvent('keyup',{key:${JSON.stringify(key)},ctrlKey:${ctrl},altKey:${alt},bubbles:true}));`,
        );
        await wait();
      };
      await dragWorld(250, 250, 650, 550);
      let p = await save();
      assert.deepEqual(
        p.features.map((f) => f.nodes.length),
        [4, 2, 2],
        'interior drag must not insert nodes',
      );
      assert.ok(await js("document.querySelectorAll('[data-node]').length>=4"), 'interior drag box-selects roads');
      await shortcut('Escape');
      const chosen = await world(350, 400);
      await click(chosen.x, chosen.y);
      assert.equal(await js("document.getElementById('featureName').value"), 'Selected road');
      await dragWorld(500, 400, 500, 460);
      p = await save();
      assert.equal(p.features[1].nodes.length, 2);
      assert.ok(
        p.features[1].nodes.every((id) => Math.abs(p.nodes[id].y - 460) < 3),
        'selected lower road moves',
      );
      assert.ok(
        p.features[2].nodes.every((id) => p.nodes[id].y === 400),
        'upper road stays unchanged',
      );
      await shortcut('c', true);
      await shortcut('r');
      await shortcut('3');
      assert.ok(await js("!!document.querySelector('.layer-picker')"));
      await shortcut('v', true, true);
      p = await save();
      assert.equal(p.features.length, 4);
      assert.equal(p.features[3].category, 'primary');
      assert.deepEqual(
        p.features[3].nodes.map((id) => p.nodes[id]),
        p.features[1].nodes.map((id) => p.nodes[id]),
      );
      assert.equal(await js("!!document.querySelector('.layer-picker')"), false);
      assert.notEqual(await js("getComputedStyle(document.getElementById('map')).cursor"), 'crosshair');
      assert.ok(await js("document.querySelector('.active-layer-badge').textContent.includes('道路/主干道')"));
      assert.equal(errors.length, 0, errors.join('\n'));
      console.log(
        'PASS: polygon interior box selection, selected overlap movement, chooser in-place paste, current-layer badge',
      );
      console.log(output);
      clearTimeout(timer);
      app.exit(0);
    } catch (error) {
      console.error(error.stack, errors, output);
      clearTimeout(timer);
      app.exit(1);
    }
  });
});
require("../../electron/main.cjs");
