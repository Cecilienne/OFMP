const projectRoot = require("../helpers/project-root.cjs");
const { app, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

const output = path.join(projectRoot, ".desktop-test", 'smart-mode-conversion-' + Date.now());
const saved = path.join(output, 'map.ofmp');
app.setPath('userData', path.join(output, 'profile'));
dialog.showSaveDialog = async () => ({ canceled: false, filePath: saved });
const timer = setTimeout(() => app.exit(1), 45000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents;
  const wait = (ms = 120) => new Promise((resolve) => setTimeout(resolve, ms));
  const run = (code) => wc.executeJavaScript(code);
  const click = async (x, y) => {
    wc.sendInputEvent({ type: 'mouseMove', x, y });
    wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
    wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
    await wait();
  };
  try {
    await fs.mkdir(output, { recursive: true });
    await run("document.querySelector('[data-start=\"0\"]').click();document.querySelector('#projectSettingsApply').click()");
    await wait(500);
    await run("document.querySelector('[data-category=primary]').click()");
    assert.equal(await run("document.querySelector('[data-smart-road-enabled]')?.checked"), false);
    await run("document.querySelector('[data-smart-road-enabled]').click()");
    await wait(200);
    assert.equal(await run("document.querySelector('[data-smart-road=mode]')?.value"), 'undivided');
    assert.equal(await run("document.querySelector('[data-smart-road=mode]')?.closest('label')?.hidden"), true);
    assert.equal(await run("document.querySelector('[data-smart-road=medianWidth]')?.closest('label')?.hidden"), false);
    assert.equal(await run("document.querySelector('[data-road-width]')?.closest('label')?.hidden"), true);
    assert.equal(await run("getComputedStyle(document.querySelector('[data-road-width]').closest('label')).display"), 'none');
    await run("document.querySelector('[data-tool=draw]').click()");
    const rect = await run("(()=>{const r=document.getElementById('map').getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height}})()");
    await click(Math.round(rect.x + rect.w * .3), Math.round(rect.y + rect.h * .48));
    await click(Math.round(rect.x + rect.w * .7), Math.round(rect.y + rect.h * .52));
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
    wc.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
    await wait(400);
    assert.equal(await run('window.__ofmpMemoryDebug().smartRoadCount'), 1);
    assert.equal(await run("document.querySelector('[data-smart-road=mode]')?.value"), 'undivided');
    await run("document.querySelector('[data-smart-road-enabled]').click()");
    await wait(300);
    assert.equal(await run('window.__ofmpMemoryDebug().smartRoadCount'), 0);
    assert.equal(await run("document.querySelector('[data-road-width]')?.closest('label')?.hidden"), false);
    await run("document.getElementById('save').click()");
    let project;
    for (let n = 0; n < 40; n++) { try { project = JSON.parse(await fs.readFile(saved, 'utf8')); break; } catch { await wait(100); } }
    assert.ok(project);
    assert.equal(project.features.filter((feature) => feature.extensions?.smartRoad?.enabled).length, 0);
    assert.equal(project.features.length, 1, 'switching to ordinary removes the directional members');
    assert.equal(project.features[0].properties.oneway, 'no');
    await fs.writeFile(path.join(output, 'converted.png'), (await wc.capturePage()).toPNG());
    console.log('SMART_MODE_CONVERSION_PASS', output);
    clearTimeout(timer); app.exit(0);
  } catch (error) {
    console.error(error);
    try { await fs.writeFile(path.join(output, 'failure.png'), (await wc.capturePage()).toPNG()); } catch {}
    clearTimeout(timer); app.exit(1);
  }
}));
require("../../electron/main.cjs");
