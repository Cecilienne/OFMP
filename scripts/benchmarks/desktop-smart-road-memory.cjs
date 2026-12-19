const projectRoot = require("../helpers/project-root.cjs");
// Draw through Chromium input, turn that real path into a smart road through
// its public controls, then issue the fine-grained wheel events produced by a
// touchpad. This guards the renderer-memory failure that only appears after
// an ordinary road gains derived carriageways.
const { app } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createNativeInput } = require("../helpers/desktop-native-input.cjs");

const output = path.join(projectRoot, ".desktop-test", 'smart-road-memory-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timeout = setTimeout(() => {
  console.error('Smart-road memory audit timed out');
  app.exit(1);
}, 90000);

app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents;
    const input = await createNativeInput(wc);
    wc.setBackgroundThrottling(false);
    const errors = [];
    wc.on('console-message', (_, level, message) => {
      if (level >= 3) errors.push(message);
    });
    const wait = (ms = 100) => new Promise((resolve) => setTimeout(resolve, ms));
    const run = (source) => wc.executeJavaScript(source);
    const screen = (x, y) =>
      run(`(() => {
        const q = new DOMPoint(${x}, ${y}).matrixTransform(document.getElementById('map').getScreenCTM());
        return { x: Math.round(q.x), y: Math.round(q.y) };
      })()`);
    const clickScreen = async (point, count = 1) => {
      await input.click(point, { count });
    };
    const click = (x, y, count = 1) => screen(x, y).then((point) => clickScreen(point, count));
    const press = async (key) => {
      await input.key(key, { keyCode: key === 'Escape' ? 27 : key === 'Enter' ? 13 : 0 });
    };
    const center = (selector) =>
      run(`(() => {
        const element = document.querySelector(${JSON.stringify(selector)});
        if (!element) throw Error('Missing ' + ${JSON.stringify(selector)});
        const rect = element.getBoundingClientRect();
        return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) };
      })()`);
    const metrics = async () => ({
      app: app.getAppMetrics().map((item) => ({
        type: item.type,
        privateBytes: item.memory.privateBytes,
        workingSetSize: item.memory.workingSetSize,
      })),
      heap: await run(
        'performance.memory && ({ used: performance.memory.usedJSHeapSize, total: performance.memory.totalJSHeapSize })',
      ),
    });
    try {
      await fs.mkdir(output, { recursive: true });
      // This only opens a blank project. The road below is created by the
      // same pointer/keyboard route as a mapper uses.
      await run(`(async () => {
        const { createProject } = await import('./src/editor/model/model.js');
        const project = createProject();
        project.extent = { width: 1000, height: 700 };
        project.defaults.primary = { smartRoad: { enabled: true, mode: 'divided', forwardWidth: 7, backwardWidth: 7, medianWidth: 3 } };
        const transfer = new DataTransfer();
        transfer.items.add(new File([JSON.stringify(project)], 'blank.ofmp'));
        const input = document.getElementById('fileOpen');
        input.files = transfer.files;
        input.dispatchEvent(new Event('change'));
      })()`);
      await wait(500);
      win.setSize(1450, 900);
      win.focus();
      await wait(500);
      await run(
        `document.querySelector('[data-category="primary"]').click();document.querySelector('[data-tool=draw]').click();`,
      );
      await wait(150);
      const points = [
        { x: 120, y: 160 },
        { x: 350, y: 190 },
        { x: 650, y: 220 },
      ];
      for (const point of points.slice(0, -1)) await click(point.x, point.y);
      await click(points.at(-1).x, points.at(-1).y);
      await click(points.at(-1).x, points.at(-1).y, 2);
      await wait(350);
      assert.equal(
        await run(`document.querySelectorAll('#map [data-id]').length > 0`),
        true,
        'pointer drawing creates a road',
      );
      await clickScreen(await center('[data-tool="select"]'));
      await click(points[1].x, points[1].y);
      const smartInput = '[data-smart-road="forwardWidth"]';
      assert.ok(await run(`!!document.querySelector(${JSON.stringify(smartInput)})`), 'road settings must be visible');
      await run(`(() => {
        const input = document.querySelector(${JSON.stringify(smartInput)});
        input.value = '14';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
      await wait(500);
      assert.ok(
        await run('document.querySelectorAll("[data-smart-child]").length >= 2'),
        'the drawn road must become a smart road',
      );
      // Start another road through the same drawing operation and move the
      // pointer repeatedly. This exercises the translucent smart-road
      // preview rather than only the final map renderer.
      await run(
        `document.querySelector('[data-category="primary"]').click();document.querySelector('[data-tool=draw]').click()`,
      );
      await wait(150);
      await click(120, 180);
      const previewBefore = await metrics();
      for (let index = 0; index < 120; index++) {
        const point = await screen(150 + index * 5, 180 + Math.sin(index / 8) * 80);
        await input.move(point);
        await wait(18);
      }
      await wait(300);
      assert.ok(
        await run('!!document.querySelector("[data-smart-preview]")'),
        'drawing must retain the smart-road preview',
      );
      const previewAfter = await metrics();
      await press('Escape');
      const before = await metrics();
      const origin = await screen(500, 350);
      for (let index = 0; index < 90; index++) {
        await input.wheel(origin, index % 2 ? -1 : 1);
      }
      await wait(1800);
      const after = await metrics();
      const tab = after.app.find((item) => item.type === 'Tab');
      assert.ok(tab && tab.privateBytes < 260 * 1024, 'renderer memory must remain in the normal desktop range');
      assert.deepEqual(errors, []);
      await fs.writeFile(
        path.join(output, 'memory.json'),
        JSON.stringify({ previewBefore, previewAfter, before, after }, null, 2),
      );
      await fs.writeFile(path.join(output, 'screen.png'), (await wc.capturePage()).toPNG());
      console.log(JSON.stringify({ output, previewBefore, previewAfter, before, after }));
      clearTimeout(timeout);
      app.exit(0);
    } catch (error) {
      try {
        await fs.writeFile(path.join(output, 'failure.png'), (await wc.capturePage()).toPNG());
      } catch {}
      console.error(error, JSON.stringify({ output, errors }));
      clearTimeout(timeout);
      app.exit(1);
    }
  }),
);

require("../../electron/main.cjs");
