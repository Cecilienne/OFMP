const projectRoot = require("../helpers/project-root.cjs");
const { app } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
app.setPath('userData', path.join(projectRoot, ".desktop-test", 'overview-pan-' + Date.now()));
const samplePath = process.argv.find((arg) => arg.endsWith('.ofmp'));
const sample = samplePath ? fs.readFileSync(path.resolve(samplePath), 'utf8') : null;
const timer = setTimeout(() => { console.error('Overview pan timed out'); app.exit(1); }, 30000);
app.on('browser-window-created', (_, win) => {
  win.webContents.once('did-finish-load', async () => {
    try {
      const result = await win.webContents.executeJavaScript(`(async () => {
        if (${sample ? 'true' : 'false'}) {
          const file = new File([${JSON.stringify(sample || '')}], 'performance.ofmp', { type: 'application/json' });
          await document.getElementById('fileOpen').onchange({ target: { files: [file], value: '' } });
        }
        const map = document.getElementById('map');
        const scene = document.getElementById('scene');
        const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const original = scene.firstElementChild;
        const before = map.getAttribute('viewBox');
        const start = performance.now();
        map.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true,
          deltaMode: 0, deltaX: 12, deltaY: 8 }));
        const smallPanMs = performance.now() - start;
        await frame();
        if (map.getAttribute('viewBox') === before) throw Error('Trackpad pan did not move the view');
        if (scene.firstElementChild !== original) throw Error('Small pan rebuilt the vector scene');
        const boundaryStart = performance.now();
        map.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true,
          deltaMode: 0, deltaX: 500, deltaY: 100 }));
        const boundaryPanMs = performance.now() - boundaryStart;
        await frame();
        if (scene.firstElementChild === original) throw Error('Pan beyond buffer did not refresh geometry');
        return { reusedSmallPan: true, refreshedAtBoundary: true,
          zoom: document.getElementById('zoomLabel')?.textContent,
          smallPanMs: Math.round(smallPanMs), boundaryPanMs: Math.round(boundaryPanMs) };
      })()`);
      console.log('DESKTOP_OVERVIEW_PAN_PASS', JSON.stringify(result));
      clearTimeout(timer); app.exit(0);
    } catch (error) { console.error(error); clearTimeout(timer); app.exit(1); }
  });
});
require("../../electron/main.cjs");
