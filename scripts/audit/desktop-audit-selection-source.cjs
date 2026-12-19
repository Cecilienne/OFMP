const projectRoot = require("../helpers/project-root.cjs");
// Evidence for requirement 8 (whole smart road versus physical-path
// selection). Every map object in this check is drawn through Chromium
// pointer/keyboard input. DOM inspection is used only to locate an already
// painted lane and to record the result.
const { app, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

const output = path.join(projectRoot, ".desktop-test", 'audit-selection-source-' + Date.now());
let savePath = null;
app.setPath('userData', path.join(output, 'profile'));
dialog.showSaveDialog = async () => ({ canceled: false, filePath: savePath });
const timeout = setTimeout(() => {
  console.error('Selection/source audit timed out');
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
    const dragScreen = async (from, to) => {
      wc.sendInputEvent({ type: 'mouseMove', ...from });
      wc.sendInputEvent({ type: 'mouseDown', ...from, button: 'left', clickCount: 1 });
      await wait(80);
      wc.sendInputEvent({ type: 'mouseMove', ...to });
      await wait(100);
      wc.sendInputEvent({ type: 'mouseUp', ...to, button: 'left', clickCount: 1 });
      await wait(300);
    };
    const click = (x, y, count = 1) => screen(x, y).then((q) => clickScreen(q, count));
    const press = async (key) => {
      wc.sendInputEvent({ type: 'keyDown', keyCode: key });
      wc.sendInputEvent({ type: 'keyUp', keyCode: key });
      await wait();
    };
    const center = (selector) =>
      evaluate(`(() => {
        const e = document.querySelector(${JSON.stringify(selector)});
        if (!e) throw Error('Missing element: ' + ${JSON.stringify(selector)});
        const r = e.getBoundingClientRect();
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
      })()`);
    const doubleClick = async (x, y) => {
      await click(x, y);
      await click(x, y, 2);
    };
    const choose = async (id) => {
      const selector = `#layerList [data-category="${id}"] .layer-name`;
      await evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'center'})`);
      await wait();
      await clickScreen(await center(selector));
    };
    const draw = async (points) => {
      await press('Tab');
      for (const point of points.slice(0, -1)) await click(...point);
      await doubleClick(...points.at(-1));
    };
    const tool = (id) => center(`[data-tool="${id}"]`).then((q) => clickScreen(q));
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
    const physicalLaneAt = (x, y) =>
      evaluate(`(() => {
        const state = window.__ofmpSmartDebug({ x: ${x}, y: ${y} });
        const horizontal = state.bands.filter((band) => {
          const a = band.points[0], b = band.points.at(-1);
          return Math.abs(a.y - b.y) < 1 && Math.min(a.x, b.x) < ${x} && Math.max(a.x, b.x) > ${x};
        });
        const entry = horizontal.find((band) => band.band === 'forward') || horizontal[0];
        if (!entry) throw Error('No rendered physical lane found');
        const path = document.querySelector('[data-smart-child="' + entry.id + '"] path');
        if (!path) throw Error('No painted lane element');
        const local = path.getPointAtLength(path.getTotalLength() * 0.25);
        const p = new DOMPoint(local.x, local.y).matrixTransform(path.getScreenCTM());
        return { x: Math.round(p.x), y: Math.round(p.y), band: entry.band, id: entry.id };
      })()`);
    const setVisibleInput = async (selector, value) => {
      // This drives the public input/change handlers, rather than changing
      // project data or calling a model mutation.
      const ok = await evaluate(`(() => {
        const input = document.querySelector(${JSON.stringify(selector)});
        if (!input) return false;
        input.focus();
        input.value = ${JSON.stringify(String(value))};
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`);
      if (!ok) throw Error('Cannot find visible input ' + selector);
      await wait(300);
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
      await choose('primary');
      // Create a selected-node-versus-junction case with real road drawing.
      await draw([
        [100, 350],
        [500, 350],
        [900, 350],
      ]);
      await draw([
        [500, 90],
        [500, 350],
        [500, 640],
      ]);
      await tool('select');

      // A click on the unpainted design centreline, away from the junction,
      // must select the whole parent road and expose the road settings.
      await click(250, 350);
      const wholeBefore = await evaluate(`(() => ({
        category: document.getElementById('featureCategory')?.value,
        smartPanel: !!document.querySelector('[data-smart-road="mode"]'),
        componentForm: document.getElementById('featureName') === null && !!document.getElementById('featureWidth'),
      }))()`);
      assert.equal(wholeBefore.category, 'primary');
      assert.equal(wholeBefore.smartPanel, true);
      await screenshot('01-whole-smart-road-at-design-centre');

      // A user aims at visible asphalt. The test derives only its screen
      // coordinate, then sends a normal Chromium click to it.
      const physical = await physicalLaneAt(250, 350);
      await clickScreen(physical);
      const component = await evaluate(`(() => ({
        smartPanel: !!document.querySelector('[data-smart-road="mode"]'),
        width: document.getElementById('featureWidth')?.value,
        category: document.getElementById('featureCategory')?.value,
        badge: document.getElementById('selectionBadge')?.textContent,
        hasName: !!document.getElementById('featureName'),
        hasNodeEditor: !!document.getElementById('deleteNode'),
      }))()`);
      assert.equal(component.smartPanel, false, 'painted physical lane must not open whole-road controls');
      assert.equal(component.category, 'primary');
      assert.equal(component.hasName, true, 'the selected carriageway is a normal saved object, not a pseudo panel');
      assert.equal(component.hasNodeEditor, true, 'the normal node editor must be available on the selected path');
      await screenshot('02-physical-main-path-selected');

      // Drag the visible middle node through the same pointer route used by a
      // mapper. A component edit is not accepted merely because a properties
      // panel opened: its geometry must accept the normal node gesture.
      const node = await evaluate(`(() => {
        const nodes = [...document.querySelectorAll('[data-node]')].map((element) => {
          const r = element.getBoundingClientRect();
          return { id: element.dataset.node, x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
        });
        if (nodes.length < 3) throw Error('Physical path did not expose normal editable nodes');
        return nodes.sort((a, b) => a.x - b.x)[Math.floor(nodes.length / 2)];
      })()`);
      await dragScreen(node, { x: node.x, y: node.y + 44 });
      await screenshot('03-physical-path-node-moved');

      // Change the selected physical path using its ordinary visible style
      // field. It is now a saved carriageway which owns its source range;
      // the source generator must leave the same range empty.
      await setVisibleInput('#featureWidth', 13);
      await screenshot('04-physical-path-override');
      const afterComponentEdit = await save('after-component-edit');
      assert.equal(
        afterComponentEdit.features.length,
        3,
        'the clicked physical path must be persisted for node editing',
      );
      const source = afterComponentEdit.features.find(
        (f) => f.nodes.length === 3 && f.nodes.some((id) => afterComponentEdit.nodes[id]?.x < 150),
      );
      const detached = afterComponentEdit.features.find((f) => f.extensions?.detachedFrom?.runtime === 3);
      assert.equal(source?.extensions?.smartRoad?.enabled, true);
      assert.ok(detached, 'the clicked path owns a durable runtime-v3 source range');
      assert.equal(detached.style.widthM, 13);
      assert.equal(detached.extensions.detachedFrom.band, physical.band);
      assert.notEqual(
        afterComponentEdit.nodes[detached.nodes[1]].y,
        afterComponentEdit.nodes[source.nodes[1]].y,
        'dragging the component node must edit only its physical path, not the design centreline',
      );
      assert.equal(
        afterComponentEdit.features.some((f) => f.extensions?.smartPart),
        false,
      );

      // Returning to the road's design centre must clear the component
      // context and restore the full-road settings, while retaining the
      // independently editable physical carriageway.
      await click(250, 350);
      const wholeAfter = await evaluate(`(() => ({
        smartPanel: !!document.querySelector('[data-smart-road="mode"]'),
        hasFeatureName: !!document.getElementById('featureName'),
      }))()`);
      assert.equal(wholeAfter.smartPanel, true);
      assert.equal(wholeAfter.hasFeatureName, true);
      await screenshot('05-whole-road-restored-after-component-edit');

      // At the crossing the selected horizontal road has a source node. Its
      // node must win over the junction hit target.
      await click(500, 350);
      const nodeState = await evaluate(`(() => ({
        badge: document.getElementById('selectionBadge')?.textContent,
        junctionTemplates: document.querySelectorAll('[data-smart-template]').length,
      }))()`);
      assert.match(nodeState.badge || '', /节点/);
      assert.equal(nodeState.junctionTemplates, 0, 'selected node must win before junction selection');
      await screenshot('06-selected-node-priority-over-junction');

      // Reopen the saved user file and confirm that the editable physical
      // carriageway remains saved and no synthetic smartPart leaks into it.
      await evaluate(`(() => {
        const transfer = new DataTransfer();
        transfer.items.add(new File([${JSON.stringify(JSON.stringify(afterComponentEdit))}], 'saved.ofmp'));
        const input = document.getElementById('fileOpen');
        input.files = transfer.files;
        input.dispatchEvent(new Event('change'));
      })()`);
      await wait(600);
      await tool('select');
      await click(250, 350);
      const afterReopen = await save('after-reopen-and-selection');
      assert.equal(afterReopen.features.length, 3);
      assert.equal(
        afterReopen.features.some((f) => f.extensions?.smartPart),
        false,
      );
      assert.ok(afterReopen.features.some((f) => f.extensions?.detachedFrom?.runtime === 3));
      await screenshot('07-after-reopen-whole-road');

      // Conversion is explicit: open the visible “道路操作” disclosure, use
      // its button, and confirm that only ordinary editable paths are saved.
      const conversionSummary = await evaluate(`(() => {
        const button = [...document.querySelectorAll('button')].find((item) => item.textContent.trim() === '转为普通对象');
        const summary = button?.closest('details')?.querySelector('summary');
        if (!summary) throw Error('Missing convert-to-ordinary control');
        const r = summary.getBoundingClientRect();
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
      })()`);
      await clickScreen(conversionSummary);
      const conversionButton = await evaluate(`(() => {
        const button = [...document.querySelectorAll('button')].find((item) => item.textContent.trim() === '转为普通对象');
        const r = button?.getBoundingClientRect();
        if (!r || r.width < 1 || r.height < 1) throw Error('Convert button is not visible');
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
      })()`);
      await clickScreen(conversionButton);
      const converted = await save('after-convert-to-ordinary');
      assert.ok(converted.features.length > 2, 'conversion must materialize editable ordinary paths');
      // Only the selected horizontal smart road is converted. The untouched
      // vertical smart road must remain linked, so one remaining source is
      // expected rather than treating the whole project as converted.
      assert.equal(converted.features.filter((f) => f.extensions?.smartRoad?.enabled).length, 1);
      assert.equal(converted.features.filter((f) => !f.extensions?.smartRoad?.enabled).length, 2);
      assert.equal(
        converted.features.some((f) => f.extensions?.smartPart),
        false,
      );
      await screenshot('08-converted-to-ordinary-paths');
      await fs.writeFile(
        path.join(output, 'evidence.json'),
        JSON.stringify(
          { physical, wholeBefore, component, wholeAfter, nodeState, convertedFeatureCount: converted.features.length },
          null,
          2,
        ),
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
