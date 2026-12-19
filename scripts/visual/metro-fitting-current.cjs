const { app, BrowserWindow } = require('electron'),
  fs = require('node:fs/promises'),
  path = require('node:path');
const root = path.resolve(__dirname, '../..'),
  out = path.join(root, '.desktop-test/metro-fit-2026-11-04');
app.setPath('userData', path.join(out, 'visual-profile'));
app.whenReady().then(async () => {
  try {
    const win = new BrowserWindow({
      width: 1500,
      height: 1000,
      show: false,
      webPreferences: { offscreen: true, backgroundThrottling: false },
    });
    let frame;
    win.webContents.on('paint', (_e, _r, img) => (frame = img));
    const project = JSON.parse(await fs.readFile(path.join(out, 'user-map.ofmp'), 'utf8')),
      features = project.features.filter((f) => f.category === 'metro' && f.geometry === 'line');
    const render = async (name, ps, alignment, extra = '', focus = null) => {
      const xs = ps.map((p) => p.x),
        ys = ps.map((p) => p.y),
        x = Math.min(...xs) - 50,
        y = Math.min(...ys) - 50,
        w = Math.max(...xs) - x + 50,
        h = Math.max(...ys) - y + 50,
        points = (ps) => ps.map((p) => p.x + ',' + p.y).join(' ');
      const box = focus
        ? `${focus.x - focus.width / 2} ${focus.y - focus.width / 2} ${focus.width} ${focus.width}`
        : `${x} ${y} ${w} ${h}`;
      const html = `<style>body{margin:0;background:#f6f5f0;font:18px Arial}svg{width:1500px;height:920px}h3{margin:16px}polyline{fill:none;vector-effect:non-scaling-stroke}</style><h3>${name}: gray source / pink fitted</h3><svg viewBox="${box}"><polyline points="${points(ps)}" stroke="#555" stroke-width="3"/>${alignment ? `<polyline points="${points(alignment.points)}" stroke="#cf2676" stroke-width="1.5"/>` : ''}${extra}</svg>`;
      const file = path.join(out, name + '.html');
      await fs.writeFile(file, html);
      await win.loadFile(file);
      win.webContents.invalidate();
      await new Promise((r) => setTimeout(r, 350));
      await fs.writeFile(path.join(out, name + '.png'), frame.toPNG());
      console.log(name);
    };
    if (process.env.OFMP_METRO_VISUAL_SUFFIX) {
      for (const file of (await fs.readdir(out)).filter((file) =>
        file.endsWith(process.env.OFMP_METRO_VISUAL_SUFFIX + '.json'),
      )) {
        const row = JSON.parse(await fs.readFile(path.join(out, file), 'utf8'));
        if (!row.result || row.error) continue;
        const name = path.basename(file, '.json');
        await render(name, row.source.points, row.result);
        await render(name + '-detail', row.source.points, row.result, '', {
          ...row.metrics.worst,
          width: Math.max(200, row.metrics.max * 3.5),
        });
      }
    } else if (process.env.OFMP_METRO_VISUAL_FILE) {
      const row = JSON.parse(await fs.readFile(path.resolve(process.env.OFMP_METRO_VISUAL_FILE), 'utf8'));
      if (row.b) {
        const b = row.b,
          ps = b.points,
          L = 60;
        await render(
          'failing-block-' + row.i,
          ps,
          null,
          [
            ['start', ps[0]],
            ['end', ps.at(-1)],
          ]
            .map(([n, p]) => {
              const a = b[n].heading;
              return `<path d="M${p.x - L * Math.cos(a)},${p.y - L * Math.sin(a)}L${p.x + L * Math.cos(a)},${p.y + L * Math.sin(a)}" stroke="blue" stroke-width="2" vector-effect="non-scaling-stroke"/><circle cx="${p.x}" cy="${p.y}" r="2" fill="red"/>`;
            })
            .join(''),
        );
      } else await render(path.basename(process.env.OFMP_METRO_VISUAL_FILE, '.json'), row.source.points, row.result);
    } else
      for (const [i, f] of features.entries())
        await render(
          'source-metro-' + i,
          f.nodes.map((id) => project.nodes[id]),
        );
    app.exit(0);
  } catch (e) {
    console.error(e);
    app.exit(1);
  }
});
