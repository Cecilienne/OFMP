const projectRoot = require("../helpers/project-root.cjs");
// Diagnostics for the user's real archive. The source process always exits,
// including on an assertion or a renderer exception, so it cannot leave an
// Electron child behind while profiling memory.
const { app } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');

const archive = 'C:\\Users\\18169\\Downloads\\新地图2.ofmp';
const output = path.join(projectRoot, "scripts", '../.desktop-test/archive-memory-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));

const finish = async (code) => {
  try {
    for (const window of require('electron').BrowserWindow.getAllWindows()) window.destroy();
  } catch {}
  try {
    await fs.mkdir(output, { recursive: true });
  } catch {}
  app.quit();
  setTimeout(() => process.exit(code), 250).unref();
};

const timer = setTimeout(() => finish(1), 90000);
app.on('browser-window-created', (_, win) => {
  const earlyRendererMessages = [];
  win.webContents.on('console-message', (_event, level, message, line, sourceId) => {
    earlyRendererMessages.push({ level, message, line, sourceId });
  });
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents;
    const rendererMessages = earlyRendererMessages;
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const run = (source) => wc.executeJavaScript(source);
    const metrics = async (label) => ({
      label,
      processes: app.getAppMetrics().map((item) => ({
        type: item.type,
        privateKB: item.memory.privateBytes,
        workingSetKB: item.memory.workingSetSize,
      })),
      heap: await run(
        'performance.memory && ({used:performance.memory.usedJSHeapSize,total:performance.memory.totalJSHeapSize})',
      ),
      history: await run('window.__ofmpMemoryDebug?.() || null'),
      historyWrite: await run('window.__ofmpHistoryWriteDebug || null'),
      dom: await run(
        '({paths:document.querySelectorAll("#scene path").length,nodes:document.querySelectorAll("#scene [data-node]").length})',
      ),
    });
    try {
      await fs.mkdir(output, { recursive: true });
      const text = await fs.readFile(archive, 'utf8');
      const encoded = Buffer.from(text).toString('base64');
      await run(`(() => {
        const raw = new TextDecoder().decode(Uint8Array.from(atob(${JSON.stringify(encoded)}), c => c.charCodeAt(0)));
        const transfer = new DataTransfer();
        transfer.items.add(new File([raw], '新地图2.ofmp', { type: 'application/json' }));
        const input = document.getElementById('fileOpen');
        input.files = transfer.files;
        input.dispatchEvent(new Event('change'));
      })()`);
      await wait(7000);
      await run(`(() => {
        window.__memoryHistoryCalls = [];
        const original = window.desktop?.saveHistory;
        if (!original) return;
        try {
          window.desktop.saveHistory = async (payload) => {
            window.__memoryHistoryCalls.push({
              past: payload.past.length,
              future: payload.future.length,
              currentChars: typeof payload.current === 'string' ? payload.current.length : 0,
              stateChars: [...payload.past, ...payload.future]
                .filter(value => typeof value === 'string')
                .reduce((sum, value) => sum + value.length, 0),
              assetChars: Object.values(payload.assets || {}).reduce((sum, value) => sum + value.length, 0),
            });
            return original(payload);
          };
        } catch (error) { window.__memoryHistoryCalls.push({ wrapError: String(error) }); }
      })()`);
      const records = [await metrics('loaded')];
      const smart = await run(`(() => {
        const map = document.getElementById('map');
        const candidates = [...document.querySelectorAll('#scene [data-smart-child]')];
        const boxes = candidates
          .map((item) => ({ item, box: item.getBoundingClientRect() }))
          .filter(({ box }) => box.width > 2 && box.height > 2);
        if (boxes.length < 2)
          throw Error(
            'No rendered smart road: ' +
              JSON.stringify({
                scene: document.querySelectorAll('#scene *').length,
                smart: candidates.length,
                debug: window.__ofmpMemoryDebug?.(),
                toast: document.getElementById('toast')?.textContent,
              }),
          );
        // Click between paired carriageways. This is the ordinary mapper
        // gesture for selecting the smart road as a whole; clicking a band
        // itself deliberately selects that physical component.
        const first = boxes[0].box, second = boxes[1].box;
        return {
          x: Math.round((first.left + first.width / 2 + second.left + second.width / 2) / 2),
          y: Math.round((first.top + first.height / 2 + second.top + second.height / 2) / 2),
        };
      })()`);
      for (let index = 0; index < 8; index++) {
        wc.sendInputEvent({ type: 'mouseMove', ...smart });
        wc.sendInputEvent({ type: 'mouseDown', ...smart, button: 'left', clickCount: 1 });
        wc.sendInputEvent({ type: 'mouseUp', ...smart, button: 'left', clickCount: 1 });
        await wait(160);
        const changed = await run(`(() => {
          const input = document.querySelector('[data-smart-road="forwardWidth"]');
          if (!input) return false;
          input.value = String(10 + (${index} % 2));
          input.dispatchEvent(new Event('input', { bubbles: true }));
          input.dispatchEvent(new Event('change', { bubbles: true }));
          return true;
        })()`);
        if (!changed) throw Error('Smart road property control not available');
        await wait(450);
        records.push(await metrics('road-edit-' + (index + 1)));
      }
      // Let the deliberately serialized initial SVG-history write finish.
      // The settled sample distinguishes a bounded first-write allocation
      // from a true per-edit leak.
      await wait(12000);
      records.push(await metrics('settled'));
      // Once the initial imported-SVG assets are acknowledged, keep editing
      // distinct values. This verifies that compact history references stay
      // bounded instead of retaining another full project per change.
      for (let index = 0; index < 20; index++) {
        await run(`(() => {
          const input = document.querySelector('[data-smart-road="forwardWidth"]');
          input.value = String(20 + ${index});
          input.dispatchEvent(new Event('input', { bubbles: true }));
          input.dispatchEvent(new Event('change', { bubbles: true }));
        })()`);
        await wait(500);
        if ((index + 1) % 5 === 0) records.push(await metrics('post-compact-edit-' + (index + 1)));
      }
      await wait(3000);
      records.push(await metrics('post-compact-settled'));
      const historyCalls = await run('window.__memoryHistoryCalls || []');
      await fs.writeFile(
        path.join(output, 'metrics.json'),
        JSON.stringify({ records, historyCalls, rendererMessages }, null, 2),
      );
      await fs.writeFile(path.join(output, 'screen.png'), (await wc.capturePage()).toPNG());
      console.log(JSON.stringify({ output, records, historyCalls }));
      clearTimeout(timer);
      await finish(0);
    } catch (error) {
      console.error(error, rendererMessages);
      try {
        await fs.writeFile(path.join(output, 'failure.png'), (await wc.capturePage()).toPNG());
      } catch {}
      clearTimeout(timer);
      await finish(1);
    }
  });
});
require("../../electron/main.cjs");

