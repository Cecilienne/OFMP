const projectRoot = require('../helpers/project-root.cjs');
const { app } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const output = path.join(projectRoot, '.desktop-test', 'drag-performance-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timer = setTimeout(() => {
  console.error('Drag performance test timed out');
  app.exit(2);
}, 120000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents;
  const js = (code) => wc.executeJavaScript(code);
  const wait = (ms = 80) => new Promise((resolve) => setTimeout(resolve, ms));
  try {
    const input = await createNativeInput(wc);
    await fs.mkdir(output, { recursive: true });
    win.setSize(1500, 940);
    await js(`(async()=>{const m=await import('./src/editor/model/model.js');const p=m.createProject();p.extent={width:1000,height:650};p.extensions.display={lodEnabled:false};m.addFeature(p,'primary',[{x:100,y:500},{x:300,y:500},{x:500,y:500},{x:700,y:500},{x:900,y:500}],{style:{widthM:24},name:'性能道路'});for(let i=0;i<180;i++)m.addFeature(p,'service',[{x:20,y:20+i*2},{x:980,y:20+i*2}],{style:{widthM:4}});window.dragFixture=JSON.stringify(p)})()`);
    const load = async () => {
      await js('__ofmpLoadProjectForTest(JSON.parse(window.dragFixture))');
      await wait(500);
    };
    await load();
    const screen = (x, y) => js(`(()=>{const q=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return {x:Math.round(q.x),y:Math.round(q.y)}})()`);
    const run = async (legacy) => {
      await js(`document.querySelector('[data-tool=select]').click();document.getElementById('snap').checked=true;window.__ofmpPerformanceProbe=true;window.__ofmpPerformanceLegacySourceRevision=${legacy}`);
      await wait(120);
      const a = await screen(300, 500), b = await screen(450, 550);
      await input.drag(a, b, { steps: 28, stepDelay: 8, settle: 450 });
      return js('window.__ofmpPerformanceDebug().last');
    };
    const optimized = await run(false);
    // Chromium can coalesce mouse move events while the renderer
    // is painting a dense scene. Require a meaningful stream of callbacks,
    // rather than a fixed event count that makes the audit fail because of
    // host scheduling noise.
    assert.ok(optimized && optimized.moves >= 10, `pointer harness collapsed drag events: ${JSON.stringify(optimized)}`);
    assert.ok(optimized.snapCalls > 0, `snap probe did not run: ${JSON.stringify(optimized)}`);
    await load();
    const legacy = await run(true);
    const optimizedMean = optimized.snapMs / optimized.snapCalls;
    const legacyMean = legacy.snapMs / legacy.snapCalls;
    assert.ok(optimized.sourceViewRebuilds <= 2, `optimized drag rebuilt source index repeatedly: ${JSON.stringify(optimized)}`);
    assert.ok(legacy.sourceViewBuilds > optimized.sourceViewBuilds * 1.5, `legacy comparison did not exercise source-view churn: ${JSON.stringify({ optimized, legacy })}`);
    console.log('DRAG_PERFORMANCE_PASS', JSON.stringify({ legacy: { moves: legacy.moves, snapMs: +legacy.snapMs.toFixed(2), meanSnapMs: +legacyMean.toFixed(3), sourceViewBuilds: legacy.sourceViewBuilds, sourceViewRebuilds: legacy.sourceViewRebuilds }, optimized: { moves: optimized.moves, snapMs: +optimized.snapMs.toFixed(2), meanSnapMs: +optimizedMean.toFixed(3), sourceViewBuilds: optimized.sourceViewBuilds, sourceViewRebuilds: optimized.sourceViewRebuilds }, sourceViewReduction: +(1 - optimized.sourceViewBuilds / legacy.sourceViewBuilds).toFixed(3) }));
    clearTimeout(timer); app.exit(0);
  } catch (error) {
    console.error('DRAG_PERFORMANCE_FAIL', error?.stack || error, output);
    clearTimeout(timer); app.exit(1);
  }
}));
require('../../electron/main.cjs');
