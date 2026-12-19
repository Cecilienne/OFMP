const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const root = require('../helpers/project-root.cjs');
const output = path.join(root, '.desktop-test/platform-complex');
app.setPath('userData', path.join(output, 'profile'));
app.commandLine.appendSwitch('force-device-scale-factor', '1');
const timer = setTimeout(() => app.exit(2), 120000);
app.whenReady().then(async () => {
  const { drawing } = await import('../../src/editor/render/render.js');
  const scenes = JSON.parse(await fs.readFile(path.join(output, 'scenes.json'), 'utf8'));
  const win = new BrowserWindow({ width: 1500, height: 850, useContentSize: true, show: false });
  for (const { name, project, feature } of scenes) {
    const real = name.startsWith('saved-');
    const points = real ? project.features.find(f => f.id === feature).nodes.map(id => project.nodes[id])
      : project.features.filter(f => f.geometry === 'line').flatMap(f => f.nodes.map(id => project.nodes[id]));
    const minX = Math.min(...points.map(p => p.x)), maxX = Math.max(...points.map(p => p.x));
    const minY = Math.min(...points.map(p => p.y)), maxY = Math.max(...points.map(p => p.y));
    const w = Math.max(maxX - minX + 70, (maxY - minY + 70) * 1500 / 820);
    const h = w * 820 / 1500;
    const viewport = { x: (minX + maxX - w) / 2, y: (minY + maxY - h) / 2, w, h };
    const scale = 1500 / w;
    const markup = drawing(project, { scale, layoutScale: scale, viewport, labels: false, references: false });
    const file = path.join(output, `${name}.html`);
    await fs.writeFile(file, `<body style="margin:0;background:#f2f0e9;font:18px sans-serif"><div style="height:30px">${name}</div><svg width="1500" height="820" viewBox="${viewport.x} ${viewport.y} ${w} ${h}">${markup}</svg></body>`);
    await win.loadFile(file);
    await win.webContents.executeJavaScript('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
    await fs.writeFile(path.join(output, `${name}.png`), (await win.webContents.capturePage()).toPNG());
  }
  win.destroy();
  console.log('PLATFORM_COMPLEX_VISUAL', scenes.length, output);
  clearTimeout(timer); app.exit(0);
}).catch(error => { console.error(error); clearTimeout(timer); app.exit(1); });
