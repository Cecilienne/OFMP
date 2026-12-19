const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises'), path = require('node:path');
const root = require('../helpers/project-root.cjs');
const output = path.join(root, '.desktop-test/turnout-relaxed');
app.setPath('userData', path.join(output, 'profile'));
const timer = setTimeout(() => app.exit(2), 90000);
app.whenReady().then(async () => {
  const { drawing } = await import('../../src/editor/render/render.js');
  const scenes = JSON.parse(await fs.readFile(path.join(output, 'scenes.json'), 'utf8'));
  const win = new BrowserWindow({ width: 1400, height: 700, useContentSize: true, show: false });
  for (const scene of scenes) {
    const { name, project, focus, result } = scene;
    const minX = Math.min(...focus.map(p => p.x)), maxX = Math.max(...focus.map(p => p.x));
    const minY = Math.min(...focus.map(p => p.y)), maxY = Math.max(...focus.map(p => p.y));
    const w = Math.max(maxX - minX + 35, (maxY - minY + 35) * 1400 / 660), h = w * 660 / 1400;
    const viewport = { x: (minX + maxX - w) / 2, y: (minY + maxY - h) / 2, w, h };
    const scale = 1400 / w;
    const markup = drawing(project, { scale, layoutScale: scale, viewport, labels: false, references: false });
    const overlay = `<path d="${focus.map((p,i) => `${i ? 'L' : 'M'}${p.x},${p.y}`).join(' ')}" fill="none" stroke="#d33938" stroke-width="${2 / scale}"/>`;
    const file = path.join(output, name + '.html');
    await fs.writeFile(file, `<body style="margin:0;background:#f2f0e9;font:17px sans-serif"><div style="height:40px">${name} | requested R${result.radius} | L=${result.length.toFixed(1)}m | arc R=${result.radii.map(r=>r.toFixed(0)).join(', ')}m</div><svg width="1400" height="660" viewBox="${viewport.x} ${viewport.y} ${w} ${h}">${markup}${overlay}</svg></body>`);
    await win.loadFile(file);
    await win.webContents.executeJavaScript('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
    await fs.writeFile(path.join(output, name + '.png'), (await win.webContents.capturePage()).toPNG());
  }
  win.destroy(); clearTimeout(timer); app.exit(0);
}).catch(error => { console.error(error); clearTimeout(timer); app.exit(1); });
