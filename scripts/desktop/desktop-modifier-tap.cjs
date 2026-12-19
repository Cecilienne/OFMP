const projectRoot = require("../helpers/project-root.cjs");
const { app } = require('electron');
const path = require('node:path');
app.setPath('userData', path.join(projectRoot, ".desktop-test", 'modifier-tap-' + Date.now()));
const timer = setTimeout(() => { console.error('Modifier tap timed out'); app.exit(1); }, 30000);
app.on('browser-window-created', (_, win) => {
  win.webContents.once('did-finish-load', async () => {
    try {
      const result = await win.webContents.executeJavaScript(`(async () => {
        const { createProject, addFeature } = await import(new URL('src/editor/model/model.js', location.href));
        const project = createProject();
        project.extent = { width: 600, height: 400 };
        addFeature(project, 'street', [{ x: 100, y: 200 }, { x: 500, y: 200 }]);
        const file = new File([JSON.stringify(project)], 'modifier-tap.ofmp', { type: 'application/json' });
        await document.getElementById('fileOpen').onchange({ target: { files: [file], value: '' } });
        const map = document.getElementById('map');
        const rect = map.getBoundingClientRect();
        const [x, y, w, h] = map.getAttribute('viewBox').split(/\\s+/).map(Number);
        const clientX = rect.left + (300 - x) / w * rect.width;
        const clientY = rect.top + (200 - y) / h * rect.height;
        map.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX, clientY }));
        const key = (type, name, ctrlKey, shiftKey = false) =>
          map.dispatchEvent(new KeyboardEvent(type,
            { key: name, bubbles: true, ctrlKey, shiftKey }));
        const revision = () => window.__ofmpMemoryDebug().revision;
        const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        const before = revision();
        key('keydown', 'Control', true);
        await wait(270);
        key('keyup', 'Control', false);
        if (revision() !== before) throw Error('Holding Ctrl alone inserted a node');
        key('keydown', 'Control', true);
        document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 2 }));
        key('keyup', 'Control', false);
        if (revision() !== before) throw Error('Ctrl plus pointer selection inserted a node');
        key('keydown', 'Control', true);
        key('keyup', 'Control', false);
        if (revision() <= before) throw Error('A short standalone Ctrl tap did not insert a node');
        const afterTap = revision();
        key('keydown', 'Control', true);
        key('keydown', 'Shift', true, true);
        key('keyup', 'Control', false, true);
        key('keyup', 'Shift', false);
        if (revision() !== afterTap) throw Error('Ctrl+Shift triggered a standalone modifier action');
        const spiral = document.querySelector('[data-engineering-guide="spiral"]');
        if (getComputedStyle(spiral).backgroundColor !== 'rgb(40, 115, 171)')
          throw Error('The spiral tool button is not blue');
        return { longHoldIgnored: true, pointerActionIgnored: true,
          shortTapInserted: true, combinationIgnored: true, blueSpiralButton: true };
      })()`);
      console.log('DESKTOP_MODIFIER_TAP_PASS', JSON.stringify(result));
      clearTimeout(timer); app.exit(0);
    } catch (error) { console.error(error); clearTimeout(timer); app.exit(1); }
  });
});
require("../../electron/main.cjs");
