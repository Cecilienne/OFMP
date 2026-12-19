const projectRoot = require("../helpers/project-root.cjs");
// Human-input regression for the ordinary-path junction tools. Objects are
// drawn and selected through real mouse/keyboard events; script access is
// limited to blank-project setup, assertions and screenshots.
const { app } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

const output = path.join(projectRoot, ".desktop-test", 'road-junction-human-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timeout = setTimeout(() => app.exit(1), 90000);

app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    const wait = (ms = 160) => new Promise((resolve) => setTimeout(resolve, ms));
    const run = (source) => wc.executeJavaScript(source);
    const screen = (x, y) =>
      run(`(()=>{const q=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:Math.round(q.x),y:Math.round(q.y)}})()`);
    const clickScreen = async (point, modifiers = []) => {
      wc.sendInputEvent({ type: 'mouseMove', ...point, modifiers });
      wc.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: 1, modifiers });
      wc.sendInputEvent({ type: 'mouseUp', ...point, button: 'left', clickCount: 1, modifiers });
      await wait();
    };
    const click = async (x, y, modifiers = []) => clickScreen(await screen(x, y), modifiers);
    const move = async (x, y) => {
      wc.sendInputEvent({ type: 'mouseMove', ...(await screen(x, y)) });
      await wait(260);
    };
    const doubleClick = async (x, y) => {
      const point = await screen(x, y);
      await clickScreen(point);
      wc.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: 2 });
      wc.sendInputEvent({ type: 'mouseUp', ...point, button: 'left', clickCount: 2 });
      await wait(220);
    };
    const press = async (key) => {
      wc.sendInputEvent({ type: 'keyDown', keyCode: key });
      wc.sendInputEvent({ type: 'keyUp', keyCode: key });
      await wait(240);
    };
    const chord = async (key, modifiers) => {
      wc.sendInputEvent({ type: 'keyDown', keyCode: key, modifiers });
      wc.sendInputEvent({ type: 'keyUp', keyCode: key, modifiers });
      await wait(360);
    };
    const elementPoint = (selector) =>
      run(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Missing '+${JSON.stringify(selector)});const r=e.getBoundingClientRect();return{x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()`);
    const choose = async (category) => {
      await run(`(()=>{const e=document.querySelector('#layerList [data-category=${JSON.stringify(category)}]');if(!e)return false;e.scrollIntoView({block:'center'});return true})()`);
      await clickScreen(await elementPoint(`#layerList [data-category=${JSON.stringify(category)}] .layer-name`));
    };
    const setField = async (selector, value) => {
      const ok = await run(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)return false;e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('change',{bubbles:true}));return true})()`);
      if (!ok) throw Error('Missing field ' + selector);
      await wait(220);
    };
    const draw = async (points) => {
      await choose('service');
      await press('Tab');
      for (const point of points.slice(0, -1)) await click(...point);
      await doubleClick(...points.at(-1));
      await setField('[data-property="oneway"]', 'yes');
    };
    const selectTwo = async (a, b) => {
      await clickScreen(await elementPoint('[data-tool="select"]'));
      await click(...a);
      await click(...b, ['control']);
      const count = await run(`document.getElementById('selectionBadge').textContent`);
      assert.match(count, /2 个对象/);
    };
    const shot = async (name) => fs.writeFile(path.join(output, name + '.png'), (await wc.capturePage()).toPNG());

    try {
      await fs.mkdir(output, { recursive: true });
      win.setSize(1360, 920);
      await run(`(async()=>{const {createProject}=await import('./src/editor/model/model.js');const p=createProject();p.name='普通路径路口工具';p.extent={width:1000,height:800};p.extensions.display={lodEnabled:false};const t=new DataTransfer();t.items.add(new File([JSON.stringify(p)],'blank.ofmp'));const i=document.getElementById('fileOpen');i.files=t.files;i.dispatchEvent(new Event('change'))})()`);
      await wait(600);

      // A right-turn connector: originals survive and a third ordinary path is created.
      await draw([[120, 180], [760, 180]]);
      await draw([[430, 60], [430, 360]]);
      await clickScreen(await elementPoint('[data-tool="select"]'));
      await click(900, 700);
      await press('L');
      await click(260, 180);
      await click(430, 300);
      await move(430, 180);
      assert.ok(await run(`!!document.querySelector('[data-road-junction-preview="road-connector"] path')`));
      await shot('01-connector-preview');
      await press('Enter');
      assert.equal(await run(`document.querySelectorAll('#scene [data-id]').length`), 3);
      await shot('02-connector-ordinary-path');

      // Circle workflow: centre, radius, explicit confirmation.
      await clickScreen(await elementPoint('[data-road-tool="road-roundabout"]'));
      await click(760, 500);
      await move(830, 500);
      await click(830, 500);
      assert.ok(await run(`!!document.querySelector('[data-road-junction-preview="road-roundabout"] path')`));
      await shot('03-roundabout-preview');
      await press('Enter');
      assert.equal(await run(`document.querySelectorAll('#scene [data-id]').length`), 4);
      await shot('04-roundabout-ordinary-path');

      // T join: preserve the through path and replace only the branch tail.
      await draw([[120, 650], [780, 650]]);
      await draw([[450, 440], [450, 650]]);
      await clickScreen(await elementPoint('[data-tool="select"]'));
      await click(900, 700);
      await press('K');
      await click(680, 650);
      await click(450, 520);
      await move(450, 650);
      assert.ok(await run(`!!document.querySelector('[data-road-junction-preview="road-join"] path')`));
      await shot('05-join-preview');
      await press('Enter');
      await shot('06-joined-ordinary-path');

      // I inserts into the explicitly selected line even when the pointer is
      // closer to an unselected parallel neighbour.
      await draw([[120, 735], [360, 735]]);
      await draw([[120, 745], [360, 745]]);
      await clickScreen(await elementPoint('[data-tool="select"]'));
      await click(220, 735);
      await move(240, 744);
      await press('I');
      const insertedY = await run(`Number(document.querySelector('#overlay circle[data-node][fill="#277d61"]')?.getAttribute('cy'))`);
      assert.ok(Math.abs(insertedY - 735) < 0.5, 'I inserted into an unselected neighbouring line');
      await shot('07-selected-line-insert-priority');

      const result = await run(`(async()=>{const debug=window.__ofmpMemoryDebug();const scene=document.getElementById('scene').innerHTML;return{debug,smartJunctions:!!scene.match(/smart-junction-clip|junction:/),ordinaryRoundabouts:scene.match(/data-id=/g)?.length||0,toolbar:[...document.querySelectorAll('[data-road-tool]')].map(e=>e.textContent.trim())}})()`);
      assert.deepEqual(result.toolbar, ['接入', '连接道', '环岛']);
      assert.equal(result.smartJunctions, false);
      assert.equal(result.debug.featureCount, 8);
      // A committed property field deliberately keeps focus. Ctrl+Z must
      // still walk the map history rather than being swallowed by the input.
      await run(`document.querySelector('[data-property="oneway"]').focus()`);
      await chord('Z', ['control']);
      await chord('Z', ['control']);
      await chord('Z', ['control']);
      assert.equal((await run(`window.__ofmpMemoryDebug()`)).featureCount, 7);
      await chord('Z', ['control', 'shift']);
      await chord('Z', ['control', 'shift']);
      await chord('Z', ['control', 'shift']);
      assert.equal((await run(`window.__ofmpMemoryDebug()`)).featureCount, 8);
      await fs.writeFile(path.join(output, 'result.json'), JSON.stringify(result, null, 2));
      console.log('PASS ordinary road junction workflow', output);
      clearTimeout(timeout);
      app.exit(0);
    } catch (error) {
      console.error(error.stack);
      try { await shot('failure'); } catch {}
      console.log(output);
      clearTimeout(timeout);
      app.exit(1);
    }
  }),
);

require("../../electron/main.cjs");
