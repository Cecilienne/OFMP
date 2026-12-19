const projectRoot = require("../helpers/project-root.cjs");
const { app } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

const root = path.join(projectRoot);
const output = path.join(root, '.desktop-test', 'road-panel-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timeout = setTimeout(() => app.exit(1), 45000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents;
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const run = (code) => wc.executeJavaScript(code);
  const click = async (x, y) => {
    wc.sendInputEvent({ type: 'mouseMove', x, y });
    await wait(30);
    wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
    wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
    await wait(100);
  };
  try {
    await fs.mkdir(output, { recursive: true });
    await run("document.querySelector('[data-start=\"0\"]').click();document.querySelector('#projectSettingsApply').click()");
    await wait(250);
    await run("document.querySelector('[data-category=street]').click();document.querySelector('[data-tool=draw]').click()");
    const rect = await run("(() => { const r=document.getElementById('map').getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,h:r.height}; })()");
    await click(Math.round(rect.x + rect.w * .35), Math.round(rect.y + rect.h * .45));
    await click(Math.round(rect.x + rect.w * .65), Math.round(rect.y + rect.h * .54));
    const beforeFinish = await run("window.__ofmpMemoryDebug().featureCount");
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
    wc.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
    await wait(900);
    const state = await run("(() => { const road=document.querySelector('.road-controls');const width=road?.querySelector('input[type=number]');return {objects:window.__ofmpMemoryDebug().featureCount,road:!!road,width:!!width,widthValue:width?.value,widthStep:width?.step,tabs:[...document.querySelectorAll('.property-tabs button')].map(x=>x.textContent)}; })()");
    assert.equal(beforeFinish, 0);
    assert.ok(state.objects > 0, 'the panel must belong to a completed, selected road: ' + JSON.stringify({ rect, state }));
    assert.equal(state.road, true);
    assert.equal(state.width, true);
    assert.equal(state.widthStep, 'any');
    assert.equal(state.tabs.includes('属性'), false);
    await run("(() => { const input=document.querySelector('.road-controls input[type=number]');input.value='8.5';input.dispatchEvent(new Event('change',{bubbles:true})); })()");
    await wait(250);
    const changedWidth = await run("document.querySelector('.road-controls input[type=number]')?.value");
    assert.equal(changedWidth, '8.5', 'decimal width must survive the edit and panel refresh');
    await run("(() => { const input=document.getElementById('featureMinZoom');input.value='12.5';input.dispatchEvent(new Event('change',{bubbles:true})); })()");
    await wait(150);
    const decimalZoom = await run("document.getElementById('featureMinZoom')?.value");
    assert.equal(decimalZoom, '12.5');
    await run("(() => { const input=document.querySelector('.road-controls [data-property=lanes]');input.value='2.6';input.dispatchEvent(new Event('change',{bubbles:true})); })()");
    await wait(150);
    const roundedLanes = await run("document.querySelector('.road-controls [data-property=lanes]')?.value");
    assert.equal(roundedLanes, '3');
    await fs.writeFile(path.join(output, 'road-panel.png'), (await wc.capturePage()).toPNG());
    console.log('ROAD_PANEL_PASS', JSON.stringify({ ...state, changedWidth, decimalZoom, roundedLanes, output }));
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
