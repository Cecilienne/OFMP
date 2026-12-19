const projectRoot = require("../helpers/project-root.cjs");
const { app } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const output = path.join(projectRoot, ".desktop-test", 'road-shortcuts-' + Date.now());
fs.mkdirSync(output, { recursive: true });
app.setPath('userData', path.join(output, 'profile'));
const timer = setTimeout(() => app.exit(1), 30000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents;
  const run = (script) => wc.executeJavaScript(script);
  const press = async (key) => {
    wc.sendInputEvent({ type: 'keyDown', keyCode: key });
    wc.sendInputEvent({ type: 'keyUp', keyCode: key });
    await new Promise((resolve) => setTimeout(resolve, 100));
  };
  try {
    await run("document.querySelector('[data-start=\"0\"]').click();document.querySelector('#projectSettingsApply').click()");
    await new Promise((resolve) => setTimeout(resolve, 300));
    await press('O');
    assert.equal(await run("document.querySelector('[data-road-tool=\"road-roundabout\"]').getAttribute('aria-pressed')"), 'true');
    await press('Escape');
    await press('L');
    assert.equal(await run("document.querySelector('[data-road-tool=\"road-connector\"]').getAttribute('aria-pressed')"), 'false');
    assert.match(await run("document.getElementById('toast').textContent"), /连接道至少需要两条单向路径/);
    await press('K');
    assert.equal(await run("document.querySelector('[data-road-tool=\"road-join\"]').getAttribute('aria-pressed')"), 'false');
    assert.match(await run("document.getElementById('toast').textContent"), /接入至少需要两条单向路径/);
    // The connector and join tools require a valid single-direction selection.
    // With none selected, the shortcut must route there and report their
    // validation rather than starting the old ramp tool.
    console.log('ROAD_SHORTCUTS_PASS', output);
    clearTimeout(timer);
    app.exit(0);
  } catch (error) {
    console.error(error);
    clearTimeout(timer);
    app.exit(1);
  }
}));
require("../../electron/main.cjs");
