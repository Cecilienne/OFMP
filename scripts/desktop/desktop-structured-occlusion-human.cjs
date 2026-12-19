const projectRoot = require("../helpers/project-root.cjs");
// Human-input regression for two close but disconnected bridge crossings.
// Every map object is created with ordinary pointer input through the editor.
const { app, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

const output = path.join(projectRoot, ".desktop-test", 'structured-occlusion-human-' + Date.now());
const savedPath = path.join(output, 'two-crossings.ofmp');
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
    const clickScreen = async (point, modifiers = []) => {
      wc.sendInputEvent({ type: 'mouseMove', ...point });
      wc.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: 1, modifiers });
      wc.sendInputEvent({ type: 'mouseUp', ...point, button: 'left', clickCount: 1, modifiers });
      await wait();
    };
    const click = async (x, y, modifiers = []) => clickScreen(await screen(x, y), modifiers);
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
    const setFeature = async (selector, value) => {
      const ok = await run(
        `(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)return false;e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));return true})()`,
      );
      if (!ok) throw Error('Missing feature field ' + selector);
      await wait(260);
    };
    const draw = async (category, points) => {
      await choose(category);
      await press('Tab');
      assert.equal(await run(`document.getElementById('map').dataset.tool`), 'line');
      for (const point of points.slice(0, -1)) await click(...point);
      await doubleClick(...points.at(-1));
    };
    const shot = async (name) => fs.writeFile(path.join(output, name + '.png'), (await wc.capturePage()).toPNG());

    try {
      await fs.mkdir(output, { recursive: true });
      win.setSize(1320, 900);
      await run(
        `(async()=>{const {createProject}=await import('./src/editor/model/model.js');const p=createProject();p.name='连续重叠区域测试';p.extent={width:1000,height:800};p.extensions.display={lodEnabled:false};const t=new DataTransfer();t.items.add(new File([JSON.stringify(p)],'blank.ofmp'));const i=document.getElementById('fileOpen');i.files=t.files;i.dispatchEvent(new Event('change'))})()`,
      );
      await wait(500);

      await draw('street', [
        [440, 100],
        [440, 620],
        [560, 690],
        [560, 100],
      ]);
      await setFeature('#featureColor', '#df6b5d');
      await setFeature('#structure', 'elevated');

      await draw('service', [
        [100, 350],
        [900, 350],
      ]);
      await setFeature('#featureColor', '#5a83d8');
      await setFeature('#structure', 'elevated');
      await clickScreen(await elementPoint('[data-tool="select"]'));
      await click(780, 650);
      await shot('01-before-local-order');

      await click(440, 500);
      await click(200, 350, ['shift']);
      wc.sendInputEvent({ type: 'mouseMove', ...(await screen(440, 350)) });
      await press('Q');
      await click(780, 650);
      await shot('02-one-crossing-ordered');

      // Repeat the visual check with identical fills. Only edge continuity can
      // now reveal which bridge is above; this catches rectangular clip seams
      // that a contrasting colour can conceal.
      await click(200, 350);
      await setFeature('#featureColor', '#df6b5d');
      await click(780, 650);
      await shot('03-same-colour-edge-order');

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
      assert.equal(roads.length, 2, 'two roads must be created through the editor');
      assert.ok(
        roads.every((road) => road.structure === 'bridge'),
        'both roads must be bridge paths',
      );
      assert.equal(project.extensions.lineOverlaps.length, 1, 'Q must change only one physical crossing');
      assert.equal(
        project.extensions.lineOverlaps[0].flat,
        undefined,
        'the chosen crossing must have an explicit order',
      );
      assert.ok(project.extensions.lineOverlaps[0].crossing.x < 500, 'the west crossing alone receives the relation');
      const diagnostics = await run(
        `(async()=>{const {crossingLocations}=await import('./src/editor/model/crossing-location.js');const p=${JSON.stringify(project)};return crossingLocations(p,p.features.find(f=>f.category==='street'),p.features.find(f=>f.category==='service'))})()`,
      );
      assert.equal(diagnostics.length, 2, 'the close crossings must remain two connected overlap regions');
      assert.notEqual(diagnostics[0].key, diagnostics[1].key);
      await fs.writeFile(
        path.join(output, 'result.json'),
        JSON.stringify({ relations: project.extensions.lineOverlaps, crossings: diagnostics }, null, 2),
      );
      console.log('PASS human structured occlusion workflow', output);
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
