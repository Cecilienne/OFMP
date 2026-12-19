const projectRoot = require("../helpers/project-root.cjs");
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.join(projectRoot);
const output = path.join(root, '.desktop-test', 'road-width-' + Date.now());
app.commandLine.appendSwitch('disable-gpu');
app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.setPath('userData', path.join(output, 'profile'));
const timeout = setTimeout(() => app.exit(2), 120000);

app.whenReady().then(async () => {
  await fs.mkdir(output, { recursive: true });
  const { createProject, addFeature, validateProject } = await import("../../src/editor/model/model.js");
  const { builtInStylePreset, applyStyleBundle } = await import("../../src/editor/model/style-io.js");
  const { drawing } = await import("../../src/editor/render/render.js");
  const { roadWidth, roadEdgeWidth } = await import("../../src/editor/render/road-width.js");
  const { roadProfile, applyRoadProfile } = await import("../../src/smart-roads/model/profile.js");
  const win = new BrowserWindow({ show: false, useContentSize: true, width: 1200, height: 650, webPreferences: { sandbox: false } });
  const render = async (p, zoom, name, focus) => {
    const scale = 2 ** zoom / 156543.033928;
    const viewport = { x: focus.x - 600 / scale, y: focus.y - 325 / scale, w: 1200 / scale, h: 650 / scale };
    const markup = drawing(p, { scale, layoutScale: scale, viewport });
    const file = path.join(output, name + '.html');
    await fs.writeFile(file, `<body style="margin:0;overflow:hidden;background:#f2f0e7"><svg width="1200" height="650" viewBox="${viewport.x} ${viewport.y} ${viewport.w} ${viewport.h}">${markup}</svg></body>`);
    await win.loadFile(file);
    await win.webContents.executeJavaScript('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
    await new Promise(r=>setTimeout(r,250));
    const image = await win.webContents.capturePage();
    await fs.writeFile(path.join(output, name + '.png'), image.toPNG());
    return image;
  };
  const measurements = [];
  for (const zoom of [6, 8, 10, 12, 14, 15, 17]) {
    const scale = 2 ** zoom / 156543.033928;
    const p = createProject();
    p.extent = { width: 1200 / scale, height: 650 / scale };
    applyStyleBundle(p, builtInStylePreset(p, 'osm'), { replace: true });
    p.extensions.display.lodEnabled = false;
    const road = (id, y, width = 14) => addFeature(p, id, [{ x: 60 / scale, y }, { x: 1140 / scale, y }], { style: { widthM: width }, extensions: { smartRoad: { enabled: false } } });
    const single = road('primary', 100 / scale);
    road('primary', 210 / scale - 8.5); road('primary', 210 / scale + 8.5);
    road('secondary', 320 / scale); road('secondary_link', 380 / scale);
    const smart = road('primary', 510 / scale);
    applyRoadProfile(p, smart, { ...roadProfile(smart, 14), version: 2, enabled: true, mode: 'divided', forwardWidth: 7, backwardWidth: 7, medianWidth: 3 });
    const image = await render(p, zoom, '04-width-z' + zoom, { x: 600 / scale, y: 325 / scale });
    const bitmap = image.toBitmap(), size = image.getSize();
    // Count the actual raster envelope at a straight cross-section. Allow two
    // antialiasing pixels; test both touching and separated paths. A synthetic
    // merged road that gets the overview floor again fails this bound.
    const envelope = (row, radius) => {
      const x = 600, filled = [];
      for (let y = Math.max(0, Math.floor(row - radius)); y <= Math.min(size.height - 1, Math.ceil(row + radius)); y++) {
        const i = (y * size.width + x) * 4;
        if (Math.abs(bitmap[i] - 231) + Math.abs(bitmap[i + 1] - 240) + Math.abs(bitmap[i + 2] - 242) > 15) filled.push(y);
      }
      return filled.length ? filled.at(-1) - filled[0] + 1 : 0;
    };
    const fullWidth = (roadWidth(p, single, scale) + 2 * roadEdgeWidth(p, single, scale)) * scale;
    const separation = 17 * scale;
    const pixels = envelope(210, fullWidth + separation + 3);
    assert.ok(pixels <= fullWidth + separation + 2, `z${zoom}: two-path envelope ${pixels}px exceeds ${fullWidth + separation}px`);
    if (separation <= fullWidth) assert.ok(pixels <= 2 * fullWidth + 2, `merged roads are wider than their two source strokes at z${zoom}`);
    measurements.push({ zoom, singlePixels: envelope(100, fullWidth + 3), pairPixels: pixels, sourceWidth: fullWidth, centerSeparation: separation });
  }
  const saved = validateProject(JSON.parse(await fs.readFile(path.join(root, '.tmp-user-pinchen.ofmp'), 'utf8')));
  applyStyleBundle(saved, builtInStylePreset(saved, 'osm'), { replace: true });
  for (const zoom of [12, 14, 15, 17]) await render(saved, zoom, '04-pinchen-z' + zoom, { x: 14050, y: 11150 });
  await fs.writeFile(path.join(output, 'measurements.json'), JSON.stringify(measurements, null, 2));
  console.log('ROAD_WIDTH_VISUAL_PASS', output, JSON.stringify(measurements));
  win.destroy(); clearTimeout(timeout); app.exit(0);
}).catch(error => { console.error(error.stack); clearTimeout(timeout); app.exit(1); });
