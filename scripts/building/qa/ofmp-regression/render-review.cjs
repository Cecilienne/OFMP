const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const input = path.resolve(process.argv.find((x) => x.startsWith('--input='))?.slice(8) ?? '.');
app.whenReady().then(async () => {
  const files = (await fs.stat(input)).isDirectory() ? (await fs.readdir(input)).filter((x) => x.endsWith('.svg')).map((x) => path.join(input, x)) : [input];
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
  for (const file of files) {
    const svg = await fs.readFile(file, 'utf8');
    const width = Math.ceil(Number(svg.match(/\bwidth="([\d.]+)"/)[1]));
    const height = Math.ceil(Number(svg.match(/\bheight="([\d.]+)"/)[1]));
    win.setContentSize(width, height);
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(`<body style="margin:0">${svg}</body>`)}`);
    await win.webContents.executeJavaScript('document.fonts.ready');
    await new Promise((resolve) => setTimeout(resolve, 400));
    const image = await win.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true });
    if (image.isEmpty()) throw new Error(`Empty raster capture: ${file}`);
    const output = file.replace(/\.svg$/, '.png');
    await fs.writeFile(output, image.toPNG());
    console.log(output);
  }
  app.exit(0);
}).catch((e) => { console.error(e); app.exit(1); });
