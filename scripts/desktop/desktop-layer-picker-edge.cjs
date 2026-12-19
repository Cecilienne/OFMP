const projectRoot = require('../helpers/project-root.cjs');
const { app, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const output = path.join(projectRoot, '.desktop-test', 'layer-picker-edge-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path.join(output, 'fixture.ofmp')] });
const timer = setTimeout(() => app.exit(2), 30000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents;
  const wait = (ms = 100) => new Promise((resolve) => setTimeout(resolve, ms));
  const js = (code) => wc.executeJavaScript(code);
  const key = async (keyCode) => { wc.sendInputEvent({ type: 'keyDown', keyCode }); wc.sendInputEvent({ type: 'keyUp', keyCode }); await wait(); };
  try {
    await fs.mkdir(output, { recursive: true });
    const fixture = await js(`(async()=>{const m=await import('./src/editor/model/model.js');const p=m.createProject();p.extent={width:800,height:650};m.addFeature(p,'street',[{x:50,y:300},{x:750,y:300}]);return JSON.stringify(p)})()`);
    await fs.writeFile(path.join(output, 'fixture.ofmp'), fixture);
    await js("document.getElementById('open').click()");
    await wait(500);
    await js('window.moveTo(0,0)');
    await wc.sendInputEvent({ type: 'mouseMove', x: 500, y: 790 });
    await key('x');
    await wait(150);
    // A real pointer can cross the vertical decision boundary several times
    // while the chooser is open. Exercise repeated above/below flips instead
    // of checking only the first placement.
    for (const y of [60, 790, 70, 780, 80, 790]) {
      await wc.sendInputEvent({ type: 'mouseMove', x: 500, y });
      await wait(35);
    }
    const metrics = await js(`(()=>{const p=document.querySelector('.layer-picker');const rows=[...p.querySelectorAll('.picker-row')].map(e=>{const r=e.getBoundingClientRect();return {top:r.top,bottom:r.bottom,height:r.height}}).sort((a,b)=>a.top-b.top);return {viewport:innerHeight,top:p.getBoundingClientRect().top,bottom:p.getBoundingClientRect().bottom,rows,gaps:rows.slice(1).map((r,i)=>r.top-rows[i].bottom)}})()`);
    assert.ok(metrics.top < 790, `chooser did not flip above edge: ${JSON.stringify(metrics)}`);
    assert.ok(metrics.gaps.every((gap) => gap <= 1), `chooser rows have gaps: ${JSON.stringify(metrics)}`);
    console.log('LAYER_PICKER_EDGE_PASS', JSON.stringify(metrics));
    clearTimeout(timer); app.exit(0);
  } catch (error) {
    console.error('LAYER_PICKER_EDGE_FAIL', error?.stack || error, output);
    clearTimeout(timer); app.exit(1);
  }
}));
require('../../electron/main.cjs');
