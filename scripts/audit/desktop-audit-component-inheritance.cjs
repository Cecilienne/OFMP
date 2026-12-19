const projectRoot = require("../helpers/project-root.cjs");
// Requirement 3: draw through the visible UI, pull out one physical
// carriageway, move its node, then change the whole smart-road section. The
// geometry must stay local while an unedited presentation field follows the
// parent setting.
const { app, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

const output = path.join(projectRoot, ".desktop-test", 'audit-component-inheritance-' + Date.now());
let savePath = null;
app.setPath('userData', path.join(output, 'profile'));
dialog.showSaveDialog = async () => ({ canceled: false, filePath: savePath });
const timeout = setTimeout(() => {
  console.error('Component inheritance audit timed out');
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
    const clickScreen = async (point, count = 1) => {
      wc.sendInputEvent({ type: 'mouseMove', ...point });
      wc.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: count });
      wc.sendInputEvent({ type: 'mouseUp', ...point, button: 'left', clickCount: count });
      await wait();
    };
    const click = (x, y, count = 1) => screen(x, y).then((q) => clickScreen(q, count));
    const drag = async (from, to) => {
      wc.sendInputEvent({ type: 'mouseMove', ...from });
      wc.sendInputEvent({ type: 'mouseDown', ...from, button: 'left', clickCount: 1 });
      await wait(80);
      wc.sendInputEvent({ type: 'mouseMove', ...to });
      await wait(100);
      wc.sendInputEvent({ type: 'mouseUp', ...to, button: 'left', clickCount: 1 });
      await wait(320);
    };
    const center = (selector) =>
      evaluate(`(() => {
        const element = document.querySelector(${JSON.stringify(selector)});
        if (!element) throw Error('Missing element: ' + ${JSON.stringify(selector)});
        const r = element.getBoundingClientRect();
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
      })()`);
    const press = async (key) => {
      wc.sendInputEvent({ type: 'keyDown', keyCode: key });
      wc.sendInputEvent({ type: 'keyUp', keyCode: key });
      await wait();
    };
    const screenshot = async (name) => fs.writeFile(path.join(output, name + '.png'), (await wc.capturePage()).toPNG());
    const setInput = async (selector, value) => {
      const ok = await evaluate(`(() => {
        const input = document.querySelector(${JSON.stringify(selector)});
        if (!input) return false;
        input.focus();
        input.value = ${JSON.stringify(String(value))};
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`);
      if (!ok) throw Error('Missing editable input ' + selector);
      await wait(400);
    };
    const save = async (name) => {
      savePath = path.join(output, name + '.ofmp');
      await clickScreen(await center('#save'));
      for (let count = 0; count < 60; count++) {
        try {
          return JSON.parse(await fs.readFile(savePath, 'utf8'));
        } catch {
          await wait(50);
        }
      }
      throw Error('Save did not create ' + savePath);
    };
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
      await wait(500);
      const categoryButton = '#layerList [data-category="primary"] .layer-name';
      await evaluate(`document.querySelector(${JSON.stringify(categoryButton)}).scrollIntoView({block:'center'})`);
      await clickScreen(await center(categoryButton));
      await press('Tab');
      await click(100, 350);
      await click(500, 350);
      await click(900, 350, 1);
      await click(900, 350, 2);
      await clickScreen(await center('[data-tool="select"]'));

      const lane = await evaluate(`(() => {
        const state = window.__ofmpSmartDebug({ x: 250, y: 350 });
        const entry = state.bands.find((band) => band.band === 'forward');
        const path = entry && document.querySelector('[data-smart-child="' + entry.id + '"] path');
        if (!path) throw Error('No visible forward carriageway');
        // Avoid the source road's middle construction node: selected source
        // nodes intentionally take priority over any neighbouring carriageway.
        const point = path.getPointAtLength(path.getTotalLength() * 0.25);
        const q = new DOMPoint(point.x, point.y).matrixTransform(path.getScreenCTM());
        return { x: Math.round(q.x), y: Math.round(q.y) };
      })()`);
      const hit = await evaluate(`(() => {
        const element = document.elementFromPoint(${lane.x}, ${lane.y});
        return {
          tag: element?.tagName,
          smartChild: element?.closest?.('[data-smart-child]')?.dataset.smartChild || null,
          id: element?.closest?.('[data-id]')?.dataset.id || null,
        };
      })()`);
      assert.ok(hit.smartChild, 'the calculated physical-lane point must hit its painted smart child');
      await clickScreen(lane);
      assert.equal(
        await evaluate(`!!document.getElementById('deleteNode')`),
        true,
        'the physical carriageway must expose the ordinary node editor',
      );
      assert.equal(
        await evaluate(`!!document.querySelector('[data-smart-road="mode"]')`),
        false,
        'a direct lane click must not leave the whole-road panel active',
      );
      const node = await evaluate(`(() => {
        const nodes = [...document.querySelectorAll('[data-node]')].map((element) => {
          const r = element.getBoundingClientRect();
          return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
        }).sort((a, b) => a.x - b.x);
        if (nodes.length < 3) throw Error('No selected carriageway nodes');
        return nodes[1];
      })()`);
      await drag(node, { x: node.x, y: node.y + 44 });
      await screenshot('01-local-geometry-node-moved');

      // Return to the design centreline and change the whole-road forward
      // width. No direct child style control is touched before this point.
      await click(250, 350);
      assert.equal(await evaluate(`!!document.querySelector('[data-smart-road="mode"]')`), true);
      await setInput('[data-smart-road="forwardWidth"]', 15);
      await screenshot('02-whole-road-width-propagated');
      const saved = await save('component-inherits-parent');
      const source = saved.features.find((feature) => feature.extensions?.smartRoad?.enabled);
      const part = saved.features.find((feature) => feature.extensions?.detachedFrom?.runtime === 3);
      assert.ok(source && part);
      assert.equal(part.style.widthM, 15, 'the physical part inherited the whole-road width');
      assert.notEqual(
        saved.nodes[part.nodes[1]].y,
        saved.nodes[source.nodes[1]].y,
        'the moved geometry remained local',
      );
      await fs.writeFile(
        path.join(output, 'evidence.json'),
        JSON.stringify({ source: source.id, part: part.id }, null, 2),
      );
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
