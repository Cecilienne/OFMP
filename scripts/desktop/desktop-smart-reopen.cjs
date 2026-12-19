const projectRoot = require("../helpers/project-root.cjs");
const { app, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

const output = path.join(projectRoot, ".desktop-test", 'smart-reopen-' + Date.now());
const saved = path.join(output, 'saved.ofmp');
app.setPath('userData', path.join(output, 'profile'));
dialog.showSaveDialog = async () => ({ canceled: false, filePath: saved });
const timer = setTimeout(() => { console.error('Smart reopen test timed out'); app.exit(1); }, 45000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents;
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const run = (code) => wc.executeJavaScript(code);
  const click = async (x, y) => {
    wc.sendInputEvent({ type: 'mouseMove', x, y });
    await wait(20);
    wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
    wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
    await wait(70);
  };
  try {
    await fs.mkdir(output, { recursive: true });
    await run("document.querySelector('[data-start=\"0\"]').click();document.querySelector('#projectSettingsApply').click()");
    await wait(200);
    await run("document.querySelector('[data-category=primary]').click();document.querySelector('[data-tool=draw]').click()");
    const rect = await run("(() => { const r=document.getElementById('map').getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,h:r.height}; })()");
    await click(Math.round(rect.x + rect.w * .3), Math.round(rect.y + rect.h * .42));
    await click(Math.round(rect.x + rect.w * .7), Math.round(rect.y + rect.h * .56));
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
    wc.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
    await wait(250);
    assert.equal(await run('window.__ofmpMemoryDebug().featureCount'), 3);
    await run("document.getElementById('save').click()");
    let data;
    for (let i = 0; i < 50; i++) {
      try { data = await fs.readFile(saved); break; } catch { await wait(100); }
    }
    assert.ok(data, 'the app saved the drawn smart road');
    const before = JSON.parse(data);
    assert.equal(before.features.filter((f) => f.extensions?.smartRoad?.enabled).length, 1);
    assert.equal(before.features.filter((f) => f.extensions?.smartPart?.materialized).length, 2);
    const base64 = data.toString('base64');
    await run(`(() => {
      const bytes = Uint8Array.from(atob(${JSON.stringify(base64)}), c => c.charCodeAt(0));
      const transfer = new DataTransfer();
      transfer.items.add(new File([bytes], 'saved.ofmp', {type:'application/json'}));
      const input = document.getElementById('fileOpen');
      input.files = transfer.files;
      input.dispatchEvent(new Event('change'));
    })()`);
    await wait(550);
    const count = await run('window.__ofmpMemoryDebug().featureCount');
    assert.equal(count, 3, 'reopening must not create overlapping ordinary roads');
    assert.equal(await run("document.getElementById('toast')?.textContent?.includes('转换为普通路径')"), false);
    await fs.writeFile(path.join(output, 'reopened.png'), (await wc.capturePage()).toPNG());
    console.log('SMART_REOPEN_PASS', JSON.stringify({ count, output }));
    clearTimeout(timer);
    app.exit(0);
  } catch (error) {
    console.error(error);
    try { await fs.writeFile(path.join(output, 'failure.png'), (await wc.capturePage()).toPNG()); } catch {}
    clearTimeout(timer);
    app.exit(1);
  }
}));
require("../../electron/main.cjs");
