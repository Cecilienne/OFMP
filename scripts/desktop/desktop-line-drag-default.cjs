const projectRoot = require("../helpers/project-root.cjs");
const { app, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

const output = path.join(projectRoot, ".desktop-test", 'line-drag-' + Date.now());
const saved = path.join(output, 'map.ofmp');
app.setPath('userData', path.join(output, 'profile'));
dialog.showSaveDialog = async () => ({ canceled: false, filePath: saved });
const timer = setTimeout(() => app.exit(1), 45000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents;
  const wait = (ms = 120) => new Promise((resolve) => setTimeout(resolve, ms));
  const run = (code) => wc.executeJavaScript(code);
  const mouse = async (type, x, y, modifiers = []) => {
    wc.sendInputEvent({ type, x: Math.round(x), y: Math.round(y),
      ...(type === 'mouseMove' ? {} : { button: 'left' }), modifiers });
    await wait(100);
  };
  const click = async (x, y) => {
    wc.sendInputEvent({ type: 'mouseMove', x: Math.round(x), y: Math.round(y) });
    await wait(30);
    wc.sendInputEvent({ type: 'mouseDown', x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 });
    wc.sendInputEvent({ type: 'mouseUp', x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 });
    await wait(100);
  };
  try {
    await fs.mkdir(output, { recursive: true });
    await run("document.querySelector('[data-start=\"0\"]').click();document.querySelector('#projectSettingsApply').click()");
    await wait(250);
    await run("document.querySelector('[data-category=primary]').click();document.querySelector('[data-tool=draw]').click()");
    const r = await run("(()=>{const r=document.getElementById('map').getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height}})()");
    const at = (x, y) => ({ x: r.x + r.w * x, y: r.y + r.h * y });
    const start = at(.3, .48), end = at(.7, .52);
    await click(start.x, start.y);
    await click(end.x, end.y);
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
    wc.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
    await wait(220);
    const middle = at(.5, .5), destination = at(.5, .6);
    await mouse('mouseMove', middle.x, middle.y);
    await mouse('mouseDown', middle.x, middle.y);
    await mouse('mouseMove', destination.x, destination.y);
    await mouse('mouseUp', destination.x, destination.y);
    await wait(250);
    assert.equal(await run("document.querySelectorAll('circle[data-node][fill=\"#277d61\"]').length"), 0,
      'a node inserted by dragging must be deselected on release');
    await run("document.getElementById('save').click()");
    let project;
    for (let n = 0; n < 40; n++) {
      try { project = JSON.parse(await fs.readFile(saved, 'utf8')); break; } catch { await wait(100); }
    }
    assert.ok(project);
    assert.equal(project.features[0].nodes.length, 3, 'plain line drag inserts one node');
    await run("[...document.querySelectorAll('.menu-bar button')].find(button=>button.textContent==='文件').click();[...document.querySelectorAll('.popup-menu button')].find(button=>button.textContent.includes('快捷键')).click()");
    assert.equal(await run("document.querySelector('.line-drag-choices [aria-pressed=true]')?.textContent"), '插入节点');
    await run("[...document.querySelectorAll('.line-drag-choices button')].find(button=>button.textContent==='移动线').click()");
    assert.equal(await run("document.querySelector('#objectDragModifier').closest('label').querySelector('span').textContent"), '插入节点修饰键');
    await run("document.querySelector('#shortcutSettings .cancel-settings').click()");
    console.log('LINE_DRAG_PASS', output);
    clearTimeout(timer); app.exit(0);
  } catch (error) {
    console.error(error);
    clearTimeout(timer); app.exit(1);
  }
}));
require("../../electron/main.cjs");
