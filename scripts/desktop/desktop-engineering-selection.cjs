const projectRoot = require("../helpers/project-root.cjs");
const { app } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createNativeInput } = require("../helpers/desktop-native-input.cjs");

app.commandLine.appendSwitch('disable-gpu');
const output = path.join(projectRoot, ".desktop-test",
  'engineering-selection-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timeout = setTimeout(() => app.exit(1), 90000);

app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents;
    const input = await createNativeInput(wc);
    const run = (source) => wc.executeJavaScript(source);
    const wait = () => new Promise((resolve) => setTimeout(resolve, 180));
    const click = async (x, y) => {
      const p = await run(`(()=>{const q=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:Math.round(q.x),y:Math.round(q.y)}})()`);
      await input.click(p);
      await wait();
    };
    const button = async (selector) => {
      const p = await run(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()`);
      await input.click(p);
      await wait();
    };
    const selectionPath = () => run(`document.querySelector('#overlay path[stroke="#23876c"]')?.getAttribute('d') || ''`);
    const move = async (x, y) => {
      const p = await run(`(()=>{const q=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:Math.round(q.x),y:Math.round(q.y)}})()`);
      await input.move(p);
      await wait();
    };
    const load = async () => {
      await run(`(async()=>{const {createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:500,height:300};p.extensions.display={lodEnabled:false};addFeature(p,'primary',[{x:50,y:150},{x:450,y:150}],{extensions:{smartRoad:{enabled:true,mode:'divided',forwardWidth:10,backwardWidth:10,medianWidth:4,sideRight:true,sideWidth:6,sideGap:3}}});const t=new DataTransfer();t.items.add(new File([JSON.stringify(p)],'smart.ofmp'));const i=document.getElementById('fileOpen');i.files=t.files;i.dispatchEvent(new Event('change'))})()`);
      await new Promise((resolve) => setTimeout(resolve, 500));
      if (await run(`document.getElementById('engineeringOptions').hidden`))
        await button('#engineeringTool');
      assert.equal(await run(`document.getElementById('engineeringOptions').hidden`), false);
    };
    try {
      await fs.mkdir(output, { recursive: true });
      win.setSize(1400, 940);
      await load();
      await click(180, 168);
      assert.equal((await run(`window.__ofmpMemoryDebug()`)).featureCount, 2,
        'clicking the frontage should make exactly that physical path editable');
      const sidePath = await selectionPath();
      assert.ok(sidePath);
      await click(330, 157);
      assert.equal((await run(`window.__ofmpMemoryDebug()`)).featureCount, 3,
        'clicking the mainline after frontage should select the mainline');
      const mainPath = await selectionPath();
      assert.ok(mainPath && mainPath !== sidePath);
      await move(390, 210);
      assert.equal(await selectionPath(), mainPath,
        'releasing the mouse must end the mainline drag');
      await load();
      await click(330, 157);
      assert.equal((await run(`window.__ofmpMemoryDebug()`)).featureCount, 2);
      const mainFirstPath = await selectionPath();
      await click(180, 168);
      assert.equal((await run(`window.__ofmpMemoryDebug()`)).featureCount, 3,
        'clicking frontage after mainline should select the frontage');
      const sideSecondPath = await selectionPath();
      assert.ok(sideSecondPath && sideSecondPath !== mainFirstPath);
      await move(390, 210);
      assert.equal(await selectionPath(), sideSecondPath);
      // A selected map path keeps the shared node priority even when an
      // engineering reference line is painted over the same coordinates.
      await load();
      await click(330, 157);
      assert.ok(await run(`document.querySelectorAll('#overlay [data-node]').length`) > 0,
        'selected path exposes editable nodes before engineering mode');
      await button('[data-engineering-guide="line"]');
      await click(100, 150); await click(450, 150);
      await button('[data-engineering-guide="select"]');
      await click(50, 150);
      assert.ok(await run(`document.querySelectorAll('#overlay [data-node]').length`) > 0,
        'selected path node wins over an overlapping engineering guide');
      await load();
      await button('[data-engineering-guide="circle"]');
      assert.equal(await run(`document.getElementById('map').dataset.tool`),
        'engineering');
      await button('[data-tool="draw"]');
      await click(100, 250);
      assert.equal(await run(`document.getElementById('map').dataset.tool`),
        'line', 'the layer picker must hand the gesture to ordinary drawing');
      await click(100, 250); await click(170, 250);
      await input.key('Enter');
      await wait();
      assert.equal((await run(`window.__ofmpMemoryDebug()`)).featureCount, 2,
        'ordinary path drawing remains usable inside engineering mode');
      assert.equal(await run(`document.getElementById('engineeringOptions').hidden`), false);
      await load();
      await button('[data-engineering-guide="line"]');
      await click(100, 240); await click(170, 240);
      await click(100, 270); await click(170, 270);
      await button('[data-engineering-guide="box"]');
      const boxStart = await run(`(()=>{const p=new DOMPoint(90,230).matrixTransform(document.getElementById('map').getScreenCTM());return{x:Math.round(p.x),y:Math.round(p.y)}})()`);
      const boxEnd = await run(`(()=>{const p=new DOMPoint(180,250).matrixTransform(document.getElementById('map').getScreenCTM());return{x:Math.round(p.x),y:Math.round(p.y)}})()`);
      await input.drag(boxStart, boxEnd, { steps: 12, stepDelay: 18 });
      await wait();
      assert.equal(await run(`document.querySelectorAll('[data-engineering-references] path[stroke="#1378a1"]').length`), 1,
        'reference box selection should select only the touched guide');
      console.log('ENGINEERING_SELECTION_OK', output);
      clearTimeout(timeout); app.quit();
    } catch (error) {
      console.error('ENGINEERING_SELECTION_FAILED', error,
        await run(`window.__ofmpMemoryDebug()`));
      try { await fs.writeFile(path.join(output, 'failure.png'),
        (await wc.capturePage()).toPNG()); } catch (_) {}
      clearTimeout(timeout); app.exit(1);
    }
  }));

require("../../electron/main.cjs");
