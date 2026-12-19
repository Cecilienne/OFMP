const projectRoot = require("../helpers/project-root.cjs");
// Regression evidence for the bug where clicking one locally stacked
// carriageway saved only the short display fragment around a crossing.  The
// two roads are drawn and selected through Chromium pointer/key events; DOM
// inspection merely finds the already-painted temporary fragment to click.
const { app, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

const output = path.join(projectRoot, ".desktop-test", 'local-overlap-selection-' + Date.now());
let savePath = null;
app.setPath('userData', path.join(output, 'profile'));
dialog.showSaveDialog = async () => ({ canceled: false, filePath: savePath });
const timeout = setTimeout(() => {
  console.error('Local-overlap selection regression timed out');
  app.exit(1);
}, 70000);

app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    const wait = (ms = 160) => new Promise((resolve) => setTimeout(resolve, ms));
    const evaluate = (source) => wc.executeJavaScript(source);
    const screen = (x, y) =>
      evaluate(`(() => {
        const point = new DOMPoint(${x}, ${y}).matrixTransform(document.getElementById('map').getScreenCTM());
        return { x: Math.round(point.x), y: Math.round(point.y) };
      })()`);
    const clickScreen = async (point, count = 1, modifiers = []) => {
      wc.sendInputEvent({ type: 'mouseMove', ...point, modifiers });
      wc.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: count, modifiers });
      wc.sendInputEvent({ type: 'mouseUp', ...point, button: 'left', clickCount: count, modifiers });
      await wait();
    };
    const click = (x, y, count = 1, modifiers = {}) =>
      screen(x, y).then((point) => clickScreen(point, count, modifiers));
    const doubleClick = async (x, y) => {
      await click(x, y);
      await click(x, y, 2);
    };
    const press = async (key) => {
      wc.sendInputEvent({ type: 'keyDown', keyCode: key });
      wc.sendInputEvent({ type: 'keyUp', keyCode: key });
      await wait();
    };
    const center = (selector) =>
      evaluate(`(() => {
        const element = document.querySelector(${JSON.stringify(selector)});
        if (!element) throw Error('Missing ' + ${JSON.stringify(selector)});
        const rect = element.getBoundingClientRect();
        return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) };
      })()`);
    const choose = async (id) => {
      const selector = `#layerList [data-category="${id}"] .layer-name`;
      await evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: 'center' })`);
      await wait();
      await clickScreen(await center(selector));
    };
    const draw = async (points) => {
      await press('Tab');
      for (const point of points.slice(0, -1)) await click(...point);
      await doubleClick(...points.at(-1));
    };
    const tool = (id) => center(`[data-tool="${id}"]`).then((point) => clickScreen(point));
    const setRoadWidth = async () => {
      const ok = await evaluate(`(() => {
        const input = document.querySelector('[data-smart-road="forwardWidth"]');
        if (!input) return false;
        input.focus();
        input.value = '12';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`);
      assert.ok(ok, 'the selected source road must expose road settings');
      await wait(260);
    };
    const screenshot = async (name) => fs.writeFile(path.join(output, name + '.png'), (await wc.capturePage()).toPNG());
    const save = async (name) => {
      savePath = path.join(output, name + '.ofmp');
      await clickScreen(await center('#save'));
      for (let attempt = 0; attempt < 50; attempt++) {
        try {
          return JSON.parse(await fs.readFile(savePath, 'utf8'));
        } catch {
          await wait(50);
        }
      }
      throw Error('Save did not create ' + savePath);
    };
    const fragmentPoint = () =>
      evaluate(`(() => {
        const candidates = [...document.querySelectorAll('[data-smart-child]')]
          .filter((element) => element.dataset.smartChild.includes(':crossing:'))
          .map((element) => ({ element, path: element.querySelector('path') }))
          .filter(({ path }) => path && path.getTotalLength() > 45)
          .sort((left, right) => right.path.getTotalLength() - left.path.getTotalLength());
        const entry = candidates[0];
        if (!entry) throw Error('No local crossing paint fragment was rendered');
        const local = entry.path.getPointAtLength(entry.path.getTotalLength() / 2);
        const p = new DOMPoint(local.x, local.y).matrixTransform(entry.path.getScreenCTM());
        return { x: Math.round(p.x), y: Math.round(p.y), id: entry.element.dataset.smartChild };
      })()`);
    try {
      await fs.mkdir(output, { recursive: true });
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
      await wait(450);
      await choose('primary');
      await draw([
        [110, 350],
        [500, 350],
        [890, 350],
      ]);
      await draw([
        [500, 80],
        [500, 350],
        [500, 630],
      ]);
      await tool('select');

      // Make both mapper-drawn source roads divided through their own public
      // road panels, then select both centre lines and use the normal Q
      // shortcut to create a local (not global) fill-order relation.
      await click(250, 350);
      await setRoadWidth();
      await click(500, 180);
      await setRoadWidth();
      await click(250, 350);
      await click(500, 180, 1, ['shift']);
      await press('Q');
      const before = await evaluate(`(() => ({
        fragments: document.querySelectorAll('[data-smart-child*="crossing"]').length,
        sourceSelection: document.getElementById('selectionBadge')?.textContent,
      }))()`);
      assert.ok(before.fragments > 0, 'Q must produce local overlap paint fragments');
      await screenshot('01-local-overlap-before-selecting-a-carriageway');

      // This is the critical user action: the click goes to a visible, short
      // overlap fragment, not to a generated object inserted by the script.
      const clicked = await fragmentPoint();
      await clickScreen(clicked);
      const directPanel = await evaluate(`(() => ({
        name: !!document.getElementById('featureName'),
        nodeEditor: !!document.getElementById('deleteNode'),
        smartPanel: !!document.querySelector('[data-smart-road="mode"]'),
      }))()`);
      assert.equal(directPanel.name, true, 'the clicked carriageway must enter normal object editing');
      assert.equal(directPanel.nodeEditor, true);
      assert.equal(directPanel.smartPanel, false);
      await screenshot('02-full-physical-carriageway-selected-from-a-local-fragment');

      const saved = await save('after-clicking-local-fragment');
      const detached = saved.features.find((feature) => feature.extensions?.detachedFrom?.runtime === 3);
      assert.ok(detached, 'the click must save an editable physical path');
      assert.ok(
        detached.nodes.length >= 3,
        'the saved path must retain the full carriageway vertices, not the two endpoints of a paint slice',
      );
      assert.equal(
        detached.extensions.detachedFrom.baseline?.length,
        detached.nodes.length,
        'the saved baseline must cover the same full path used by later node edits',
      );
      const points = detached.nodes.map((id) => saved.nodes[id]);
      const span = Math.hypot(points[0].x - points.at(-1).x, points[0].y - points.at(-1).y);
      assert.ok(span > 300, 'the saved editable carriageway must extend beyond the local crossing window');
      await fs.writeFile(
        path.join(output, 'evidence.json'),
        JSON.stringify(
          {
            before,
            clicked,
            directPanel,
            detached: { nodes: detached.nodes.length, source: detached.extensions.detachedFrom, span },
          },
          null,
          2,
        ),
      );
      console.log(output);
      clearTimeout(timeout);
      app.exit(0);
    } catch (error) {
      try {
        await screenshot('failure');
      } catch {}
      console.error(error.stack, output);
      clearTimeout(timeout);
      app.exit(1);
    }
  }),
);

require("../../electron/main.cjs");
