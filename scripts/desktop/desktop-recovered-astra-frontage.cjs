const projectRoot = require("../helpers/project-root.cjs");
// This runs the recovered Astra smart-road snapshot, not the current source.
// Every road and frontage-section action below is sent as Chromium input so
// the resulting image represents the actual historical editor interaction.
const { app, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

const recoveredRoot = path.join(projectRoot, ".recovered-astra-arc-connector");
const output = path.join(projectRoot, ".desktop-test", 'recovered-astra-frontage-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
dialog.showSaveDialog = async () => ({ canceled: true });
const timeout = setTimeout(() => {
  console.error('Recovered Astra frontage demonstration timed out');
  app.exit(1);
}, 70000);

app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    const wait = (ms = 180) => new Promise((resolve) => setTimeout(resolve, ms));
    const evaluate = (source) => wc.executeJavaScript(source);
    const screen = (x, y) =>
      evaluate(`(() => {
        const q = new DOMPoint(${x}, ${y}).matrixTransform(document.getElementById('map').getScreenCTM());
        return { x: Math.round(q.x), y: Math.round(q.y) };
      })()`);
    const center = (selector) =>
      evaluate(`(() => {
        const e = document.querySelector(${JSON.stringify(selector)});
        if (!e) throw Error('Missing ' + ${JSON.stringify(selector)});
        const r = e.getBoundingClientRect();
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
      })()`);
    const clickScreen = async (point, count = 1) => {
      wc.sendInputEvent({ type: 'mouseMove', ...point });
      wc.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: count });
      wc.sendInputEvent({ type: 'mouseUp', ...point, button: 'left', clickCount: count });
      await wait();
    };
    const click = (x, y, count = 1) => screen(x, y).then((q) => clickScreen(q, count));
    const press = async (key) => {
      wc.sendInputEvent({ type: 'keyDown', keyCode: key });
      wc.sendInputEvent({ type: 'keyUp', keyCode: key });
      await wait();
    };
    const screenshot = async (name) => fs.writeFile(path.join(output, name + '.png'), (await wc.capturePage()).toPNG());
    const setControl = async (key, value) => {
      const ok = await evaluate(`(() => {
        const control = document.querySelector('[data-smart-road=${JSON.stringify(key)}]');
        if (!control) return false;
        if (control.type === 'checkbox') control.checked = ${JSON.stringify(!!value)};
        else control.value = ${JSON.stringify(String(value))};
        control.dispatchEvent(new Event('input', { bubbles: true }));
        control.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`);
      assert.ok(ok, 'missing smart-road control ' + key);
      await wait(420);
    };
    try {
      await fs.mkdir(output, { recursive: true });
      // Loading a blank map does not create a map object. The road itself is
      // then constructed entirely through Tab/click/double-click input.
      await evaluate(`(async () => {
        const { createProject } = await import('./src/editor/model/model.js');
        const project = createProject();
        project.extent = { width: 1000, height: 700 };
        project.extensions.display = { lodEnabled: false };
        const transfer = new DataTransfer();
        transfer.items.add(new File([JSON.stringify(project)], 'blank.ofmp'));
        const input = document.getElementById('fileOpen');
        input.files = transfer.files;
        input.dispatchEvent(new Event('change'));
      })()`);
      await wait(520);
      const categoryButton = '#layerList [data-category="primary"] .layer-name';
      await evaluate(`document.querySelector(${JSON.stringify(categoryButton)}).scrollIntoView({ block: 'center' })`);
      await clickScreen(await center(categoryButton));
      await press('Tab');
      await click(90, 350);
      await click(500, 350);
      await click(910, 350);
      await click(910, 350, 2);
      await clickScreen(await center('[data-tool="select"]'));
      await click(260, 350);

      // Create the same basic corridor a mapper would make: divided primary
      // road with one frontage road. The controls are exercised through their
      // public input/change handlers.
      await setControl('mode', 'divided');
      await setControl('sideRight', true);
      await setControl('sideWidth', 7);
      await setControl('sideGap', 6);
      await screenshot('01-frontage-before-removal');

      const rangeButton = await evaluate(`(() => {
        const button = document.querySelector('button[data-side-range="false"]');
        const detail = button?.closest('details');
        if (!button || !detail) throw Error('Missing remove-frontage-range button');
        detail.open = true;
        const r = button.getBoundingClientRect();
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
      })()`);
      await clickScreen(rangeButton);
      // The historical side-range interaction takes its two endpoints from
      // the selected design centreline.
      await click(340, 350);
      await click(680, 350);
      await wait(650);
      await screenshot('02-removed-frontage-with-arc-access');
      // Inspect the connector at a mapper's working scale instead of relying
      // on the overview symbol, where a 7 m frontage and its merge can lie
      // within only a few pixels.
      const focus = await screen(510, 350);
      for (let index = 0; index < 3; index++) {
        wc.sendInputEvent({ type: 'mouseWheel', ...focus, deltaX: 0, deltaY: 120 });
        await wait(180);
      }
      await screenshot('03-arc-access-zoomed');
      const evidence = await evaluate(`(() => {
        const state = window.__ofmpSmartDebug({ x: 500, y: 350 });
        return {
          autoRampCount: state?.autoRamps?.length || 0,
          bands: state?.bands?.map((band) => ({ id: band.id, band: band.band, points: band.points.length })) || [],
          paintedChildren: [...document.querySelectorAll('[data-smart-child]')].map((item) => item.dataset.smartChild),
        };
      })()`);
      await fs.writeFile(path.join(output, 'evidence.json'), JSON.stringify(evidence, null, 2));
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

require(path.join(recoveredRoot, 'electron', 'main.cjs'));
