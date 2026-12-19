const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const { app } = require('electron');
const root = require('../helpers/project-root.cjs');
const { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const output = path.join(root, '.desktop-test/platform-complex/locked-ui');
app.setPath('userData', path.join(output, 'profile'));
app.commandLine.appendSwitch('force-device-scale-factor', '1');
const timeout = setTimeout(() => app.exit(2), 90000);

app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents;
  if (!wc.getURL().startsWith('file:') || path.normalize(fileURLToPath(wc.getURL())) !== path.join(root, 'index.html')) return;
  const run = code => wc.executeJavaScript(code);
  const wait = (ms = 120) => new Promise(resolve => setTimeout(resolve, ms));
  const input = await createNativeInput(wc);
  const errors = [];
  wc.on('console-message', details => { if (details.level === 'error' || details.level >= 2) errors.push(details.message); });
  const shot = async name => fs.writeFile(path.join(output, `${name}.png`), (await wc.capturePage()).toPNG());
  try {
    await fs.mkdir(output, { recursive: true });
    win.setSize(1500, 950);
    win.setIgnoreMouseEvents(true);
    wc.setBackgroundThrottling(false);
    const ready = 'typeof __ofmpLoadProjectForTest === "function" && typeof __ofmpInputDebug === "function"';
    for (let i = 0; i < 100 && !await run(ready); i++) await wait();
    assert.equal(await run(ready), true);
    const project = JSON.parse(await fs.readFile(path.join(root, 'tests/fixtures/platform-current-whole-bank.json'), 'utf8'));
    const id = '68c9ff95-0b54-47ce-96e9-f433aceaad3c';
    const feature = project.features.find(feature => feature.id === id);
    for (const track of feature.extensions.railwayPlatform.tracks)
      project.features.find(feature => feature.id === track).extensions.platformLocked = true;
    await run(`__ofmpLoadProjectForTest(${JSON.stringify(project)})`);
    await wait(250);
    await input.key('-');
    await wait();
    const selector = `[data-platform-id="${id}"][data-platform-end="1"]`;
    const handle = () => run(`(() => {
      const element = document.querySelector(${JSON.stringify(selector)});
      const rect = element.getBoundingClientRect();
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    })()`);
    // Zoom through real wheel events so the endpoint can be dragged at a
    // useful scale without adding a camera-setting API to production code.
    for (let i = 0; i < 10 && await run(`document.getElementById('map').getScreenCTM().a < 2`); i++) {
      await input.wheel(await handle(), -500);
      await wait();
    }
    await shot('before');
    const before = await run('__ofmpInputDebug().featureNodes');
    const source = before.find(feature => feature.id === id);
    const axis = feature.extensions.railwayPlatform.center;
    const target = axis[Math.floor((axis.length - 1) * 0.8)];
    const to = await run(`(() => {
      const point = new DOMPoint(${target.x}, ${target.y}).matrixTransform(document.getElementById('map').getScreenCTM());
      return { x: point.x, y: point.y };
    })()`);
    const from = await handle();
    await input.move(from);
    await input.down(from);
    await input.move(to, 1);
    await wait(200);
    const preview = await handle();
    assert.ok(Math.hypot(preview.x - from.x, preview.y - from.y) > 10, 'locked railway hosts must allow endpoint preview movement');
    assert.deepEqual(await run('__ofmpInputDebug().featureNodes'), before, 'holding the pointer must not commit geometry');
    await shot('preview');
    await input.up(to);
    await wait(300);
    const after = await run('__ofmpInputDebug().featureNodes');
    assert.notDeepEqual(after.find(feature => feature.id === id).points, source.points);
    for (const railway of before.filter(feature => feature.category !== 'platform_area'))
      assert.deepEqual(after.find(feature => feature.id === railway.id), railway, `railway ${railway.id} moved`);
    assert.ok(Math.hypot((await handle()).x - preview.x, (await handle()).y - preview.y) < 3, 'commit must match the visible preview');
    await shot('committed');
    await input.keyDown('Control'); await input.key('z'); await input.keyUp('Control'); await wait(250);
    assert.deepEqual(await run('__ofmpInputDebug().featureNodes'), before);
    await input.keyDown('Control'); await input.keyDown('Shift'); await input.key('z');
    await input.keyUp('Shift'); await input.keyUp('Control'); await wait(250);
    assert.deepEqual(await run('__ofmpInputDebug().featureNodes'), after);
    assert.equal(errors.length, 0, errors.join('\n'));
    await shot('redone');
    await fs.writeFile(path.join(output, 'results.json'), JSON.stringify({ passed: true, from, preview, to, errors }, null, 2));
    console.log('PLATFORM_LOCKED_UI_PASS', output);
    clearTimeout(timeout); app.exit(0);
  } catch (error) {
    console.error(error, errors);
    await shot('failure').catch(() => {});
    clearTimeout(timeout); app.exit(1);
  }
}));
require('../../electron/main.cjs');
