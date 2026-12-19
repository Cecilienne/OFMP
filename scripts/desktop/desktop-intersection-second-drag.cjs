const projectRoot = require("../helpers/project-root.cjs");
const { app, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

const output = path.join(projectRoot, ".desktop-test", 'intersection-second-drag-' + Date.now());
const saved = path.join(output, 'map.ofmp');
app.setPath('userData', path.join(output, 'profile'));
dialog.showSaveDialog = async () => ({ canceled: false, filePath: saved });
const timer = setTimeout(() => app.exit(1), 60000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents;
  let stage = 'start';
  wc.on('console-message', (_event, level, message) => { if (level >= 3) console.error('RENDERER', message); });
  const wait = (ms = 120) => new Promise((resolve) => setTimeout(resolve, ms));
  const run = (code) => wc.executeJavaScript(code);
  const screen = (x, y) => run(`(()=>{const q=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:Math.round(q.x),y:Math.round(q.y)}})()`);
  const click = async (x, y, count = 1) => {
    const q = await screen(x, y);
    wc.sendInputEvent({ type: 'mouseMove', ...q });
    wc.sendInputEvent({ type: 'mouseDown', ...q, button: 'left', clickCount: count });
    wc.sendInputEvent({ type: 'mouseUp', ...q, button: 'left', clickCount: count });
    await wait();
  };
  const drag = async (x, y, tx, ty) => {
    const a = await screen(x, y), b = await screen(tx, ty);
    wc.sendInputEvent({ type: 'mouseMove', ...a });
    wc.sendInputEvent({ type: 'mouseDown', ...a, button: 'left', clickCount: 1 });
    wc.sendInputEvent({ type: 'mouseMove', ...b, button: 'left' });
    await wait(120);
    wc.sendInputEvent({ type: 'mouseUp', ...b, button: 'left', clickCount: 1 });
    await wait(350);
  };
  const press = async (key) => {
    wc.sendInputEvent({ type: 'keyDown', keyCode: key });
    wc.sendInputEvent({ type: 'keyUp', keyCode: key });
    await wait();
  };
  const save = async () => {
    await run("document.getElementById('save').click()");
    for (let n = 0; n < 40; n++) { try { return JSON.parse(await fs.readFile(saved, 'utf8')); } catch { await wait(100); } }
    throw Error('Map did not save');
  };
  try {
    await fs.mkdir(output, { recursive: true });
    win.setSize(1280, 900);
    stage = 'load-blank';
    await run(`(async()=>{const {createProject}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:1000,height:800};p.extensions.display={lodEnabled:false};const t=new DataTransfer();t.items.add(new File([JSON.stringify(p)],'blank.ofmp'));const i=document.getElementById('fileOpen');i.files=t.files;i.dispatchEvent(new Event('change'))})()`);
    await wait(500);
    stage = 'draw-a';
    await run("document.querySelector('#layerList [data-category=service] .layer-name').click();document.querySelector('[data-tool=draw]').click()");
    await click(200, 300); await click(500, 300, 2); await press('Enter');
    stage = 'draw-b';
    await run("document.querySelector('[data-tool=draw]').click()");
    await click(300, 200); await click(300, 420, 2); await press('Enter');
    stage = 'select-a';
    await run("document.querySelector('[data-tool=select]').click()");
    await click(240, 300);
    stage = 'first-drag';
    await drag(300, 300, 340, 340);
    const first = await save();
    const vertical = first.features.find((f) => f.nodes.length >= 2 && Math.abs(first.nodes[f.nodes[0]].x - first.nodes[f.nodes.at(-1)].x) < 5);
    assert.ok(vertical, 'vertical road remains after first drag');
    const prior = vertical.nodes.map((id) => first.nodes[id]).map(({ x, y }) => ({ x, y }));
    stage = 'second-drag';
    await drag(300, 325, 355, 365);
    await fs.rm(saved);
    const second = await save();
    const same = second.features.find((f) => f.id === vertical.id);
    assert.ok(same);
    const after = same.nodes.map((id) => second.nodes[id]).map(({ x, y }) => ({ x, y }));
    for (const point of prior)
      assert.ok(after.some((candidate) => Math.hypot(candidate.x - point.x, candidate.y - point.y) < 1e-5),
        'second drag must preserve every existing node on the other road');
    assert.ok(after.every((point) => Math.abs(point.x - prior[0].x) < 1e-5),
      'the other road may gain a new crossing but must keep its alignment');
    await fs.writeFile(path.join(output, 'after.png'), (await wc.capturePage()).toPNG());
    console.log('INTERSECTION_SECOND_DRAG_PASS', output);
    clearTimeout(timer);
    app.exit(0);
  } catch (error) {
    console.error(stage, error);
    try { await fs.writeFile(path.join(output, 'failure.png'), (await wc.capturePage()).toPNG()); } catch {}
    clearTimeout(timer);
    app.exit(1);
  }
}));
require("../../electron/main.cjs");
