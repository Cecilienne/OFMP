const projectRoot = require("../helpers/project-root.cjs");
// Render two same-level bridge crossings with opposite explicit local orders.
// The screenshot and pixel checks catch the historical failure where one
// crossing silently changed the other because a whole feature was ordered.
const { app } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

const output = path.join(projectRoot, "scripts", '../.desktop-test/local-overlap-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timeout = setTimeout(() => app.exit(1), 120000);

app.on('browser-window-created', (_, window) => {
  window.webContents.once('did-finish-load', async () => {
    const webContents = window.webContents;
    const run = (code) => webContents.executeJavaScript(code);
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    try {
      await fs.mkdir(output, { recursive: true });
      await wait(350);
      const result = await run(`(async () => {
        const { createProject, addFeature } = await import('./src/editor/model/model.js');
        const { setLineOverlap } = await import('./src/editor/model/line-overlaps.js');
        const { crossingLocations } = await import('./src/editor/model/crossing-location.js');
        const { drawing } = await import('./src/editor/render/render.js');
        const p = createProject();
        p.name = '局部遮挡关系测试';
        p.extent = { width: 800, height: 500 };
        p.extensions.display = { lodEnabled: false };
        const bridge = (color, widthM) => ({
          structure: 'bridge', level: 1, style: { widthM, color }, properties: { oneway: '' },
        });
        const main = addFeature(p, 'primary', [{ x: 25, y: 250 }, { x: 775, y: 250 }], bridge('#e75050', 40));
        const crossing = addFeature(p, 'secondary', [
          { x: 170, y: 55 }, { x: 170, y: 430 }, { x: 630, y: 430 }, { x: 630, y: 55 },
        ], bridge('#397ad6', 32));
        const locations = crossingLocations(p, main, crossing);
        const west = locations.find((q) => q.x < 400);
        const east = locations.find((q) => q.x > 400);
        setLineOverlap(p, main.id, crossing.id, false, west);
        setLineOverlap(p, crossing.id, main.id, false, east);
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500" viewBox="0 0 800 500">' +
          drawing(p, { scale: 1, labels: false, references: false }) + '</svg>';
        const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
        try {
          const image = new Image();
          image.src = url;
          await image.decode();
          const canvas = document.createElement('canvas');
          canvas.width = 800;
          canvas.height = 500;
          const context = canvas.getContext('2d');
          context.drawImage(image, 0, 0);
          const pixel = (x, y) => [...context.getImageData(x, y, 1, 1).data];
          return {
            project: p,
            svg,
            west: pixel(170, 250),
            east: pixel(630, 250),
            nearbyWest: pixel(170, 290),
            nearbyEast: pixel(630, 290),
          };
        } finally {
          URL.revokeObjectURL(url);
        }
      })()`);
      // At the left crossing the red main road is above; at the right the blue
      // road is above. Their neighbouring, non-crossing sections stay blue.
      assert.ok(result.west[0] > result.west[2] * 1.3, 'west crossing must show the red road surface above');
      assert.ok(result.east[2] > result.east[0] * 1.3, 'east crossing must show the blue road surface above');
      assert.ok(
        result.nearbyWest[2] > result.nearbyWest[0] * 1.3,
        'local west decision may not hide the nearby blue bridge',
      );
      assert.ok(
        result.nearbyEast[2] > result.nearbyEast[0] * 1.3,
        'local east decision may not hide the nearby blue bridge',
      );
      await fs.writeFile(path.join(output, 'local-overlap.svg'), result.svg);
      await fs.writeFile(path.join(output, 'result.json'), JSON.stringify(result, null, 2));
      await run(`(async()=>{
        const source = ${JSON.stringify(JSON.stringify(result.project))};
        const transfer = new DataTransfer();
        transfer.items.add(new File([source], 'local-overlap.ofmp'));
        const input = document.getElementById('fileOpen');
        input.files = transfer.files;
        input.dispatchEvent(new Event('change'));
      })()`);
      await wait(550);
      window.setSize(1320, 880);
      await wait(180);
      await fs.writeFile(path.join(output, 'local-overlap.png'), (await webContents.capturePage()).toPNG());
      console.log('PASS independent local bridge overlap rendering', output);
      clearTimeout(timeout);
      app.exit(0);
    } catch (error) {
      console.error(error.stack);
      await fs.writeFile(path.join(output, 'failure.png'), (await webContents.capturePage()).toPNG());
      console.log(output);
      clearTimeout(timeout);
      app.exit(1);
    }
  });
});

require("../../electron/main.cjs");
