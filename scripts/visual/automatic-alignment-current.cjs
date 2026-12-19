const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises'), path = require('node:path');
const output = path.resolve('.desktop-test/automatic-alignment');
app.setPath('userData', path.join(output, 'visual-profile'));
app.whenReady().then(async () => {
  try {
    const rows = process.argv.includes('--all')
      ? (await Promise.all((await fs.readdir(output)).filter((f) => f.endsWith('.json')).map(async (f) => JSON.parse(await fs.readFile(path.join(output, f), 'utf8'))))).filter((r) => r.source && r.result && r.worst)
      : JSON.parse(await fs.readFile(path.join(output, 'results.json'), 'utf8'));
    const win = new BrowserWindow({ width: 1700, height: 1100, show: false, webPreferences: { offscreen: true, backgroundThrottling: false } });
    const points = (ps) => ps.map((p) => `${p.x},${p.y}`).join(' ');
    const { sampleAlignment } = await import(require('node:url').pathToFileURL(path.resolve('src/editor/geometry/alignment/alignment.js')).href);
    for (const row of rows.filter((r) => r.result)) {
      const all = [...row.source, ...row.result.points], xs = all.map((p) => p.x), ys = all.map((p) => p.y);
      const x = Math.min(...xs), y = Math.min(...ys), w = Math.max(...xs) - x, h = Math.max(...ys) - y;
      const pad = Math.max(w, h) * 0.04 + 3;
      const size = Math.max(120, row.options.minimumRadius * 0.8, row.sourceError.max * 4);
      const artwork = `<polyline points="${points(row.source)}" fill="none" stroke="#a4a6ab" stroke-width="5" vector-effect="non-scaling-stroke"/>` +
        row.result.pieces.map((p) => `<polyline points="${points(sampleAlignment({ pieces: [p] }))}" fill="none" stroke="${p.type === 'line' ? '#176bd1' : p.type === 'arc' ? '#c33378' : '#00a576'}" stroke-width="2.3" vector-effect="non-scaling-stroke"/>`).join('');
      const html = `<html><meta charset="utf-8"><style>body{margin:0;background:#fff;font:17px Arial;color:#263238;height:100vh;overflow:hidden}header{padding:14px;height:82px;box-sizing:border-box}main{display:grid;grid-template-columns:62% 38%;height:calc(100vh - 82px)}svg{width:100%;height:100%;min-height:0;border:1px solid #ddd;box-sizing:border-box}</style><header>${row.name} — ${row.result.curves} arcs; ${Math.round(row.ms)} ms; source node RMS ${row.sourceError.rms.toFixed(2)} m / max ${row.sourceError.max.toFixed(2)} m<br>Gray: sketch; blue: tangent; pink: circle; green: Euler spiral. Right: largest source-node departure.</header><main><svg viewBox="${x - pad} ${y - pad} ${w + pad * 2} ${h + pad * 2}">${artwork}</svg><svg viewBox="${row.worst.x - size / 2} ${row.worst.y - size / 2} ${size} ${size}">${artwork}</svg></main></html>`;
      const file = path.join(output, row.name + '.html');
      await fs.writeFile(file, html);
      await win.loadFile(file);
      await win.webContents.executeJavaScript('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
      await fs.writeFile(path.join(output, row.name + '.png'), (await win.webContents.capturePage()).toPNG());
    }
    app.exit(0);
  } catch (error) { console.error(error); app.exit(1); }
});
