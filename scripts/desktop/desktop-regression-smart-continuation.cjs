const projectRoot = require("../helpers/project-root.cjs");
// Human-input regression: extending a smart road must extend its one source
// path. The renderer then derives both physical directions from that same
// source rather than leaving an orphaned carriageway or a duplicate arm.
const { app, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

const output = path.join(projectRoot, ".desktop-test", 'smart-continuation-' + Date.now());
let savePath;
app.setPath('userData', path.join(output, 'profile'));
dialog.showSaveDialog = async () => ({ canceled: false, filePath: savePath });
const timeout = setTimeout(() => app.exit(1), 70000);

app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    const wait = (ms = 180) => new Promise((resolve) => setTimeout(resolve, ms));
    const evaluate = (source) => wc.executeJavaScript(source);
    const screen = (x, y) =>
      evaluate(`(() => {
        const p = new DOMPoint(${x}, ${y}).matrixTransform(document.getElementById('map').getScreenCTM());
        return { x: Math.round(p.x), y: Math.round(p.y) };
      })()`);
    const clickScreen = async (point, count = 1) => {
      wc.sendInputEvent({ type: 'mouseMove', ...point });
      wc.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: count });
      wc.sendInputEvent({ type: 'mouseUp', ...point, button: 'left', clickCount: count });
      await wait();
    };
    const click = (x, y, count = 1) => screen(x, y).then((point) => clickScreen(point, count));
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
        const e = document.querySelector(${JSON.stringify(selector)});
        if (!e) throw Error('Missing ' + ${JSON.stringify(selector)});
        const r = e.getBoundingClientRect();
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
      })()`);
    const shot = async (name) => fs.writeFile(path.join(output, name + '.png'), (await wc.capturePage()).toPNG());
    const choose = async (id) => {
      const selector = `#layerList [data-category="${id}"] .layer-name`;
      await evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: 'center' })`);
      await clickScreen(await center(selector));
    };
    const draw = async (points) => {
      await press('Tab');
      for (const point of points.slice(0, -1)) await click(...point);
      await doubleClick(...points.at(-1));
    };
    const save = async () => {
      savePath = path.join(output, 'continuation.ofmp');
      await clickScreen(await center('#save'));
      for (let i = 0; i < 40; i++) {
        try {
          return JSON.parse(await fs.readFile(savePath, 'utf8'));
        } catch {
          await wait(50);
        }
      }
      throw Error('Project was not saved');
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
      await wait(420);
      await choose('trunk');
      await evaluate("document.querySelector('[data-smart-road-enabled]')?.click()");
      await wait(160);
      await draw([
        [100, 360],
        [900, 360],
      ]);
      await choose('motorway');
      await draw([
        [500, 100],
        [500, 620],
      ]);
      // Keep the regression focused on the continuation preview itself. The
      // junction-template controls are optional and are not part of this
      // pointer sequence; requiring one here made the test stop before it
      // ever reached the continuation path.
      await shot('01-smart-road-before-continuing');

      // Select the source design centreline and invoke the normal Continue
      // command. All geometry below is produced from actual input events.
      await click(220, 360);
      // Continue is intentionally hover-based: move to the visible endpoint,
      // then press its configured Tab shortcut just as a mapper does.
      wc.sendInputEvent({ type: 'mouseMove', ...(await screen(900, 360)) });
      await wait();
      const endpointState = await evaluate(`({
        hovered: !!document.querySelector('[data-hover-endpoint]'),
        badge: document.getElementById('selectionBadge')?.textContent,
        tool: document.getElementById('map').dataset.tool,
        selectedNodes: document.querySelectorAll('[data-selected-node]').length,
      })`);
      await fs.writeFile(path.join(output, 'endpoint-state.json'), JSON.stringify(endpointState, null, 2));
      assert.equal(endpointState.hovered, true, 'the selected smart-road source endpoint must expose Continue');
      await press('Tab');
      const mode = await evaluate(`({ tool: document.getElementById('map').dataset.tool })`);
      assert.equal(mode.tool, 'line', 'Continue must enter line drawing mode');
      await click(920, 300);
      wc.sendInputEvent({ type: 'mouseMove', ...(await screen(960, 240)) });
      await wait();
      // Capture the live continuation preview before the second point is
      // committed. This is the visual check for the path/arrow layout that
      // used to diverge from the eventual saved geometry.
      await shot('02-continuation-preview');
      await doubleClick(960, 240);
      await shot('03-after-continuing');

      const saved = await save();
      const road = saved.features.find((feature) => feature.extensions?.smartRoad?.enabled);
      assert.ok(road, 'the source road remains a smart road');
      assert.equal(road.nodes.length, 4, 'the source receives each user-drawn continuation node once');
      const points = road.nodes.map((id) => saved.nodes[id]);
      assert.ok(Math.hypot(points.at(-2).x - 920, points.at(-2).y - 300) < 2, 'first continuation point is retained');
      // Native input coordinates are quantised by the desktop window's device
      // scale, so allow the same few-pixel conversion tolerance used by the
      // editor's human-input regressions.
      assert.ok(Math.hypot(points.at(-1).x - 960, points.at(-1).y - 240) < 5, 'second continuation point is retained');
      const bands = await evaluate(`(() => [...document.querySelectorAll('[data-smart-child]')]
        .map((e) => e.dataset.smartChild)
        .filter(Boolean))()`);
      assert.ok(bands.length >= 2, 'both physical directions remain derived after continuation');
      await fs.writeFile(
        path.join(output, 'evidence.json'),
        JSON.stringify({ mode, road: { id: road.id, nodes: points }, bands }, null, 2),
      );
      console.log(output);
      clearTimeout(timeout);
      app.exit(0);
    } catch (error) {
      try {
        await shot('failure');
      } catch {}
      console.error(error.stack, output);
      clearTimeout(timeout);
      app.exit(1);
    }
  }),
);

require("../../electron/main.cjs");
