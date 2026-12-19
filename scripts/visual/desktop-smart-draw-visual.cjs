const projectRoot = require("../helpers/project-root.cjs");
const { app, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

const output = path.join(projectRoot, ".desktop-test", 'smart-draw-visual-' + Date.now());
const saved = path.join(output, 'map.ofmp');
app.setPath('userData', path.join(output, 'profile'));
dialog.showSaveDialog = async () => ({ canceled: false, filePath: saved });
const timer = setTimeout(() => app.exit(1), 45000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents;
  const wait = (ms = 140) => new Promise((resolve) => setTimeout(resolve, ms));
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
    await wait(500);
    await run("document.querySelector('[data-category=primary]').click();document.querySelector('[data-smart-road-enabled]').click()");
    await wait(160);
    await run("(()=>{const input=document.querySelector('[data-smart-road=medianWidth]');input.value='3';input.dispatchEvent(new Event('change',{bubbles:true}))})()");
    await wait(150);
    await run("document.querySelector('[data-tool=draw]').click()");
    const rect = await run("(()=>{const r=document.getElementById('map').getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height}})()");
    await click(Math.round(rect.x + rect.w * .3), Math.round(rect.y + rect.h * .48));
    await click(Math.round(rect.x + rect.w * .7), Math.round(rect.y + rect.h * .52));
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
    wc.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
    await wait(350);
    await run("for(let i=0;i<12;i++) document.getElementById('zoomIn').click()");
    await wait(300);
    await click(Math.round(rect.x + rect.w * .5), Math.round(rect.y + rect.h * .3));
    const visual = await run("(()=>({smartChildren:document.querySelectorAll('#map [data-smart-child]').length,zoom:document.getElementById('zoomLabel').textContent}))()");
    await run("document.getElementById('save').click()");
    let project;
    for (let n = 0; n < 40; n++) { try { project = JSON.parse(await fs.readFile(saved, 'utf8')); break; } catch { await wait(100); } }
    assert.ok(project);
    console.log('SMART_DRAW_STATE', JSON.stringify({ defaultProfile: project.defaults.primary.smartRoad,
      sourceProfile: project.features[0].extensions.smartRoad, visual }));
    await fs.writeFile(path.join(output, 'draw.png'), (await wc.capturePage()).toPNG());
    clearTimeout(timer); app.exit(0);
  } catch (error) {
    console.error(error);
    clearTimeout(timer); app.exit(1);
  }
}));
require("../../electron/main.cjs");
