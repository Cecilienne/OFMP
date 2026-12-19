const projectRoot = require("../helpers/project-root.cjs");
const { app, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

const output = path.join(projectRoot, ".desktop-test", 'smooth-line-' + Date.now());
const saved = path.join(output, 'map.ofmp');
app.setPath('userData', path.join(output, 'profile'));
dialog.showSaveDialog = async () => ({ canceled: false, filePath: saved });
const timer = setTimeout(() => app.exit(1), 45000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents;
  const wait = (ms = 130) => new Promise((resolve) => setTimeout(resolve, ms));
  const run = (code) => wc.executeJavaScript(code);
  const key = async (name) => {
    wc.sendInputEvent({ type: 'keyDown', keyCode: name });
    wc.sendInputEvent({ type: 'keyUp', keyCode: name });
    await wait();
  };
  const click = async (x, y) => {
    wc.sendInputEvent({ type: 'mouseMove', x, y });
    await wait(30);
    wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
    wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
    await wait(80);
  };
  try {
    await fs.mkdir(output, { recursive: true });
    await run("document.querySelector('[data-start=\"0\"]').click();document.querySelector('#projectSettingsApply').click()");
    await wait(250);
    await run("document.querySelector('[data-category=primary]').click();document.querySelector('[data-tool=draw]').click()");
    const rect = await run("(()=>{const r=document.getElementById('map').getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height}})()");
    const at = (x, y) => [Math.round(rect.x + rect.w * x), Math.round(rect.y + rect.h * y)];
    for (const pair of [[.2,.6],[.36,.6],[.46,.58],[.55,.5],[.68,.34]])
      await click(...at(...pair));
    await key('Enter');
    await wait(230);
    await click(...at(.35,.6));
    await key('H');
    assert.equal(await run("document.querySelector('#smoothDialog')?.open"), true, 'H opens smoothing dialog');
    assert.equal(await run("document.querySelector('#smoothDialog')?.matches(':modal')"), false,
      'smoothing dialog does not block or blur the canvas');
    assert.equal(await run("document.querySelector('#smoothDialogApply')?.disabled"), false,
      'bent path has a valid smooth preview');
    const before = await run("(()=>{const r=document.querySelector('#smoothDialog').getBoundingClientRect();return{x:r.x,y:r.y}})()");
    const handle = await run("(()=>{const r=document.querySelector('#smoothDialog .dialog-heading').getBoundingClientRect();return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()");
    wc.sendInputEvent({ type: 'mouseMove', x: handle.x, y: handle.y });
    wc.sendInputEvent({ type: 'mouseDown', x: handle.x, y: handle.y, button: 'left' });
    wc.sendInputEvent({ type: 'mouseMove', x: handle.x - 100, y: handle.y + 50 });
    wc.sendInputEvent({ type: 'mouseUp', x: handle.x - 100, y: handle.y + 50, button: 'left' });
    await wait();
    const after = await run("(()=>{const r=document.querySelector('#smoothDialog').getBoundingClientRect();return{x:r.x,y:r.y}})()");
    assert.ok(after.x < before.x - 50 && after.y > before.y + 20, 'dialog title drags the floating window');
    let previousCount = 0;
    for (const value of [0.5,1,2,5,10,20]) {
      await run(`(()=>{const input=document.querySelector('#smoothTolerance');input.value=${JSON.stringify(String(value))};input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
      await wait(200);
      const summary = await run("document.querySelector('#smoothSummary').textContent");
      const match = summary.match(/→\s*(\d+)/);
      if (match) { assert.ok(Number(match[1])>=previousCount, summary);previousCount=Number(match[1]); }
    }
    await run("(()=>{const slider=document.querySelector('#smoothDialog .deviation-slider input');slider.value='300';slider.dispatchEvent(new Event('input',{bubbles:true}))})()");
    await wait(230);
    assert.notEqual(await run("document.querySelector('#smoothTolerance').value"), '10',
      'slider changes the precise numeric tolerance');
    await run("(()=>{const input=document.querySelector('#smoothTolerance');input.value='10';input.dispatchEvent(new Event('change',{bubbles:true}))})()");
    await key('H');
    assert.notEqual(await run("document.querySelector('#smoothDialog')?.open"), true, 'second H applies smoothing');
    await run("document.getElementById('save').click()");
    let project;
    for (let n = 0; n < 40; n++) {
      try { project = JSON.parse(await fs.readFile(saved, 'utf8')); break; } catch { await wait(100); }
    }
    assert.ok(project);
    const line = project.features.find((feature) => feature.geometry === 'line');
    assert.ok(line?.nodes.length > 5, 'smoothed path has sampled bend nodes');
    console.log('SMOOTH_LINE_PASS', output);
    clearTimeout(timer); app.exit(0);
  } catch (error) {
    console.error(error);
    try { await fs.writeFile(path.join(output, 'failure.png'), (await wc.capturePage()).toPNG()); } catch {}
    clearTimeout(timer); app.exit(1);
  }
}));
require(process.env.OFMP_TEST_APP ? path.join(process.env.OFMP_TEST_APP, 'electron/main.cjs') : '../electron/main.cjs');
