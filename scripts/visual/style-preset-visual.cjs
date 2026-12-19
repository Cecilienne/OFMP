const projectRoot = require("../helpers/project-root.cjs");
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const root = path.join(projectRoot);
const output = path.join(root, '.desktop-test', 'style-presets-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const stop = setTimeout(() => app.exit(2), 60000);

async function main() {
  await fs.mkdir(output, { recursive: true });
  const [{ createProject, addFeature }, { builtInStylePreset, applyStyleBundle }, { drawing }] = await Promise.all([
    import("../../src/editor/model/model.js"), import("../../src/editor/model/style-io.js"), import("../../src/editor/render/render.js"),
  ]);
  const p = createProject();
  // Use a metre-sized fixture whose extent matches the OSM zoom scale.  The
  // old 12,000-unit fixture was rendered with earth-scale zoom factors inside
  // a fixed 12,000-unit viewBox, so a low-zoom stroke could occupy thousands
  // of screen pixels and make the screenshot misleading.
  // The fixture is intentionally compact.  At z16 the viewport is about
  // 2,900 map units wide; using a million-unit extent made every close
  // screenshot land on an empty tile and masked bridge/label regressions.
  p.extent = { width: 12000, height: 8000 };
  const pts = (...pairs) => pairs.map(([x, y]) => ({ x, y }));
  addFeature(p, 'park', pts([300, 300], [11600, 300], [11600, 2200], [300, 2200]));
  addFeature(p, 'water', pts([4200, 700], [7600, 700], [7600, 1800], [4200, 1800]));
  addFeature(p, 'building', pts([7000, 3000], [8500, 3000], [8500, 4300], [7000, 4300]));
  const ordinaryRoad = { extensions: { smartRoad: { enabled: false } } };
  addFeature(p, 'motorway', pts([200, 5200], [3500, 4400], [6200, 5200], [11800, 4000]), { ...ordinaryRoad, name: '高速公路' });
  addFeature(p, 'primary', pts([200, 6000], [4000, 6000], [11800, 6500]), { ...ordinaryRoad, name: '主干道' });
  const rail = addFeature(p, 'rail', pts([800, 900], [3500, 3000], [8000, 3000], [11200, 1800]), { name: '铁路' });
  rail.spans = [{ id: 'rail-bridge', kind: 'bridge', from: rail.nodes[1], to: rail.nodes[2], level: 1 }];
  const metro = addFeature(p, 'metro', pts([800, 7200], [4200, 5200], [8000, 7200], [11200, 5200]), { name: '地铁' });
  metro.spans = [{ id: 'metro-tunnel', kind: 'tunnel', from: metro.nodes[1], to: metro.nodes[2], level: -1 }];
  addFeature(p, 'river', pts([100, 2800], [3500, 2500], [7000, 2800], [11800, 2500]));
  addFeature(p, 'cafe', [{ x: 9200, y: 3400 }], { name: '咖啡馆' });
  addFeature(p, 'label_city', [{ x: 6000, y: 900 }], { name: '示例城市' });
  addFeature(p, 'label_neighbourhood', [{ x: 9000, y: 4700 }], { name: '社区' });
  const zoomScale = (z) => 2 ** z / 156543.033928;
  // Electron forwards launch flags such as --no-sandbox into process.argv on
  // Windows. Ignore those flags so the optional preset/zoom arguments remain
  // positional and the visual script does not mistake a runtime flag for a
  // style preset id.
  const scriptIndex = process.argv.findIndex((arg) => String(arg).endsWith('style-preset-visual.cjs'));
  const scriptArgs = process.argv
    .slice(scriptIndex >= 0 ? scriptIndex + 1 : 2)
    .filter((arg) => !String(arg).startsWith('--'));
  const selectedIds = scriptArgs[0] ? [scriptArgs[0]] : ['osm'];
  const selectedZooms = scriptArgs[1]
    ? [[Number(scriptArgs[1]), 'selected', scriptArgs[2] || 'roads']]
    : [[16, 'close-rail', 'rail'], [16, 'close-roads', 'roads'], [7, 'overview', 'overview']];
  for (const id of selectedIds) {
    applyStyleBundle(p, builtInStylePreset(p, id), { replace: true });
    // Reuse one hidden renderer window for all zooms of a preset. Destroying a
    // window and immediately creating another one can race Chromium's file
    // loader on Windows, which made the second screenshot fail with
    // ERR_FAILED even though the SVG file was valid.
    const win = new BrowserWindow({ show: false, width: 1200, height: 800, webPreferences: { sandbox: false } });
    for (const [zoom, tag, focusKind] of selectedZooms) {
      const scale = zoomScale(zoom);
      const viewportWidth = Math.min(p.extent.width, 1200 / scale),
        viewportHeight = Math.min(p.extent.height, 800 / scale),
        focus = zoom >= 14
          ? focusKind === 'roads'
            ? { x: p.extent.width * 0.5, y: p.extent.height * 0.65 }
            : focusKind === 'tunnel' ? { x: p.extent.width * 0.5, y: p.extent.height * 0.8 }
            : { x: p.extent.width * 0.5, y: p.extent.height * 0.375 }
          : { x: p.extent.width * 0.5, y: p.extent.height * 0.5 },
        viewport = {
          x: Math.max(0, Math.min(p.extent.width - viewportWidth, focus.x - viewportWidth / 2)),
          y: Math.max(0, Math.min(p.extent.height - viewportHeight, focus.y - viewportHeight / 2)),
          w: viewportWidth,
          h: viewportHeight,
        };
      const markup = drawing(p, { scale, layoutScale: scale, viewport, labels: true });
      const viewBox = `${viewport.x} ${viewport.y} ${viewport.w} ${viewport.h}`;
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800" viewBox="${viewBox}">${markup}</svg>`;
      const html = `<body style="margin:0;overflow:hidden;background:#ddd"><svg id="map" width="1200" height="800" viewBox="${viewBox}">${markup}</svg></body>`;
      const htmlPath = path.join(output, `${id}-${tag}.html`);
      await fs.writeFile(htmlPath, html);
      await win.loadFile(htmlPath);
      await new Promise((resolve) => setTimeout(resolve, 120));
      const image = await win.webContents.capturePage();
      await fs.writeFile(path.join(output, `${id}-${tag}.png`), image.toPNG());
      await fs.writeFile(path.join(output, `${id}-${tag}.svg`), svg);
      await fs.writeFile(path.join(output, `${id}-${tag}-road-rail.png`), image.crop({ x: 0, y: 80, width: 900, height: 470 }).toPNG());
      await fs.writeFile(path.join(output, `${id}-${tag}-labels.png`), image.crop({ x: 520, y: 0, width: 500, height: 360 }).toPNG());
    }
    win.destroy();
  }
  console.log('STYLE_PRESET_VISUAL_PASS', output);
  clearTimeout(stop);
  app.exit(0);
}
app.whenReady().then(main).catch((error) => { console.error(error?.stack || error); clearTimeout(stop); app.exit(1); });
