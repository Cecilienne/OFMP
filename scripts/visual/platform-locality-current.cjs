const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises'), path = require('node:path');
const root = require('../helpers/project-root.cjs'), output = path.join(root, '.desktop-test/platform-locality');
app.setPath('userData', path.join(output, 'visual-profile'));
app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.whenReady().then(async () => {
  const { drawing } = await import('../../src/editor/render/render.js');
  const { measuredPath, pathHit } = await import('../../src/editor/geometry/alignment/turnout.js');
  const before = JSON.parse(await fs.readFile(path.join(output, 'before.json')));
  const fixed = JSON.parse(await fs.readFile(path.join(output, 'fixed.json')));
  const created = JSON.parse(await fs.readFile(path.join(output, 'create-fixed.json')));
  const reported = JSON.parse(await fs.readFile(path.resolve(root, '../OFMP-work/platform-nov18-remote/2.json')));
  const ids = new Set(before.features.map(feature => feature.id));
  reported.features = reported.features.filter(feature => ids.has(feature.id));
  const id = before.extensions.stationReexecution.platformEdit.id;
  const host = fixed.features.find(f => f.id === id).extensions.railwayPlatform.tracks[0];
  const track = project => project.features.find(f => f.id === host).nodes.map(n => project.nodes[n]);
  const oldPath = measuredPath(track(before));
  const center = fixed.features.find(f => f.id === id).extensions.railwayPlatform.center;
  const focus = center[Math.floor(center.length / 2)];
  const remote = track(reported).filter(q => Math.hypot(q.x - focus.x, q.y - focus.y) > 1500)
    .reduce((best, point) => { const d = pathHit(oldPath, point).d; return d > best.d ? { ...point, d } : best; }, { d: -1 });
  const win = new BrowserWindow({ width: 1000, height: 900, useContentSize: true, show: false });
  for (const [name, project, point, width] of [
    ['station-before', before, focus, 550], ['station-fixed', fixed, focus, 550],
    ['station-created', created, focus, 550],
    ['remote-before', before, remote, 220], ['remote-reported', reported, remote, 220], ['remote-fixed', fixed, remote, 220],
  ]) {
    const viewport = { x: point.x - width / 2, y: point.y - width * .85 / 2, w: width, h: width * .85 };
    const scale = 1000 / width;
    let svg = drawing(project, { scale, layoutScale: scale, viewport, labels: false, references: false });
    // Overlay the original host to expose even small remote shifts.
    svg += `<path d="${track(before).map((q,i)=>`${i?'L':'M'}${q.x},${q.y}`).join('')}" fill="none" stroke="#ef5b63" stroke-opacity=".8" stroke-width="${1 / scale}"/>`;
    const file = path.join(output, name + '.html');
    await fs.writeFile(file, `<body style="margin:0;background:#f2f0e9;font:18px sans-serif"><div style="height:50px">${name} — red: original host</div><svg width="1000" height="850" viewBox="${viewport.x} ${viewport.y} ${viewport.w} ${viewport.h}">${svg}</svg></body>`);
    await win.loadFile(file); await win.webContents.executeJavaScript('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
    await fs.writeFile(path.join(output, name + '.png'), (await win.webContents.capturePage()).toPNG());
  }
  console.log('REMOTE_FOCUS', JSON.stringify(remote)); win.destroy(); app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
