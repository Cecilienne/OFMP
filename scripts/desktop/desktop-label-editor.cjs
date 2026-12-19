const projectRoot = require("../helpers/project-root.cjs");
const { app } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

const root = path.join(projectRoot);
const output = path.join(root, '.desktop-test', 'label-editor-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timeout = setTimeout(() => app.exit(1), 45000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents;
  const run = (code) => wc.executeJavaScript(code);
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const click = async (x, y, count = 1) => {
    wc.sendInputEvent({ type: 'mouseMove', x, y });
    await wait(30);
    wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: count });
    wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: count });
    await wait(150);
  };
  try {
    await fs.mkdir(output, { recursive: true });
    await run("document.querySelector('[data-start=\"0\"]').click();document.querySelector('#projectSettingsApply').click()");
    await wait(250);
    await run("document.querySelector('[data-category=\"label_suburb\"]').click();document.querySelector('[data-tool=draw]').click()");
    const rect = await run("(() => { const r=document.getElementById('map').getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,h:r.height}; })()");
    const x = Math.round(rect.x + rect.w * .5), y = Math.round(rect.y + rect.h * .5);
    await click(x, y);
    assert.equal(await run("document.getElementById('mapLabelEditor').hidden"), false, 'draw click opens text editor');
    await wc.insertText('测试地名');
    await run("document.getElementById('mapLabelEditor').value='测试地名';document.getElementById('mapLabelEditor').dispatchEvent(new Event('input',{bubbles:true}))");
    // Enter ends editing directly; the editor is a single-line map label.
    await run("document.getElementById('mapLabelEditor').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))");
    await wait(300);
    assert.equal(await run("document.getElementById('mapLabelEditor').hidden"), true);
    assert.equal(await run("document.querySelectorAll('#scene [data-label] tspan').length"), 1, 'single-line label renders as one line');
    await click(x, y, 2);
    assert.equal(await run("document.getElementById('mapLabelEditor').hidden"), false, 'double-click edits the selected label');
    await fs.writeFile(path.join(output, 'reopened-label.png'), (await wc.capturePage()).toPNG());
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    wc.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
    await wait(100);
    await click(x + 200, y + 100, 2);
    assert.equal(await run("window.__ofmpMemoryDebug().featureCount"), 2, 'double-click creates one new text box');
    assert.equal(await run("document.getElementById('mapLabelEditor').hidden"), false, 'double-click uses the same text editor');
    await fs.writeFile(path.join(output, 'double-click-label.png'), (await wc.capturePage()).toPNG());
    console.log('LABEL_EDITOR_PASS', JSON.stringify({ output }));
    clearTimeout(timeout);
    app.exit(0);
  } catch (error) {
    console.error(error);
    try { await fs.writeFile(path.join(output, 'failure.png'), (await wc.capturePage()).toPNG()); } catch {}
    clearTimeout(timeout);
    app.exit(1);
  }
}));
require("../../electron/main.cjs");
