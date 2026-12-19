const projectRoot = require('../helpers/project-root.cjs');
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');

const output = path.join(projectRoot, '.desktop-test', `osm-text-layers-${Date.now()}`);
app.setPath('userData', path.join(output, 'profile'));
const stop = setTimeout(() => app.exit(2), 60000);

async function main() {
  await fs.mkdir(output, { recursive: true });
  const [{ createProject, addFeature }, { builtInStylePreset, applyStyleBundle }, { drawing }] = await Promise.all([
    import('../../src/editor/model/model.js'),
    import('../../src/editor/model/style-io.js'),
    import('../../src/editor/render/render.js'),
  ]);
  const p = createProject();
  p.extent = { width: 5000, height: 4000 };
  const rect = (x, y, w, h) => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
  const line = (x1, y1, x2, y2) => [{ x: x1, y: y1 }, { x: x2, y: y2 }];
  addFeature(p, 'park', rect(100, 100, 2200, 1200), { name: '城市中央公园' });
  addFeature(p, 'water', rect(2600, 100, 2000, 1200), { name: '示例湖泊' });
  addFeature(p, 'building', rect(100, 1700, 650, 420), { name: '普通建筑' });
  addFeature(p, 'building_office', rect(900, 1700, 650, 420), { name: '写字楼' });
  addFeature(p, 'building_train_station', rect(1700, 1700, 650, 420), { name: '铁路站房' });
  addFeature(p, 'airport_terminal', rect(2500, 1700, 650, 420), { name: '机场航站楼' });
  addFeature(p, 'building_university', rect(3300, 1700, 650, 420), { name: '大学教学楼' });
  addFeature(p, 'motorway', line(100, 2550, 4600, 2550), { name: '高速公路' });
  addFeature(p, 'secondary', line(100, 2850, 4600, 3050), { name: '次干道' });
  addFeature(p, 'rail', line(100, 3350, 4600, 3350), { name: '铁路干线' });
  addFeature(p, 'rail_station', [{ x: 1000, y: 3350 }], { name: '铁路车站' });
  addFeature(p, 'metro_station', [{ x: 2200, y: 3350 }], { name: '地铁车站' });
  addFeature(p, 'subway_entrance', [{ x: 2700, y: 3350 }], { name: '地铁入口', ref: 'M1' });
  addFeature(p, 'rail_halt', [{ x: 3400, y: 3350 }], { name: '铁路停靠点' });
  addFeature(p, 'tram_stop', [{ x: 4100, y: 3350 }], { name: '电车站' });
  addFeature(p, 'label_country', [{ x: 150, y: 360 }], { name: '国家名称' });
  addFeature(p, 'label_state', [{ x: 800, y: 650 }], { name: '省域名称' });
  addFeature(p, 'label_city', [{ x: 1700, y: 500 }], { name: '城市名称' });
  addFeature(p, 'label_town', [{ x: 2600, y: 700 }], { name: '城镇名称' });
  addFeature(p, 'label_village', [{ x: 3500, y: 500 }], { name: '村庄名称' });
  addFeature(p, 'label_suburb', [{ x: 4200, y: 800 }], { name: '城区名称' });
  addFeature(p, 'label_neighbourhood', [{ x: 4300, y: 1150 }], { name: '社区名称' });
  applyStyleBundle(p, builtInStylePreset(p, 'osm'), { replace: true });
  const zoomScale = z => 2 ** z / 156543.033928;
  const win = new BrowserWindow({ show: false, width: 1200, height: 800, webPreferences: { sandbox: false } });
  const shots = [
    [14, 'overview', { x: 0, y: 0 }],
    [16, 'buildings', { x: 2200, y: 1900 }],
    [12, 'stations', { x: 2200, y: 3350 }],
    [13, 'stations', { x: 2200, y: 3350 }],
    [14, 'stations', { x: 2200, y: 3350 }],
    [15, 'stations', { x: 2200, y: 3350 }],
    [16, 'stations', { x: 2200, y: 3350 }],
    [18, 'stations', { x: 2200, y: 3350 }],
  ];
  for (const [z, tag, focus] of shots) {
    const scale = zoomScale(z);
    const w = Math.min(p.extent.width, 1200 / scale), h = Math.min(p.extent.height, 800 / scale);
    const viewport = {
      x: Math.max(0, Math.min(p.extent.width - w, focus.x - w / 2)),
      y: Math.max(0, Math.min(p.extent.height - h, focus.y - h / 2)), w, h,
    };
    const markup = drawing(p, { scale, layoutScale: scale, viewport, labels: true });
    const viewBox = `${viewport.x} ${viewport.y} ${viewport.w} ${viewport.h}`;
    const htmlPath = path.join(output, `z${z}-${tag}.html`);
    await fs.writeFile(htmlPath, `<body style="margin:0;overflow:hidden;background:#f2f0e7"><svg width="1200" height="800" viewBox="${viewBox}">${markup}</svg></body>`);
    await win.loadFile(htmlPath);
    await new Promise(resolve => setTimeout(resolve, 120));
    const image = await win.webContents.capturePage();
    await fs.writeFile(path.join(output, `z${z}-${tag}.png`), image.toPNG());
    await fs.writeFile(path.join(output, `z${z}-${tag}.svg`), `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800" viewBox="${viewBox}">${markup}</svg>`);
  }
  win.destroy();
  console.log('OSM_TEXT_LAYER_VISUAL_PASS', output);
  clearTimeout(stop);
  app.exit(0);
}
app.whenReady().then(main).catch(error => { console.error(error?.stack || error); clearTimeout(stop); app.exit(1); });
