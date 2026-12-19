const projectRoot = require('../helpers/project-root.cjs');
const { app, dialog } = require('electron');
process.argv.push('--ofmp-resume');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const fixturePath = 'C:/Users/18169/Downloads/玭城.ofmp';
const output = path.join(projectRoot, '.desktop-test', 'complex-performance-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
dialog.showOpenDialog = async () => { console.log('OPEN_DIALOG_STUB', fixturePath); return { canceled: false, filePaths: [fixturePath] }; };
const timer = setTimeout(() => app.exit(2), 180000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents;
  wc.debugger.attach('1.3');
  const rendererErrors = [];
  wc.on('console-message', (_, level, message) => { if (level >= 3) rendererErrors.push(message); });
  wc.on('render-process-gone', (_, details) => rendererErrors.push(JSON.stringify(details)));
  const js = (code) => wc.executeJavaScript(code).catch((error) => {
    console.error('RENDERER_DIAGNOSTICS', JSON.stringify(rendererErrors.slice(-20)));
    throw error;
  });
  const wait = (ms = 100) => new Promise((resolve) => setTimeout(resolve, ms));
  const waitForProject = async () => {
    for (let i = 0; i < 120; i++) {
      const summary = await js("window.__ofmpPerformanceSummary ? window.__ofmpPerformanceSummary() : {features:0,nodes:0}");
      if (i % 20 === 0) console.log('WAITING_FOR_FIXTURE', JSON.stringify({ attempt: i, summary,
        title: await js('document.title'), openButton: await js("!!document.getElementById('open')"),
        debug: await js("typeof window.__ofmpInputDebug"), bodyEnd: await js('document.body.innerText.slice(-250)') }));
      if (summary.features > 0) return summary;
      await wait(500);
    }
    throw Error('complex fixture did not finish loading');
  };
  const openFixture = async () => {
    const loaded = await js(`(async()=>{const result=await window.desktop.openProject();if(!result)throw Error('fixture open cancelled');await window.__ofmpLoadProjectForTest(JSON.parse(result.data));return true})()`);
    if (!loaded) throw Error('fixture open failed');
    return waitForProject();
  };
  try {
    await fs.mkdir(output, { recursive: true });
    const firstFeatureCount = await openFixture();
    const target = async () => js("window.__ofmpPerformanceTarget()");
    const run = async (legacy, snap) => {
      await js(`document.querySelector('[data-tool=select]').click();document.getElementById('snap').checked=${snap};window.__ofmpPerformanceLegacySourceRevision=${legacy}`);
      await wait(400);
      const t = await target();
      await js(`document.querySelector('[data-category="${t.category}"]')?.click()`);
      await wait(250);
      wc.sendInputEvent({ type: 'mouseMove', x: t.screen.x, y: t.screen.y });
      wc.sendInputEvent({ type: 'mouseDown', x: t.screen.x, y: t.screen.y, button: 'left', clickCount: 1 });
      wc.sendInputEvent({ type: 'mouseUp', x: t.screen.x, y: t.screen.y, button: 'left', clickCount: 1 });
      await wait(500);
      console.log('SELECTED_FOR_NODE_DRAG', JSON.stringify({ target: t, selection: await js('window.__ofmpSelectionSummary()'),
        visible: await js(`(()=>{const s=window.__ofmpInputDebug();return {viewOnly:s.viewOnly,selected:s.selected?.[0],handles:document.querySelectorAll('[data-node]').length,paths:document.querySelectorAll('#scene [data-id]').length}})()`) }));
      const node = await js(`(()=>{const circles=[...document.querySelectorAll('[data-node]')];if(!circles.length)throw Error('selected path did not expose editable nodes');const node=circles[Math.floor(circles.length/2)];const r=node.getBoundingClientRect();return {id:node.getAttribute('data-node'),x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2),count:circles.length}})()`);
      const end = { x: node.x + 36, y: node.y + 24 };
      await js(`window.__ofmpPerformanceProbe=true;window.__ofmpPerformanceLegacySourceRevision=${legacy}`);
      await wc.debugger.sendCommand('Profiler.enable');
      await wc.debugger.sendCommand('Profiler.start');
      wc.sendInputEvent({ type: 'mouseMove', x: node.x, y: node.y });
      wc.sendInputEvent({ type: 'mouseDown', x: node.x, y: node.y, button: 'left', clickCount: 1 });
      for (let i = 1; i <= 45; i++) {
        wc.sendInputEvent({ type: 'mouseMove', x: node.x + (end.x - node.x) * i / 45, y: node.y + (end.y - node.y) * i / 45, button: 'left' });
        await wait(12);
      }
      wc.sendInputEvent({ type: 'mouseUp', ...end, button: 'left', clickCount: 1 });
      await wait(900);
      const {profile}=await wc.debugger.sendCommand('Profiler.stop');
      await fs.writeFile(path.join(output, legacy?'legacy.cpuprofile':'optimized.cpuprofile'),JSON.stringify(profile));
      return { target: t, node, perf: await js('window.__ofmpPerformanceDebug().last') };
    };
    const optimized = await run(false, false);
    assert.equal(optimized.perf?.type, 'node', `fixture must measure node drag: ${JSON.stringify(optimized)}`);
    assert.ok(optimized.perf?.moves >= 8, `complex project pointer events collapsed: ${JSON.stringify(optimized)}`);
    await js('window.__ofmpPerformanceProbe=false');
    const secondFeatureCount = await openFixture();
    const legacy = await run(true, false);
    assert.equal(legacy.perf?.type, 'node', `legacy A/B run must also measure node drag: ${JSON.stringify(legacy)}`);
    const optimizedMean = optimized.perf.snapMs / optimized.perf.snapCalls;
    const legacyMean = legacy.perf.snapMs / legacy.perf.snapCalls;
    assert.ok(optimized.perf.sourceViewRebuilds <= 2, `optimized complex drag rebuilt source index: ${JSON.stringify(optimized.perf)}`);
    assert.ok(optimized.perf.renderMs < legacy.perf.renderMs * 0.9,
      `complex A/B did not improve scene delivery: ${JSON.stringify({ optimized, legacy })}`);
    console.log('COMPLEX_DRAG_PERFORMANCE_PASS', JSON.stringify({ fixture: fixturePath, featureCount: firstFeatureCount.features, nodeCount: firstFeatureCount.nodes, reloadedFeatureCount: secondFeatureCount.features, target: optimized.target, node: optimized.node, legacy: { type: legacy.perf.type, moves: legacy.perf.moves, meanSnapMs: +legacyMean.toFixed(3), renderMs: +legacy.perf.renderMs.toFixed(1), sourceViewBuilds: legacy.perf.sourceViewBuilds, sourceViewRebuilds: legacy.perf.sourceViewRebuilds }, optimized: { type: optimized.perf.type, moves: optimized.perf.moves, meanSnapMs: +optimizedMean.toFixed(3), renderMs: +optimized.perf.renderMs.toFixed(1), sourceViewBuilds: optimized.perf.sourceViewBuilds, sourceViewRebuilds: optimized.perf.sourceViewRebuilds }, sourceViewReduction: +(1 - optimized.perf.sourceViewBuilds / legacy.perf.sourceViewBuilds).toFixed(3) }));
    clearTimeout(timer); app.exit(0);
  } catch (error) {
    console.error('COMPLEX_DRAG_PERFORMANCE_FAIL', error?.stack || error, output);
    clearTimeout(timer); app.exit(1);
  }
}));
require('../../electron/main.cjs');
