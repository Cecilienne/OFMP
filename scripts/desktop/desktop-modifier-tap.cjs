const assert = require('node:assert/strict');
const path = require('node:path');
const { app } = require('electron');
const projectRoot = require('../helpers/project-root.cjs');
const { createNativeInput } = require('../helpers/desktop-native-input.cjs');

app.setPath('userData', path.join(projectRoot, '.desktop-test', 'modifier-tap-' + Date.now()));
const timer = setTimeout(() => { console.error('Modifier tap timed out'); app.exit(1); }, 45000);
const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));

app.on('browser-window-created', (_, win) => {
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents;
    const run = script => wc.executeJavaScript(script);
    try {
      win.setIgnoreMouseEvents(true);
      wc.focus();
      const input = await createNativeInput(wc);
      await run(`(async () => {
        const { createProject, addFeature } = await import('./src/editor/model/model.js');
        const project = createProject();
        project.extent = { width: 600, height: 400 };
        project.extensions.display.tapInsertNodeKey = 'ctrl';
        addFeature(project, 'street', [100, 250, 500].map(x => ({ x, y: 200 })));
        await __ofmpLoadProjectForTest(project);
      })()`);
      const at = (x, y) => run(`(() => {
        const p = new DOMPoint(${x}, ${y}).matrixTransform(map.getScreenCTM());
        return { x: p.x, y: p.y };
      })()`);
      const state = () => run('window.__ofmpInputDebug()');
      const count = async () => (await state()).featureNodes[0].nodes;
      await input.click(await at(170, 200));
      await input.click(await at(250, 200));
      const initial = await state();
      assert.equal(initial.selected.length, 1);
      assert.equal(initial.nodeCount, 1);

      await input.move(await at(280, 212));
      await input.keyDown('Control');
      await wait(270);
      await input.keyUp('Control');
      assert.equal(await count(), 3, 'Holding Ctrl must not insert a node');
      await input.keyDown('Control');
      await input.keyDown('Shift');
      await input.keyUp('Shift');
      await input.keyUp('Control');
      assert.equal(await count(), 3, 'Ctrl+Shift must not trigger a standalone tap');
      await input.keyDown('Control');
      await input.click(await at(250, 200));
      await input.keyUp('Control');
      assert.equal(await count(), 3, 'Ctrl plus a pointer gesture must not trigger a standalone tap');
      await input.click(await at(250, 200));

      for (const [i, x] of [280, 320, 360, 400].entries()) {
        await input.move(await at(x, 210));
        await input.key('Control');
        const current = await state();
        assert.equal(current.featureNodes[0].nodes, 4 + i, 'Each Ctrl tap must insert exactly one node');
        assert.deepEqual(current.selected, initial.selected);
        assert.equal(current.nodeCount, 1);
      }

      // A real short tap can be queued behind work from the previous edit.
      // The DevTools events carry input timestamps even while paint is blocked.
      await input.move(await at(440, 210));
      await run(`window.addEventListener('keydown', () => {
        const until = performance.now() + 300;
        while (performance.now() < until) {}
      }, { once: true })`);
      const key = (type, modifiers) => wc.debugger.sendCommand('Input.dispatchKeyEvent', {
        type, modifiers, timestamp: Date.now() / 1000, key: 'Control', code: 'ControlLeft',
        windowsVirtualKeyCode: 17, nativeVirtualKeyCode: 17,
      });
      const down = key('keyDown', 2);
      await wait(35);
      await Promise.all([down, key('keyUp', 0)]);
      assert.equal(await count(), 8, 'A short tap queued behind a busy renderer must still insert a node');
      assert.equal(await run(
        `getComputedStyle(document.querySelector('[data-engineering-guide="spiral"]')).backgroundColor`,
      ), 'rgb(40, 115, 171)');

      console.log('DESKTOP_MODIFIER_TAP_PASS');
      clearTimeout(timer);
      app.exit(0);
    } catch (error) {
      console.error(error);
      clearTimeout(timer);
      app.exit(1);
    }
  });
});

require('../../electron/main.cjs');
