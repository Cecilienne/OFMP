const projectRoot = require("../helpers/project-root.cjs");
const { app } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const archive = 'C:\\Users\\18169\\Documents\\ChatGPT\\OFMP\\.tmp-user-pinchen.ofmp';
const out = path.join(projectRoot, "scripts", '../.desktop-test/pinchen-profile-' + Date.now());
app.setPath('userData', path.join(out, 'profile'));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const finish = async code => { for (const w of require('electron').BrowserWindow.getAllWindows()) w.destroy(); app.quit(); setTimeout(() => process.exit(code), 100).unref(); };
const timer = setTimeout(() => finish(1), 90000);
app.on('browser-window-created', (_, win) => {
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents;
    try {
      await fs.mkdir(out, { recursive: true }); await sleep(1200);
      const raw = await fs.readFile(archive, 'utf8');
      const b64 = Buffer.from(raw).toString('base64');
      const source = `(() => { const text = new TextDecoder().decode(Uint8Array.from(atob(${JSON.stringify(b64)}), c => c.charCodeAt(0))); const d = new DataTransfer(); d.items.add(new File([text], 'pinchen.ofmp', { type: 'application/json' })); const i = document.getElementById('fileOpen'); i.files = d.files; i.dispatchEvent(new Event('change')); })()`;
      await wc.executeJavaScript(source); await sleep(12000);
      const js = code => wc.executeJavaScript(code);
      const result = {
        debug: await js('window.__ofmpMemoryDebug?.()'),
        heap: await js('performance.memory && ({used: performance.memory.usedJSHeapSize, total: performance.memory.totalJSHeapSize})'),
        dom: await js('({scene: document.querySelectorAll("#scene *").length, refs: document.querySelectorAll("#referenceScene *").length, paths: document.querySelectorAll("#scene path").length})'),
        metrics: app.getAppMetrics().map(x => ({ type: x.type, privateBytes: x.memory.privateBytes, workingSetSize: x.memory.workingSetSize }))
      };
      await fs.writeFile(path.join(out, 'metrics.json'), JSON.stringify(result, null, 2));
      console.log(JSON.stringify({ out, result })); clearTimeout(timer); await finish(0);
    } catch (error) { console.error(error); clearTimeout(timer); await finish(1); }
  });
});
require("../../electron/main.cjs");
