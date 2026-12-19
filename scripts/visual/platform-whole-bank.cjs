const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const root = require('../helpers/project-root.cjs');
const output = path.join(root, '.desktop-test', 'platform-whole-bank');
app.setPath('userData', path.join(output, 'profile'));
app.commandLine.appendSwitch('force-device-scale-factor', '1');
const timer = setTimeout(() => app.exit(2), 60000);
app.whenReady().then(async () => {
  await fs.mkdir(output, { recursive: true });
  const { drawing } = await import('../../src/editor/render/render.js');
  const before = JSON.parse(await fs.readFile(path.join(root, 'tests/fixtures/platform-current-whole-bank.json'), 'utf8'));
  const after = JSON.parse(await fs.readFile(path.join(root, '.tmp-whole-bank-redone.json'), 'utf8'));
  const win = new BrowserWindow({ width: 1500, height: 800, useContentSize: true, show: false });
  const views = [['overview', { x: 14050, y: 13480, w: 800, h: 800*800/1500 }],
    ['throat', { x: 14180, y: 13720, w: 420, h: 420*800/1500 }]];
  for (const [tag, viewport] of views) {
    for (const [name, project] of [['before', before], ['after', after]]) {
      const scale = 1500 / viewport.w;
      const markup = drawing(project, { scale, layoutScale: scale, viewport, labels: false, references: false });
      const file = path.join(output, name + '-' + tag + '.html');
      await fs.writeFile(file, `<body style="margin:0;overflow:hidden;background:#f2f0e9"><svg width="1500" height="800" viewBox="${viewport.x} ${viewport.y} ${viewport.w} ${viewport.h}">${markup}</svg></body>`);
      await win.loadFile(file);
      await win.webContents.executeJavaScript('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
      await fs.writeFile(path.join(output, name + '-' + tag + '.png'), (await win.webContents.capturePage()).toPNG());
    }
  }
  win.destroy();
  console.log('PLATFORM_WHOLE_BANK_VISUAL', output);
  clearTimeout(timer);
  app.exit(0);
}).catch(error => { console.error(error); clearTimeout(timer); app.exit(1); });
