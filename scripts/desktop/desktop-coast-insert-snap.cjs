const projectRoot = require("../helpers/project-root.cjs");
const { app, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

const output = path.join(projectRoot, ".desktop-test", 'coast-insert-' + Date.now());
const saved = path.join(output, 'map.ofmp');
app.setPath('userData', path.join(output, 'profile'));
dialog.showSaveDialog = async () => ({ canceled: false, filePath: saved });
const timer = setTimeout(() => app.exit(1), 45000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents;
  const wait = (ms = 100) => new Promise((resolve) => setTimeout(resolve, ms));
  const run = (code) => wc.executeJavaScript(code);
  const screen = (x, y) => run(`(()=>{const q=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:Math.round(q.x),y:Math.round(q.y)}})()`);
  const click = async (x, y, count = 1) => {
    const q = await screen(x, y);
    wc.sendInputEvent({ type: 'mouseMove', ...q });
    wc.sendInputEvent({ type: 'mouseDown', ...q, button: 'left', clickCount: count });
    wc.sendInputEvent({ type: 'mouseUp', ...q, button: 'left', clickCount: count });
    await wait();
  };
  try {
    await fs.mkdir(output, { recursive: true });
    win.setSize(1280, 900);
    await run(`(async()=>{const {createProject}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:1000,height:800};p.extensions.display={lodEnabled:false};const t=new DataTransfer();t.items.add(new File([JSON.stringify(p)],'blank.ofmp'));const i=document.getElementById('fileOpen');i.files=t.files;i.dispatchEvent(new Event('change'))})()`);
    await wait(400);
    await run("document.querySelector('#layerList [data-category=island] .layer-name').click();document.querySelector('[data-tool=draw]').click()");
    await click(180, 300); await click(500, 300); await click(500, 520); await click(180, 520, 2);
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' }); wc.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
    await wait(250);
    await run("document.querySelector('[data-tool=select]').click()");
    await click(350, 300);
    const a = await screen(350, 300), b = await screen(350, 235);
    wc.sendInputEvent({ type: 'mouseMove', ...a, modifiers: ['shift'] });
    wc.sendInputEvent({ type: 'mouseDown', ...a, button: 'left', clickCount: 1, modifiers: ['shift'] });
    wc.sendInputEvent({ type: 'mouseMove', ...b, button: 'left', modifiers: ['shift'] });
    await wait(150);
    wc.sendInputEvent({ type: 'mouseUp', ...b, button: 'left', clickCount: 1, modifiers: ['shift'] });
    await wait(350);
    await run("document.getElementById('save').click()");
    let project;
    for (let n = 0; n < 40; n++) { try { project = JSON.parse(await fs.readFile(saved, 'utf8')); break; } catch { await wait(100); } }
    assert.ok(project);
    const island = project.features.find((feature) => feature.category === 'island');
    assert.ok(island);
    const points = island.nodes.map((id) => project.nodes[id]);
    assert.ok(points.some((point) => Math.abs(point.x - 350) < 5 && point.y < 280),
      'new coastline node must remain off the previous A-C edge');
    await fs.writeFile(path.join(output, 'after.png'), (await wc.capturePage()).toPNG());
    console.log('COAST_INSERT_PASS', output);
    clearTimeout(timer); app.exit(0);
  } catch (error) {
    console.error(error);
    try { await fs.writeFile(path.join(output, 'failure.png'), (await wc.capturePage()).toPNG()); } catch {}
    clearTimeout(timer); app.exit(1);
  }
}));
require("../../electron/main.cjs");
