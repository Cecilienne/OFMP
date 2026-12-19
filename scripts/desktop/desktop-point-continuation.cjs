const projectRoot = require('../helpers/project-root.cjs');
const { app } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const output = path.join(projectRoot, '.desktop-test', 'point-continuation-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timeout = setTimeout(() => app.exit(2), 45000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents;
  const js = (code) => wc.executeJavaScript(code);
  const wait = (ms = 120) => new Promise((resolve) => setTimeout(resolve, ms));
  const click = async (x, y) => {
    wc.sendInputEvent({ type: 'mouseMove', x, y });
    await wait(30);
    wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
    wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
    await wait();
  };
  try {
    await fs.mkdir(output, { recursive: true });
    await js("document.querySelector('[data-start=\"0\"]').click();document.getElementById('newMapSettingsApply').click()");
    await wait(250);
    await js("document.querySelector('[data-expand=\"设施\"]')?.click(); const row=document.querySelector('[data-category=\"cafe\"]')||document.querySelector('[data-category=\"tree\"]'); if(!row) throw Error('point category is not visible'); window.__pointTestCategory=row.dataset.category; row.click(); document.querySelector('[data-tool=draw]').click()");
    const rect = await js("(()=>{const r=document.getElementById('map').getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height}})()");
    await click(Math.round(rect.x + rect.w * .42), Math.round(rect.y + rect.h * .42));
    assert.equal(await js("window.__ofmpInputDebug().featureNodes.filter(f=>f.category===window.__pointTestCategory).length"), 1);
    assert.equal(await js("document.querySelector('[data-tool=draw]')?.classList.contains('active')"), true, 'point drawing stays active after first point');
    assert.equal(await js("document.querySelector('.inspector')?.hidden"), false, 'inspector remains available for the selected point');
    await click(Math.round(rect.x + rect.w * .58), Math.round(rect.y + rect.h * .58));
    assert.equal(await js("window.__ofmpInputDebug().featureNodes.filter(f=>f.category===window.__pointTestCategory).length"), 2);
    assert.equal(await js("document.querySelector('[data-tool=draw]')?.classList.contains('active')"), true, 'point drawing stays active after repeated point');
    console.log('POINT_CONTINUATION_PASS', JSON.stringify({ output }));
    clearTimeout(timeout); app.exit(0);
  } catch (error) {
    console.error('POINT_CONTINUATION_FAIL', error?.stack || error, output);
    clearTimeout(timeout); app.exit(1);
  }
}));
require('../../electron/main.cjs');
