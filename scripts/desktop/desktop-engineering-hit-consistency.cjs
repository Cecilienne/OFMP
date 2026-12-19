const path = require('node:path'),
  fs = require('node:fs/promises'),
  assert = require('node:assert/strict');
const { app } = require('electron');
const root = require('../helpers/project-root.cjs');
const { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const output = path.join(root, '.desktop-test', 'engineering-hit-consistency-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timer = setTimeout(() => app.exit(2), 90000);
app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents,
      input = await createNativeInput(wc),
      run = (code) => wc.executeJavaScript(code),
      wait = (ms = 180) => new Promise((r) => setTimeout(r, ms)),
      results = [];
    const at = (x, y) =>
      run(
        `(()=>{const q=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:q.x,y:q.y}})()`,
      );
    const button = async (selector) => {
      const q = await run(
        `(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
      );
      await input.click(q);
      await wait();
    };
    const selection = () =>
      run(`Array.from(document.querySelectorAll('[data-engineering-references] path[stroke="#1378a1"]')).map(e=>e.getAttribute('d'))`);
    try {
      await fs.mkdir(output, { recursive: true });
      win.setSize(1500, 1000);
      wc.focus();
      await wait(600);
      for (const objectDragModifier of ['', 'shift'])
        for (const modifier of ['Shift', 'Control']) {
          const name = `${modifier}-${objectDragModifier || 'unmodified-drag'}`;
          try {
            const load = async () => {
              if (await run(`!document.getElementById('engineeringOptions').hidden`))
                await button('#engineeringCancel');
              await run(
                `(async()=>{const {createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:1000,height:800};p.extensions.display={...p.extensions.display,lodEnabled:false,objectDragModifier:${JSON.stringify(objectDragModifier)}};p.defaults.street={smartRoadEnabled:false};addFeature(p,'street',[{x:100,y:300},{x:900,y:300}]);p.extensions.engineeringGuides={road:[{id:'overlap',type:'line',a:{x:100,y:300},b:{x:900,y:300}},{id:'separate',type:'line',a:{x:100,y:500},b:{x:900,y:500}}],rail:[]};window.fixture={p};await window.__ofmpLoadProjectForTest(p);})()`,
              );
              await input.key('e');
              await wait();
            };
            await load();
            await input.click(await at(450, 300));
            await wait();
            const normal = await selection();
            assert.equal(normal.length, 1);
            await load();
            await input.click(await at(450, 500));
            await input.keyDown(modifier);
            await input.click(await at(450, 300));
            await input.keyUp(modifier);
            await wait();
            const additive = await selection();
            assert.equal(additive.length, 2, JSON.stringify({ normal, additive }));
            assert.ok(normal.every((path) => additive.includes(path)));
            const state = await run('window.__ofmpInputDebug()');
            assert.equal(state.selected.length, 0, 'the underlying road must not be silently added');
            assert.equal(state.featureNodes[0].nodes, 2, 'modifier-click must not insert a map node');
            await input.keyDown(modifier);
            await input.click(await at(450, 300));
            await input.keyUp(modifier);
            await wait();
            assert.equal((await selection()).length, 1, 'a second modifier-click removes only that guide');
            await fs.writeFile(path.join(output, name + '.png'), (await wc.capturePage()).toPNG());
            results.push({ name, pass: true });
          } catch (e) {
            results.push({ name, pass: false, error: e.stack });
            await fs.writeFile(path.join(output, name + '-failure.png'), (await wc.capturePage()).toPNG());
          }
        }
      await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2));
      console.log(JSON.stringify({ output, results }));
      clearTimeout(timer);
      app.exit(results.some((r) => !r.pass) ? 1 : 0);
    } catch (e) {
      console.error(e.stack);
      clearTimeout(timer);
      app.exit(1);
    }
  }),
);
require('../../electron/main.cjs');
