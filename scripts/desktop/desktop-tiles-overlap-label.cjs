const projectRoot = require("../helpers/project-root.cjs");
// Human-input regression for local crossing order, source-tile rendering and
// centre-anchored place-name editing. Map objects are created only through
// Chromium mouse/keyboard events; script-side model APIs create only the blank
// document used to give the canvas a deterministic size.
const { app, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

const output = path.join(projectRoot, ".desktop-test", 'tiles-overlap-label-' + Date.now());
const savePath = path.join(output, 'human-session.ofmp');
app.setPath('userData', path.join(output, 'profile'));
dialog.showSaveDialog = async () => ({ canceled: false, filePath: savePath });
const timeout = setTimeout(() => app.exit(1), 90000);

app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    const wait = (ms = 170) => new Promise((resolve) => setTimeout(resolve, ms));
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
    const click = (x, y, count = 1, modifiers = []) =>
      screen(x, y).then((point) => clickScreen(point, count, modifiers));
    const rightClick = async (x, y) => {
      const point = await screen(x, y);
      wc.sendInputEvent({ type: 'mouseMove', ...point });
      wc.sendInputEvent({ type: 'mouseDown', ...point, button: 'right', clickCount: 1 });
      wc.sendInputEvent({ type: 'mouseUp', ...point, button: 'right', clickCount: 1 });
      await wait();
    };
    const doubleClick = async (x, y) => {
      await click(x, y);
      await click(x, y, 2);
    };
    const press = async (key) => {
      wc.sendInputEvent({ type: 'keyDown', keyCode: key });
      wc.sendInputEvent({ type: 'keyUp', keyCode: key });
      await wait();
    };
    const centre = (selector) =>
      evaluate(`(() => {
        const element = document.querySelector(${JSON.stringify(selector)});
        if (!element) throw Error('Missing ' + ${JSON.stringify(selector)});
        const box = element.getBoundingClientRect();
        return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
      })()`);
    const choose = async (category) => {
      const selector = `#layerList [data-category="${category}"] .layer-name`;
      await evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: 'center' })`);
      await wait();
      await clickScreen(await centre(selector));
    };
    const tool = (name) => centre(`[data-tool="${name}"]`).then((point) => clickScreen(point));
    const draw = async (points) => {
      await press('Tab');
      for (const point of points.slice(0, -1)) await click(...point);
      await doubleClick(...points.at(-1));
    };
    const selectPairAt = async (first, second, crossing) => {
      await tool('select');
      await click(850, 100);
      await click(...first);
      await click(...second, 1, ['shift']);
      const pointer = await screen(...crossing);
      wc.sendInputEvent({ type: 'mouseMove', ...pointer });
      await wait(80);
      // Q changes this concrete crossing to the flat state. The following
      // right-click edits that same nearest crossing and chooses the first
      // selected road as the upper fill.
      await press('Q');
      await rightClick(...crossing);
      const overlapMenu = [
        ...(await evaluate(
          `[...document.querySelectorAll('.popup-menu button span')].map((node) => node.textContent)`,
        )),
      ];
      assert.ok(overlapMenu.includes('遮挡关系'));
      await clickScreen(await centre('.popup-menu button'));
      const upper = await evaluate(`(() => {
        const buttons = [...document.querySelectorAll('.popup-menu button')];
        const button = buttons.find((item) => item.textContent.includes('位于上方'));
        if (!button) return null;
        const box = button.getBoundingClientRect();
        return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
      })()`);
      assert.ok(upper, 'crossing submenu must offer an explicit upper road');
      await clickScreen(upper);
    };
    const shot = async (name) => fs.writeFile(path.join(output, name + '.png'), (await wc.capturePage()).toPNG());
    try {
      await fs.mkdir(output, { recursive: true });
      await evaluate(`(async () => {
        const { createProject } = await import('./src/editor/model/model.js');
        const project = createProject();
        project.name = '交叉点与瓦片人工输入测试';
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
        [120, 350],
        [500, 350],
        [880, 350],
      ]);
      await draw([
        [500, 80],
        [500, 350],
        [500, 620],
      ]);
      await draw([
        [210, 120],
        [500, 350],
        [790, 580],
      ]);
      await selectPairAt([250, 350], [500, 180], [500, 350]);
      await selectPairAt([500, 180], [320, 210], [500, 350]);
      await shot('01-three-roads-local-order');

      await choose('label_suburb');
      await press('Tab');
      await click(735, 145);
      assert.equal(await evaluate(`!document.getElementById('mapLabelEditor').hidden`), true);
      await wc.insertText('中心地名');
      await press('Enter');
      await wait(250);
      await shot('02-centred-place-name-textbox');

      await clickScreen(await centre('#save'));
      for (let attempt = 0; attempt < 50; attempt++) {
        try {
          await fs.access(savePath);
          break;
        } catch {
          await wait(60);
        }
      }
      const saved = JSON.parse(await fs.readFile(savePath, 'utf8'));
      const relations = saved.extensions.lineOverlaps || [];
      assert.equal(relations.length, 2);
      assert.ok(
        relations.every((relation) => relation.crossing),
        'every Q decision must belong to one crossing',
      );
      const label = saved.features.find((feature) => feature.category === 'label_suburb');
      assert.equal(label.name, '中心地名');
      const visual = await evaluate(`(() => {
        const label = document.querySelector('#scene [data-label]');
        const pointMarker = ${JSON.stringify(label.id)} && document.querySelector('#scene [data-id="${label.id}"]');
        const masks = document.querySelectorAll('#scene mask[id^="road-edge-"]').length;
        return { labelX: +label.getAttribute('x'), labelY: +label.getAttribute('y'), pointMarker: !!pointMarker, masks };
      })()`);
      const anchor = saved.nodes[label.nodes[0]];
      assert.ok(Math.abs(visual.labelX - anchor.x) < 1e-7 && Math.abs(visual.labelY - anchor.y) < 1e-7);
      assert.equal(visual.pointMarker, false);
      assert.ok(visual.masks > 0);
      await fs.writeFile(
        path.join(output, 'evidence.json'),
        JSON.stringify({ relations, label, anchor, visual }, null, 2),
      );
      console.log('PASS human crossing order, tiled render and centred label', output);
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
