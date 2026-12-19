const projectRoot = require("../helpers/project-root.cjs");
// Human-input regression for the height-only road painter. Every road is
// created with normal editor clicks; script access is limited to form input,
// assertions and screenshots.
const { app, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

const output = path.join(projectRoot, ".desktop-test", 'height-layer-human-' + Date.now());
const savedPath = path.join(output, 'height-layers.ofmp');
app.setPath('userData', path.join(output, 'profile'));
dialog.showSaveDialog = async () => ({ canceled: false, filePath: savedPath });
const timeout = setTimeout(() => app.exit(1), 90000);

app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    const wait = (ms = 140) => new Promise((resolve) => setTimeout(resolve, ms));
    const run = (source) => wc.executeJavaScript(source);
    const screen = (x, y) =>
      run(
        `(()=>{const q=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:Math.round(q.x),y:Math.round(q.y)}})()`,
      );
    const clickScreen = async (point) => {
      wc.sendInputEvent({ type: 'mouseMove', ...point });
      wc.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: 1 });
      wc.sendInputEvent({ type: 'mouseUp', ...point, button: 'left', clickCount: 1 });
      await wait();
    };
    const click = async (x, y) => clickScreen(await screen(x, y));
    const doubleClick = async (x, y) => {
      const point = await screen(x, y);
      await clickScreen(point);
      wc.sendInputEvent({ type: 'mouseMove', ...point });
      wc.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: 2 });
      wc.sendInputEvent({ type: 'mouseUp', ...point, button: 'left', clickCount: 2 });
      await wait(220);
    };
    const press = async (key) => {
      wc.sendInputEvent({ type: 'keyDown', keyCode: key });
      wc.sendInputEvent({ type: 'keyUp', keyCode: key });
      await wait(220);
    };
    const elementPoint = (selector) =>
      run(
        `(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Missing '+${JSON.stringify(selector)});const r=e.getBoundingClientRect();return{x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()`,
      );
    const choose = async (category) => {
      await run(
        `(()=>{const e=document.querySelector('#layerList [data-category=${JSON.stringify(category)}]');if(!e)return false;e.scrollIntoView({block:'center'});return true})()`,
      );
      await clickScreen(await elementPoint(`#layerList [data-category=${JSON.stringify(category)}] .layer-name`));
    };
    const setField = async (selector, value) => {
      const ok = await run(
        `(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)return false;e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));return true})()`,
      );
      if (!ok) throw Error('Missing field ' + selector);
      await wait(260);
    };
    const draw = async (category, points) => {
      await choose(category);
      await press('Tab');
      for (const point of points.slice(0, -1)) await click(...point);
      await doubleClick(...points.at(-1));
    };
    const deselect = async () => {
      await clickScreen(await elementPoint('[data-tool="select"]'));
      await click(950, 740);
    };
    const shot = async (name) => fs.writeFile(path.join(output, name + '.png'), (await wc.capturePage()).toPNG());

    try {
      await fs.mkdir(output, { recursive: true });
      win.setSize(1320, 900);
      await run(
        `(async()=>{const {createProject}=await import('./src/editor/model/model.js');const p=createProject();p.name='高度层级测试';p.extent={width:1000,height:800};p.extensions.display={lodEnabled:false,bridgeMinZoom:0};const t=new DataTransfer();t.items.add(new File([JSON.stringify(p)],'blank.ofmp'));const i=document.getElementById('fileOpen');i.files=t.files;i.dispatchEvent(new Event('change'))})()`,
      );
      await wait(500);

      // Two bridge paths. Blue starts above red because its level is 2.
      await draw('street', [
        [430, 80],
        [430, 370],
      ]);
      await setField('#featureColor', '#df6b5d');
      await setField('#structure', 'elevated');
      await setField('#featureLevel', '1');
      await draw('service', [
        [180, 230],
        [700, 230],
      ]);
      await setField('#featureColor', '#5a83d8');
      await setField('#structure', 'elevated');
      await setField('#featureLevel', '2');
      await deselect();
      await shot('01-blue-bridge-level-2-above-red-level-1');

      // Raising the whole red bridge swaps the complete crossing order.
      await click(430, 120);
      assert.equal(await run(`document.getElementById('structureLevelPrompt').hidden`), false);
      assert.equal(await run(`getComputedStyle(document.getElementById('structureLevelPrompt')).pointerEvents`), 'none');
      await setField('#featureLevel', '3');
      assert.equal(await run(`document.querySelector('#structureLevelPrompt output').textContent`), '3');
      await run(`(()=>{const r=document.getElementById('structureLevelPrompt').getBoundingClientRect();document.getElementById('map').dispatchEvent(new WheelEvent('wheel',{bubbles:true,cancelable:true,clientX:r.x+r.width/2,clientY:r.y+r.height/2,deltaY:-100}))})()`);
      assert.equal(await run(`document.getElementById('featureLevel').value`), '4');
      await setField('#featureLevel', '3');
      await deselect();
      await shot('02-red-bridge-level-3-above-blue-level-2');

      // Ground levels choose fill colour but retain one shared edge plane.
      await draw('street', [
        [180, 560],
        [700, 560],
      ]);
      await setField('#featureColor', '#d88456');
      await setField('#featureLevel', '-4');
      await draw('service', [
        [430, 430],
        [430, 700],
      ]);
      await setField('#featureColor', '#78a267');
      await setField('#featureLevel', '7');
      await deselect();
      await shot('03-ground-fill-level-with-fused-edges');

      await run(`document.getElementById('save').click()`);
      for (let attempt = 0; attempt < 80; attempt++) {
        try {
          await fs.access(savedPath);
          break;
        } catch {
          await wait(50);
        }
      }
      const project = JSON.parse(await fs.readFile(savedPath, 'utf8'));
      const roads = project.features.filter((feature) => ['street', 'service'].includes(feature.category));
      assert.equal(roads.length, 4);
      const bridges = roads.filter((road) => road.structure === 'bridge');
      const ground = roads.filter((road) => road.structure === 'ground');
      assert.deepEqual(
        bridges.map((road) => road.level).sort((a, b) => a - b),
        [2, 3],
      );
      assert.deepEqual(
        ground.map((road) => road.level).sort((a, b) => a - b),
        [-4, 7],
      );
      assert.equal(project.extensions.lineOverlaps?.length || 0, 0);
      const svg = await run(`document.getElementById('map').innerHTML`);
      assert.doesNotMatch(
        svg,
        /structured-edge-|data-structure-overlays=|<clipPath[^>]*structured|<mask[^>]*structured/,
      );
      await fs.writeFile(path.join(output, 'result.json'), JSON.stringify({ roads }, null, 2));
      console.log('PASS human height-layer workflow', output);
      clearTimeout(timeout);
      app.exit(0);
    } catch (error) {
      console.error(error.stack);
      await shot('failure');
      console.log(output);
      clearTimeout(timeout);
      app.exit(1);
    }
  }),
);

require("../../electron/main.cjs");
