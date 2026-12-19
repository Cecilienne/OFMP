const projectRoot = require("../helpers/project-root.cjs");
// An isolated desktop timing for the actual large SVG-backed project. All
// editing uses the same click/key events as a mapper; no model objects are
// synthesized after the file is opened.
const { app } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

const root = path.join(projectRoot);
const archive = path.join(root, '.tmp-user-pinchen.ofmp');
const output = path.join(root, '.desktop-test', 'undo-real-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timer = setTimeout(() => { console.error('Real undo test timed out'); app.exit(1); }, 120000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents;
  wc.setBackgroundThrottling(false);
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const run = (code) => wc.executeJavaScript(code);
  const until = async (predicate, timeout = 30000) => {
    const started = Date.now();
    while (Date.now() - started < timeout) {
      if (await run(predicate)) return Date.now() - started;
      await wait(50);
    }
    throw Error('Timed out waiting for editor state: ' + predicate);
  };
  const click = async ({ x, y }, count = 1) => {
    wc.sendInputEvent({ type: 'mouseMove', x, y });
    await wait(30);
    wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: count });
    wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: count });
    await wait(60);
  };
  try {
    await fs.mkdir(output, { recursive: true });
    const data = Buffer.from(await fs.readFile(archive)).toString('base64');
    const openedAt = Date.now();
    await run(`(() => {
      const bytes = Uint8Array.from(atob(${JSON.stringify(data)}), c => c.charCodeAt(0));
      const transfer = new DataTransfer();
      transfer.items.add(new File([bytes], 'real-project.ofmp', {type:'application/json'}));
      const input = document.getElementById('fileOpen');
      input.files = transfer.files;
      input.dispatchEvent(new Event('change'));
    })()`);
    await until("document.getElementById('count')?.textContent?.includes('1997')", 60000);
    const loadMs = Date.now() - openedAt;
    await wait(500);
    const before = await run("Number(document.getElementById('count').textContent.match(/\\d+/)?.[0])");
    assert.equal(before, 1997);
    await run("document.querySelector('[data-category=street]').click();document.querySelector('[data-tool=draw]').click()");
    const box = await run(`(() => { const r=document.getElementById('map').getBoundingClientRect();
      return {x:r.left,y:r.top,w:r.width,h:r.height}; })()`);
    const first = { x: Math.round(box.x + box.w * .36), y: Math.round(box.y + box.h * .72) };
    const last = { x: Math.round(box.x + box.w * .58), y: Math.round(box.y + box.h * .75) };
    await click(first);
    await click(last);
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
    wc.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
    await until("Number(document.getElementById('count').textContent.match(/\\d+/)?.[0]) > 1997");
    await wait(150);
    const drawnCount = await run("Number(document.getElementById('count').textContent.match(/\\d+/)?.[0])");
    assert.ok(drawnCount > 1997, 'a real completed road must be in the map before undo');
    await fs.writeFile(path.join(output, 'before-undo.png'), (await wc.capturePage()).toPNG());
    const undoAt = Date.now();
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'Z', modifiers: ['control'] });
    wc.sendInputEvent({ type: 'keyUp', keyCode: 'Z', modifiers: ['control'] });
    await until("Number(document.getElementById('count').textContent.match(/\\d+/)?.[0]) === 1997", 60000);
    const undoMs = Date.now() - undoAt;
    await fs.writeFile(path.join(output, 'after-undo.png'), (await wc.capturePage()).toPNG());
    const result = { loadMs, undoMs, before, drawnCount, after: 1997, output };
    await fs.writeFile(path.join(output, 'result.json'), JSON.stringify(result, null, 2));
    console.log('REAL_PROJECT_UNDO', JSON.stringify(result));
    clearTimeout(timer);
    app.exit(0);
  } catch (error) {
    await fs.writeFile(path.join(output, 'failure.txt'), String(error.stack || error));
    try { await fs.writeFile(path.join(output, 'failure.png'), (await wc.capturePage()).toPNG()); } catch {}
    console.error(error);
    clearTimeout(timer);
    app.exit(1);
  }
}));
require("../../electron/main.cjs");
