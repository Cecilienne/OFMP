const projectRoot = require("../helpers/project-root.cjs");
// Baseline comparison only: open the user's same archive in the retained
// 0.4 build with an isolated profile and report process memory. This does not
// modify that build or the archive.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');

const archive = 'C:\\Users\\18169\\Downloads\\新地图2.ofmp';
const output = path.join(projectRoot, "scripts", '../.desktop-test/archive-04-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));

async function finish(code) {
  for (const window of BrowserWindow.getAllWindows()) window.destroy();
  app.quit();
  setTimeout(() => process.exit(code), 250).unref();
}

app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    try {
      await fs.mkdir(output, { recursive: true });
      const raw = await fs.readFile(archive, 'utf8');
      const encoded = Buffer.from(raw).toString('base64');
      await win.webContents.executeJavaScript(`(() => {
        const text = new TextDecoder().decode(Uint8Array.from(atob(${JSON.stringify(encoded)}), c => c.charCodeAt(0)));
        const transfer = new DataTransfer();
        transfer.items.add(new File([text], '新地图2.ofmp', {type:'application/json'}));
        const input = document.getElementById('fileOpen');
        input.files = transfer.files;
        input.dispatchEvent(new Event('change'));
      })()`);
      await wait(5000);
      const result = {
        processes: app.getAppMetrics().map((item) => ({
          type: item.type,
          privateKB: item.memory.privateBytes,
          workingSetKB: item.memory.workingSetSize,
        })),
        heap: await win.webContents.executeJavaScript(
          'performance.memory && ({used:performance.memory.usedJSHeapSize,total:performance.memory.totalJSHeapSize})',
        ),
        dom: await win.webContents.executeJavaScript(
          '({paths:document.querySelectorAll("#scene path").length,nodes:document.querySelectorAll("#scene [data-node]").length})',
        ),
      };
      await fs.writeFile(path.join(output, 'metrics.json'), JSON.stringify(result, null, 2));
      console.log(JSON.stringify({ output, result }));
      await finish(0);
    } catch (error) {
      console.error(error);
      await finish(1);
    }
  }),
);

require("../../release/0.4.0-rebuilt/OFMP-win32-x64/resources/app/electron/main.cjs");
