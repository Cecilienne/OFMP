const projectRoot = require("../helpers/project-root.cjs");
const { app, BaseWindow, ipcMain } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const output = path.join(projectRoot, "scripts", '../.desktop-test/resume-' + Date.now());
const profile = path.join(output, 'profile');
fs.mkdirSync(profile, { recursive: true });
const file = path.join(output, 'last.ofmp');
fs.writeFileSync(
  file,
  JSON.stringify({
    format: 'ofmp',
    schemaVersion: 5,
    id: 'resume-test',
    name: '上次打开的地图',
    extent: { width: 1000, height: 1000 },
    coordinateSystem: { type: 'local', unit: 'm' },
    nodes: { a: { x: 100, y: 100 }, b: { x: 200, y: 200 } },
    features: [
      {
        id: 'road',
        category: 'street',
        geometry: 'line',
        nodes: ['a', 'b'],
        name: '',
        level: 0,
        style: {},
        properties: {},
      },
    ],
    references: [],
    relations: [],
    styles: {},
    defaults: {},
    extensions: {},
  }),
);
fs.writeFileSync(
  path.join(profile, 'recent-files.json'),
  JSON.stringify({ seen: true, files: [{ path: file, name: '上次打开的地图', time: Date.now() }] }),
);
app.setPath('userData', profile);
let releaseStartup;
const startupGate = new Promise(resolve => { releaseStartup = resolve; });
const handle = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, listener) => handle(channel, channel === 'startup-state' ? async (...args) => {
  await startupGate;
  return listener(...args);
} : listener);
const timer = setTimeout(() => app.exit(1), 15000);
app.on('browser-window-created', (_, win) => {
  win.webContents.once('did-finish-load', async () => {
    const js = (s) => win.webContents.executeJavaScript(s);
    win.webContents.setBackgroundThrottling(false);
    try {
      const splash = BaseWindow.getAllWindows().find(window => window.id !== win.id);
      assert.ok(splash, 'startup has a separate splash window');
      const splashContents = splash.contentView.children[0].webContents;
      const splashJS = code => splashContents.executeJavaScript(code);
      for (let i = 0; i < 60 && !await splashJS("!!document.querySelector('.start-choices')"); i++)
        await new Promise(resolve => setTimeout(resolve, 50));
      const welcome = await splashJS(`(async () => {
        const panel = document.querySelector('.start-screen');
        const images = [...panel.querySelectorAll('.welcome-slides img')];
        await Promise.all(images.map(image => image.decode()));
        return {
          choicesHidden: getComputedStyle(panel.querySelector('.start-choices')).visibility === 'hidden',
          closeHidden: getComputedStyle(panel.querySelector('.welcome-close')).visibility === 'hidden',
          progressVisible: getComputedStyle(panel.querySelector('.welcome-progress')).display !== 'none',
          croppedSizes: images.map(image => [image.naturalWidth, image.naturalHeight]),
          delays: images.map(image => getComputedStyle(image).animationDelay),
          recentUI: !!panel.querySelector('.recent-files'),
        };
      })()`);
      assert.deepEqual(welcome, {
        choicesHidden: true, closeHidden: true, progressVisible: true, croppedSizes: Array.from({ length: 3 }, () => [1120, 740]),
        delays: ['-0.7s', '6.3s', '13.3s'], recentUI: false,
      });
      assert.equal(win.isVisible(), false, 'the editor is hidden while reading the map');
      assert.equal(splash.isVisible(), true, 'the independent splash shows loading');
      const order = [];
      splash.once('closed', () => order.push('closed splash'));
      win.once('show', () => order.push('opened editor'));
      fs.writeFileSync(path.join(output, 'loading.png'), (await splashContents.capturePage()).toPNG());
      releaseStartup();
      for (let i = 0; i < 60; i++) {
        if (
          await js(
            "document.getElementById('projectName').value==='上次打开的地图' && !document.querySelector('.start-screen')",
          )
        )
          break;
        await new Promise((r) => setTimeout(r, 100));
      }
      assert.equal(await js("document.getElementById('projectName').value"), '上次打开的地图');
      assert.equal(await js("!!document.querySelector('.start-screen')"), false);
      assert.deepEqual(order, ['closed splash', 'opened editor']);
      assert.equal(await js(`(async () => {
        const store = await import('./src/editor/ui/name-library-store.js');
        await store.nameLibrary.ready;
        return !!window.PlaceNameGeneratorModule?.PlaceNameGenerator &&
          !!window.LatinPlaceNameGeneratorModule?.LatinPlaceNameGenerator &&
          !!window.PlaceNameData && !!window.LatinPlaceData;
      })()`), true);
      assert.ok(win.getBounds().width >= 1000);
      const recent = await js('window.desktop.recentFiles()');
      assert.equal(recent[0].path, file);
      assert.equal(await js("document.getElementById('count').textContent"), '1 个对象');
      console.log('PASS: startup shows loading, prepares name dictionaries, then reveals the last map');
      console.log(output);
      clearTimeout(timer);
      app.exit(0);
    } catch (error) {
      console.error(error.stack, output);
      clearTimeout(timer);
      app.exit(1);
    }
  });
});
require("../../electron/main.cjs");
