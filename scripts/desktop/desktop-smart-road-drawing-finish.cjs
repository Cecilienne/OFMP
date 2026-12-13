const assert = require('node:assert/strict');
const path = require('node:path');
const { app } = require('electron');
const root = require('../helpers/project-root.cjs');
const { createNativeInput } = require('../helpers/desktop-native-input.cjs');

app.setPath('userData', path.join(root, '.desktop-test', 'smart-road-drawing-finish-' + Date.now()));
const timeout = setTimeout(() => app.exit(2), 60000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents;
  const run = code => wc.executeJavaScript(code);
  const wait = (ms = 100) => new Promise(resolve => setTimeout(resolve, ms));
  try {
    win.setIgnoreMouseEvents(true);
    wc.focus();
    const input = await createNativeInput(wc);
    const at = (x, y) => run(`(() => {
      const point = new DOMPoint(${x}, ${y}).matrixTransform(map.getScreenCTM());
      return { x: point.x, y: point.y };
    })()`);
    const draw = async (category, finish) => {
      await run(`(async () => {
        const { createProject } = await import('./src/editor/model/model.js');
        const p = createProject();
        p.extent = { width: 600, height: 400 };
        p.defaults.secondary = { smartRoadEnabled: true };
        p.extensions.display.lodEnabled = false;
        await __ofmpLoadProjectForTest(p);
      })()`);
      const layer = await run(`(() => {
        const r = document.querySelector('.layer[data-category="${category}"] .layer-name').getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
      })()`);
      await input.click(layer);
      await input.key('Tab');
      assert.ok(['line', 'polygon'].includes(await run('__ofmpInputDebug().tool')));
      await input.click(await at(120, 170));
      if (category !== 'secondary') await input.click(await at(210, 290));
      const end = await at(370, 230);
      await input.click(end, { settle: 30 });
      if (finish === 'double-click') {
        const second = { x: end.x - 2, y: end.y + 1 };
        await input.click(second, { count: 2 });
      } else await input.key('Enter');
      await wait();
      const state = await run('__ofmpInputDebug()');
      assert.equal(state.tool, 'select');
      return state.featureNodes.map(({ category, smart, points }) => ({ category, smart, points }));
    };
    for (const category of ['secondary', 'park']) {
      const enter = await draw(category, 'enter');
      const doubleClick = await draw(category, 'double-click');
      assert.ok(enter.length);
      if (category === 'secondary') assert.ok(enter.some(feature => feature.smart));
      assert.deepEqual(doubleClick, enter, `${category} double-click must only commit the first click's endpoint`);
    }
    console.log('SMART_ROAD_DRAWING_FINISH_PASS');
    clearTimeout(timeout);
    app.exit(0);
  } catch (error) {
    console.error(error);
    clearTimeout(timeout);
    app.exit(1);
  }
}));
require('../../electron/main.cjs');
