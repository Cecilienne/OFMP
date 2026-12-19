const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises'), path = require('node:path');
const root = require('../helpers/project-root.cjs');
const output = path.join(root, '.desktop-test/platform-conflict-chain');
app.setPath('userData', path.join(output, 'profile'));
app.commandLine.appendSwitch('force-device-scale-factor', '1');
const timeout = setTimeout(() => app.exit(2), 120000);
app.whenReady().then(async () => {
  const { drawing } = await import('../../src/editor/render/render.js');
  const before = JSON.parse(await fs.readFile(path.join(root, 'tests/fixtures/platform-current-nov18-conflict.json'), 'utf8'));
  const after = JSON.parse(await fs.readFile(path.join(output, 'after.json'), 'utf8'));
  const reported = JSON.parse(await fs.readFile(path.resolve(root, '../OFMP-work/platform-nov18-latest/reported.json'), 'utf8'));
  const preview = JSON.parse(await fs.readFile(path.join(output, 'preview.json'), 'utf8'));
  const platformId = before.extensions.stationReexecution.platformEdit.id;
  const host = 'aab96702-37f9-4230-8c59-8306582e6ee0';
  const otherIds = ['a4187ff9-b7f2-4059-a40d-7191f0f4126e', '919fecc1-83b8-4e84-be31-3d0dd30418de'];
  const focus = [before, reported, after].flatMap(p => p.features.filter(f => f.id === platformId || f.id === host).flatMap(f => f.nodes.map(id => p.nodes[id])));
  const minX = Math.min(...focus.map(p => p.x)), maxX = Math.max(...focus.map(p => p.x));
  const minY = Math.min(...focus.map(p => p.y)), maxY = Math.max(...focus.map(p => p.y));
  const width = 950, height = 1100;
  const w = Math.max(maxX - minX + 45, (maxY - minY + 45) * width / height), h = w * height / width;
  const viewport = { x: (minX + maxX - w) / 2, y: (minY + maxY - h) / 2, w, h };
  const scale = width / w, line = ps => ps.map((p, i) => `${i ? 'L' : 'M'}${p.x},${p.y}`).join('');
  const win = new BrowserWindow({ width, height: height + 48, useContentSize: true, show: false });
  const scenes = [];
  for (const [name, project] of [['before', before], ['reported', reported], ['fixed', after], ['preview', before]]) {
    // The app renderer provides the actual map. Thin coloured centre overlays
    // identify the edited host and the two rails that must remain unchanged.
    let markup = drawing(project, { scale, layoutScale: scale, viewport, labels: false, references: false });
    if (name === 'preview') {
      markup += `<path d="${line(preview.surface.points)}Z" fill="#598dd8" fill-opacity=".25" stroke="#2777b7" stroke-width="${1 / scale}"/>`;
      for (const change of preview.changes) markup += `<path d="${line(change.points)}" fill="none" stroke="#c83333" stroke-width="${1.8 / scale}"/>`;
    }
    for (const id of [host, ...otherIds]) {
      const f = project.features.find(f => f.id === id);
      markup += `<path d="${line(f.nodes.map(id => project.nodes[id]))}" fill="none" stroke="${id === host ? '#c83333' : '#168d80'}" stroke-width="${1.2 / scale}"/>`;
    }
    const html = `<body style="margin:0;background:#f2f0e9;font:16px sans-serif"><div style="height:48px;padding:0 14px;box-sizing:border-box;display:flex;align-items:center;gap:20px"><b>${name}</b><span style="color:#c83333">Edited host</span><span style="color:#168d80">Unrelated right-hand rails</span></div><svg width="${width}" height="${height}" viewBox="${viewport.x} ${viewport.y} ${w} ${h}">${markup}</svg></body>`;
    const file = path.join(output, `${name}.html`);
    await fs.writeFile(file, html); await win.loadFile(file);
    await win.webContents.executeJavaScript('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
    await fs.writeFile(path.join(output, `${name}.png`), (await win.webContents.capturePage()).toPNG());
    scenes.push({ name, html });
  }
  await fs.writeFile(path.join(output, 'comparison.html'), `<body style="margin:0;background:#ddd;display:flex;gap:12px">${scenes.filter(s => s.name !== 'preview').map(s => `<iframe style="border:0;width:${width}px;height:${height + 48}px" src="${s.name}.html"></iframe>`).join('')}</body>`);
  for (const name of ['island-before', 'island-fixed']) {
    const { project, focus } = JSON.parse(await fs.readFile(path.join(output, name + '.json'), 'utf8'));
    const x = Math.min(...focus.map(p => p.x)), x2 = Math.max(...focus.map(p => p.x));
    const y = Math.min(...focus.map(p => p.y)), y2 = Math.max(...focus.map(p => p.y));
    const w = Math.max(x2 - x + 80, (y2 - y + 80) * width / height), h = w * height / width;
    const viewport = { x: (x + x2 - w) / 2, y: (y + y2 - h) / 2, w, h }, scale = width / w;
    const markup = drawing(project, { scale, layoutScale: scale, viewport, labels: false, references: false });
    const file = path.join(output, name + '.html');
    await fs.writeFile(file, `<body style="margin:0;background:#f2f0e9;font:18px sans-serif"><div style="height:48px">${name}</div><svg width="${width}" height="${height}" viewBox="${viewport.x} ${viewport.y} ${w} ${h}">${markup}</svg></body>`);
    await win.loadFile(file);
    await win.webContents.executeJavaScript('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
    await fs.writeFile(path.join(output, name + '.png'), (await win.webContents.capturePage()).toPNG());
  }
  win.destroy(); clearTimeout(timeout); console.log('PLATFORM_CONFLICT_VISUAL', output); app.exit(0);
}).catch(e => { console.error(e); clearTimeout(timeout); app.exit(1); });
