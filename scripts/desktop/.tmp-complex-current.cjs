const projectRoot = require('../helpers/project-root.cjs');
const { app, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const fixturePath = path.join(projectRoot, '.tmp-performance-current.ofmp');
const output = path.join(projectRoot, '.desktop-test', 'complex-performance-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [fixturePath] });
const timer = setTimeout(() => app.exit(2), 180000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents;
  const js = (code) => wc.executeJavaScript(code);
  const wait = (ms = 100) => new Promise((resolve) => setTimeout(resolve, ms));
  try {
    await fs.mkdir(output, { recursive: true });
    await js("document.getElementById('open').click()");
    await wait(6000);
    const target = async () => js(`(()=>{
      const state=window.__ofmpInputDebug();
      const f=state.featureNodes.find(v=>v.category==='primary'&&v.nodes>=8&&v.points.length>=8) || state.featureNodes.find(v=>v.category==='rail'&&v.nodes>=8);
      if(!f) throw Error('no complex line target');
      const point=f.points[Math.floor(f.points.length/2)], map=document.getElementById('map'), q=new DOMPoint(point.x,point.y).matrixTransform(map.getScreenCTM());
      return {world:point,screen:{x:Math.round(q.x),y:Math.round(q.y)},category:f.category,nodeCount:f.nodes};
    })()`);
    const run = async (legacy) => {
      await js(`document.querySelector('[data-tool=select]').click();document.getElementById('snap').checked=true;window.__ofmpPerformanceLegacySourceRevision=${legacy}`);
      await wait(400);
      const t = await target(), end = { x: t.screen.x + 36, y: t.screen.y + 24 };
      // Complex files do not show node handles until the line itself is
      // selected. First select the persisted line, then measure the real
      // node drag gesture.
      wc.sendInputEvent({ type: 'mouseMove', x: t.screen.x, y: t.screen.y });
      wc.sendInputEvent({ type: 'mouseDown', x: t.screen.x, y: t.screen.y, button: 'left', clickCount: 1 });
      wc.sendInputEvent({ type: 'mouseUp', x: t.screen.x, y: t.screen.y, button: 'left', clickCount: 1 });
      await wait(500);
      await js(`window.__ofmpPerformanceProbe=true;window.__ofmpPerformanceLegacySourceRevision=${legacy}`);
      wc.sendInputEvent({ type: 'mouseMove', x: t.screen.x, y: t.screen.y });
      wc.sendInputEvent({ type: 'mouseDown', x: t.screen.x, y: t.screen.y, button: 'left', clickCount: 1 });
      for (let i = 1; i <= 45; i++) {
        wc.sendInputEvent({ type: 'mouseMove', x: t.screen.x + (end.x - t.screen.x) * i / 45, y: t.screen.y + (end.y - t.screen.y) * i / 45, button: 'left' });
        await wait(12);
      }
      wc.sendInputEvent({ type: 'mouseUp', ...end, button: 'left', clickCount: 1 });
      await wait(900);
      return { target: t, perf: await js('window.__ofmpPerformanceDebug().last') };
    };
    const optimized = await run(false);
    // The real fixture contains 142k nodes. Its renderer deliberately
    // coalesces a burst of pointer events while the 160 ms complex-scene
    // frame gate is active; three callbacks are enough to prove the gesture
    // reached the drag path without making the audit host-timing dependent.
    assert.ok(optimized.perf?.moves >= 3, `complex project pointer events collapsed: ${JSON.stringify(optimized)}`);
    await js("document.getElementById('open').click()");
    await wait(6500);
    const legacy = await run(true);
    const optimizedMean = optimized.perf.snapMs / optimized.perf.snapCalls;
    const legacyMean = legacy.perf.snapMs / legacy.perf.snapCalls;
    assert.ok(optimized.perf.sourceViewRebuilds <= 2, `optimized complex drag rebuilt source index: ${JSON.stringify(optimized.perf)}`);
    assert.ok(optimized.perf.renderMs < legacy.perf.renderMs * 0.9,
      `complex A/B did not improve scene delivery: ${JSON.stringify({ optimized, legacy })}`);
    console.log('COMPLEX_DRAG_PERFORMANCE_PASS', JSON.stringify({ fixture: fixturePath, target: optimized.target, legacy: { moves: legacy.perf.moves, meanSnapMs: +legacyMean.toFixed(3), renderMs: +legacy.perf.renderMs.toFixed(1), sourceViewBuilds: legacy.perf.sourceViewBuilds, sourceViewRebuilds: legacy.perf.sourceViewRebuilds }, optimized: { moves: optimized.perf.moves, meanSnapMs: +optimizedMean.toFixed(3), renderMs: +optimized.perf.renderMs.toFixed(1), sourceViewBuilds: optimized.perf.sourceViewBuilds, sourceViewRebuilds: optimized.perf.sourceViewRebuilds }, sourceViewReduction: +(1 - optimized.perf.sourceViewBuilds / legacy.perf.sourceViewBuilds).toFixed(3) }));
    clearTimeout(timer); app.exit(0);
  } catch (error) {
    console.error('COMPLEX_DRAG_PERFORMANCE_FAIL', error?.stack || error, output);
    clearTimeout(timer); app.exit(1);
  }
}));
require('../../electron/main.cjs');

