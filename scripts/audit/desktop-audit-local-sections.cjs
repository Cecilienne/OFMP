const projectRoot = require("../helpers/project-root.cjs");
// A single actual-UI workflow for requirements 10, 11, 12 and 47–51.
// It enables a frontage road, removes a middle interval by clicking its two
// endpoints on the canvas, saves/reopens, then restores that interval through
// the visible road settings.  No feature is injected through model APIs.
const { app, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

const output = path.join(projectRoot, ".desktop-test", 'audit-local-sections-' + Date.now());
let savePath = null;
app.setPath('userData', path.join(output, 'profile'));
dialog.showSaveDialog = async () => ({ canceled: false, filePath: savePath });
const timeout = setTimeout(() => {
  console.error('Local-section audit timed out');
  app.exit(1);
}, 60000);

app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    const wait = (ms = 200) => new Promise((resolve) => setTimeout(resolve, ms));
    const evaluate = (code) => wc.executeJavaScript(code);
    const screen = (x, y) =>
      evaluate(`(() => {
        const q = new DOMPoint(${x}, ${y}).matrixTransform(document.getElementById('map').getScreenCTM());
        return { x: Math.round(q.x), y: Math.round(q.y) };
      })()`);
    const clickScreen = async (point, count = 1) => {
      wc.sendInputEvent({ type: 'mouseMove', ...point });
      wc.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: count });
      wc.sendInputEvent({ type: 'mouseUp', ...point, button: 'left', clickCount: count });
      await wait();
    };
    const click = (x, y, count = 1) => screen(x, y).then((point) => clickScreen(point, count));
    const press = async (key) => {
      wc.sendInputEvent({ type: 'keyDown', keyCode: key });
      wc.sendInputEvent({ type: 'keyUp', keyCode: key });
      await wait();
    };
    const centre = (selector) =>
      evaluate(`(() => {
        const e = document.querySelector(${JSON.stringify(selector)});
        if (!e) throw Error('Missing element: ' + ${JSON.stringify(selector)});
        const r = e.getBoundingClientRect();
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
      })()`);
    const visibleButton = (label) =>
      evaluate(`(() => {
        const b = [...document.querySelectorAll('button')].find((button) => button.textContent.trim() === ${JSON.stringify(label)});
        if (!b) throw Error('Missing button: ' + ${JSON.stringify(label)});
        b.scrollIntoView({ block: 'center' });
        const r = b.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) throw Error('Hidden button: ' + ${JSON.stringify(label)});
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
      })()`);
    const openOperations = async () => {
      const point = await evaluate(`(() => {
        const b = [...document.querySelectorAll('button')].find((button) => button.textContent.trim() === '清除辅路区段');
        const summary = b?.closest('details')?.querySelector('summary');
        if (!summary) throw Error('Road operations disclosure is unavailable');
        const r = summary.getBoundingClientRect();
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
      })()`);
      await clickScreen(point);
    };
    const setControl = async (key, value) => {
      const ok = await evaluate(`(() => {
        const input = document.querySelector('[data-smart-road="${key}"]');
        if (!input) return false;
        if (input.type === 'checkbox') input.checked = ${JSON.stringify(Boolean(value))};
        else input.value = ${JSON.stringify(String(value))};
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`);
      if (!ok) throw Error('Missing visible road control: ' + key);
      await wait(280);
    };
    const screenshot = (name) =>
      wc.capturePage().then((image) => fs.writeFile(path.join(output, name + '.png'), image.toPNG()));
    const save = async (name) => {
      savePath = path.join(output, name + '.ofmp');
      await clickScreen(await centre('#save'));
      for (let index = 0; index < 40; index++) {
        try {
          return JSON.parse(await fs.readFile(savePath, 'utf8'));
        } catch {
          await wait(50);
        }
      }
      throw Error('Save timeout');
    };
    try {
      await fs.mkdir(output, { recursive: true });
      await evaluate(`(async () => {
        const { createProject } = await import('./src/editor/model/model.js');
        const p = createProject();
        p.extent = { width: 1000, height: 700 };
        p.extensions.display = { lodEnabled: false };
        const transfer = new DataTransfer();
        transfer.items.add(new File([JSON.stringify(p)], 'blank.ofmp'));
        const input = document.getElementById('fileOpen');
        input.files = transfer.files;
        input.dispatchEvent(new Event('change'));
      })()`);
      await wait(500);
      const primary = '#layerList [data-category="primary"] .layer-name';
      await evaluate(`document.querySelector(${JSON.stringify(primary)}).scrollIntoView({ block: 'center' })`);
      await clickScreen(await centre(primary));
      await press('Tab');
      await click(90, 350);
      await click(500, 350);
      await click(910, 350);
      await click(910, 350, 2);
      await clickScreen(await centre('[data-tool="select"]'));
      await click(500, 350);
      await setControl('sideLeft', true);
      await setControl('sideRight', true);
      await screenshot('01-frontages-enabled');

      // The visible “清除辅路区段” action enters a two-click canvas mode.
      await openOperations();
      await clickScreen(await visibleButton('清除辅路区段'));
      await click(330, 350);
      await click(670, 350);
      const removed = await save('after-frontage-interval-removal');
      const road = removed.features[0];
      const [section] = road.extensions.smartRoadSections || [];
      assert.equal(section?.side, 'both');
      assert.equal(section?.enabled, false);
      // Pointer coordinates map through the fitted canvas, so the persisted
      // fractions reflect the actual clicked positions instead of nominal
      // 0.30/0.70 constants.
      assert.ok(Math.abs(section.from - 0.3) < 0.02 && Math.abs(section.to - 0.7) < 0.02);
      await screenshot('02-frontage-interval-removed');

      // Persist/reopen before restoration: only the source-road interval is
      // saved; no frontage child is written as a map feature.
      await evaluate(`(() => {
        const transfer = new DataTransfer();
        transfer.items.add(new File([${JSON.stringify(JSON.stringify(removed))}], 'sections.ofmp'));
        const input = document.getElementById('fileOpen');
        input.files = transfer.files;
        input.dispatchEvent(new Event('change'));
      })()`);
      await wait(500);
      await clickScreen(await centre('[data-tool="select"]'));
      await click(500, 350);
      await openOperations();
      await clickScreen(await visibleButton('清除辅路区段'));
      const restored = await save('after-frontage-restore');
      assert.equal(restored.features.length, 1);
      assert.equal(restored.features[0].extensions.smartRoadSections, undefined);
      await screenshot('03-frontage-interval-restored');
      await fs.writeFile(path.join(output, 'evidence.json'), JSON.stringify({ removed, restored }, null, 2));
      console.log(output);
      clearTimeout(timeout);
      app.exit(0);
    } catch (error) {
      console.error(error.stack);
      await fs.writeFile(path.join(output, 'failure.png'), (await wc.capturePage()).toPNG());
      clearTimeout(timeout);
      app.exit(1);
    }
  }),
);

require("../../electron/main.cjs");
