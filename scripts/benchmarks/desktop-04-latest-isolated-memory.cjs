const projectRoot = require("../helpers/project-root.cjs");
// Loads the user's archive in the Sep-10 0.4 build with an empty Electron
// profile. This is a diagnostic only: it never uses or mutates OFMP's normal
// `%APPDATA%/OFMP` recovery/history folder.
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');

const archive = 'C:\\Users\\18169\\Downloads\\新地图2.ofmp';
const oldApp = path.resolve(projectRoot, "release/0.4.0-rebuilt/OFMP-win32-x64/resources/app");
const output = path.resolve(projectRoot, "scripts", '../.desktop-test/04-latest-isolated-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
// Install the same persistence handlers as the packaged 0.4 build, but point
// them to the disposable profile above.  Without these handlers the renderer
// aborts project loading before it reaches the file input code.
const { createVersions } = require(path.join(oldApp, 'electron/versions.cjs'));
const { createStorage } = require(path.join(oldApp, 'electron/storage.cjs'));
const versions = createVersions(path.join(app.getPath('userData'), 'versions'));
const storage = createStorage(path.join(app.getPath('userData'), 'recovery'));
ipcMain.handle('window-welcome', () => undefined);
ipcMain.handle('recent-files', () => []);
ipcMain.handle('startup-state', () => ({ seen: true, last: null }));
ipcMain.handle('history-save', (_, payload) => versions.saveHistory(payload));
ipcMain.handle('history-load', (_, id, lazy) => versions.loadHistory(id, lazy === true));
ipcMain.handle('history-read', (_, id, state) => versions.readHistoryState(id, state));
ipcMain.handle('snapshot-list', (_, id) => versions.listSnapshots(id));
ipcMain.handle('snapshot-create', (_, { id, name, data }) => versions.createSnapshot(id, name, data));
ipcMain.handle('snapshot-read', (_, { id, snapshot }) => versions.readSnapshot(id, snapshot));
ipcMain.handle('snapshot-delete', (_, { id, snapshot }) => versions.deleteSnapshot(id, snapshot));
ipcMain.handle('autosave', (_, data) => storage.autosave(data));
ipcMain.handle('recover', async () => null);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sample = async (win, label) => ({
  label,
  renderer: await win.webContents.executeJavaScript(`({
    sceneElements: document.querySelectorAll('#scene *').length,
    sceneCharacters: document.getElementById('scene')?.innerHTML.length || 0,
    heap: performance.memory && { used: performance.memory.usedJSHeapSize, total: performance.memory.totalJSHeapSize },
  })`),
  processes: app.getAppMetrics().map((entry) => ({
    type: entry.type,
    privateKB: entry.memory.privateBytes,
    workingSetKB: entry.memory.workingSetSize,
  })),
});
const done = async (code) => {
  for (const window of BrowserWindow.getAllWindows()) window.destroy();
  await fs.mkdir(output, { recursive: true });
  app.quit();
  setTimeout(() => process.exit(code), 100).unref();
};

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false,
    width: 1500,
    height: 950,
    backgroundColor: '#f2f3ed',
    webPreferences: {
      preload: path.join(oldApp, 'electron/preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  const messages = [];
  win.webContents.on('console-message', (_event, level, message, line, sourceId) =>
    messages.push({ level, message, line, sourceId }),
  );
  try {
    await win.loadFile(path.join(oldApp, 'index.html'));
    await sleep(1000);
    const samples = [await sample(win, 'fresh-empty-project')];
    const raw = await fs.readFile(archive, 'utf8');
    await win.webContents.executeJavaScript(`(() => {
      const text = new TextDecoder().decode(Uint8Array.from(atob(${JSON.stringify(Buffer.from(raw).toString('base64'))}), c => c.charCodeAt(0)));
      const transfer = new DataTransfer();
      transfer.items.add(new File([text], '新地图2.ofmp', { type: 'application/json' }));
      const input = document.getElementById('fileOpen');
      input.files = transfer.files;
      input.dispatchEvent(new Event('change'));
    })()`);
    await sleep(8000);
    const renderer = await win.webContents.executeJavaScript(`({
      title: document.title,
      sceneElements: document.querySelectorAll('#scene *').length,
      sceneCharacters: document.getElementById('scene')?.innerHTML.length || 0,
      toast: document.getElementById('toast')?.textContent || '',
      heap: performance.memory && { used: performance.memory.usedJSHeapSize, total: performance.memory.totalJSHeapSize },
    })`);
    samples.push(await sample(win, 'opened-8s'));
    await sleep(15000);
    samples.push(await sample(win, 'idle-23s'));
    await sleep(15000);
    samples.push(await sample(win, 'idle-38s'));
    const result = {
      renderer,
      processes: samples.at(-1).processes,
      samples,
      messages,
    };
    await fs.writeFile(path.join(output, 'metrics.json'), JSON.stringify(result, null, 2));
    await fs.writeFile(path.join(output, 'screen.png'), (await win.webContents.capturePage()).toPNG());
    console.log(JSON.stringify({ output, result }));
    await done(0);
  } catch (error) {
    await fs.writeFile(path.join(output, 'failure.txt'), String(error));
    try {
      await fs.writeFile(path.join(output, 'failure.png'), (await win.webContents.capturePage()).toPNG());
    } catch {}
    console.error(error, messages);
    await done(1);
  }
});
