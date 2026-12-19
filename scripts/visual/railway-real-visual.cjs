const { app, BrowserWindow } = require('electron'),
  fs = require('node:fs/promises'),
  path = require('node:path');
const root = path.resolve(__dirname, '../..'),
  file = process.env.OFMP_RAILWAY_AUDIT_OUTPUT || '.desktop-test/railway-current/railway-accepted.json',
  out = path.join(root, '.desktop-test/railway-current');
app.setPath('userData', path.join(out, 'visual-profile'));
app.whenReady().then(async () => {
  try {
    const rows = JSON.parse(await fs.readFile(path.join(root, file), 'utf8')).filter(
      (r) => !process.env.OFMP_RAILWAY_VISUAL_CASE || r.name.startsWith(process.env.OFMP_RAILWAY_VISUAL_CASE),
    );
    const win = new BrowserWindow({
      width: 1800,
      height: 1000,
      show: false,
      webPreferences: { backgroundThrottling: false, offscreen: true },
    });
    let frame;
    win.webContents.on('paint', (_event, _dirty, image) => { frame = image; });
    for (const row of rows) {
      const panels = ['original', 'jitter', 'sparse'].map((variant) => {
        const v = row.variants.find((v) => v.variant === variant && v.overview === 0);
        if (!v?.alignment) return `<section><h2>${variant}: ${v?.error || 'missing'}</h2></section>`;
        const all = [...row.source, ...v.alignment.points],
          xs = all.map((p) => p.x),
          ys = all.map((p) => p.y),
          bounds = (() => {
            if (!process.env.OFMP_RAILWAY_VISUAL_ZOOM) {
              const x = Math.min(...xs) - 30, y = Math.min(...ys) - 30;
              return [x, y, Math.max(...xs) - x + 30, Math.max(...ys) - y + 30];
            }
            const line = v.alignment.points;
            let worst = row.source[0], maximum = -1;
            for (const p of row.source) {
              let nearest = Infinity;
              for (let i = 1; i < line.length; i++) {
                const a = line[i - 1], b = line[i], dx = b.x - a.x, dy = b.y - a.y;
                const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
                nearest = Math.min(nearest, Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy));
              }
              if (nearest > maximum) { maximum = nearest; worst = p; }
            }
            const size = Math.max(100, row.params.minimumRadius * .3);
            return [worst.x - size / 2, worst.y - size / 2, size, size];
          })(),
          [x, y, w, h] = bounds,
          points = (ps) => ps.map((p) => `${p.x},${p.y}`).join(' ');
        const error = v.sourceNodeError || v.error;
        return `<section><h2>${variant} · ${v.pieces} pieces<br>source nodes: max ${error.max.toFixed(2)}m · p95 ${error.p95.toFixed(2)}m</h2><svg viewBox="${x} ${y} ${w} ${h}"><polyline points="${points(row.source)}" fill="none" stroke="#555" stroke-width="3" vector-effect="non-scaling-stroke"/><polyline points="${points(v.alignment.points)}" fill="none" stroke="#c42d80" stroke-opacity=".85" stroke-width="1.7" vector-effect="non-scaling-stroke"/>${row.source.map(p => `<circle cx="${p.x}" cy="${p.y}" r="2" fill="#333"/>`).join('')}</svg></section>`;
      });
      const html = `<html><style>body{margin:0;background:white;font:14px Arial;color:#202f38}header{height:48px;padding:10px;font-size:20px}main{display:grid;grid-template-columns:repeat(3,1fr)}section{height:850px;border:1px solid #ddd}h2{font-size:17px;height:60px;margin:10px}svg{width:100%;height:750px}</style><header>${row.name} — gray: source / pink: analytic alignment</header><main>${panels.join('')}</main></html>`;
      const name = 'visual-final-' + (process.env.OFMP_RAILWAY_VISUAL_ZOOM ? 'zoom-' : '') + row.name;
      await fs.writeFile(path.join(out, name + '.html'), html);
      await win.loadFile(path.join(out, name + '.html'));
      await win.webContents.executeJavaScript(
        'new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r))))',
      );
      win.webContents.invalidate();
      await new Promise((r) => setTimeout(r, 500));
      if (!frame || frame.isEmpty()) throw Error('No rendered offscreen frame');
      await fs.writeFile(path.join(out, name + '.png'), frame.toPNG());
      console.log(path.join(out, name + '.png'));
    }
    app.exit(0);
  } catch (e) {
    console.error(e);
    app.exit(1);
  }
});
