const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');

const inputPath = path.resolve(process.argv.find((arg) => arg.startsWith('--input='))?.slice(8) ?? '');
const outputPath = path.resolve(process.argv.find((arg) => arg.startsWith('--output='))?.slice(9) ?? `${inputPath}.png`);
if (!inputPath) throw new Error('--input=... is required');
app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false, width: 1600, height: 1200, webPreferences: { offscreen: true } });
  await window.loadFile(inputPath);
  await new Promise((resolve) => setTimeout(resolve, 300));
  const image = await window.webContents.capturePage();
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.writeFile(outputPath, image.toPNG());
  console.log(outputPath);
  app.exit(0);
});
