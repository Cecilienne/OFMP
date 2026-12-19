const { app, dialog } = require('electron');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');
const { mkdtempSync } = require('node:fs');
const sample = process.env.OFMP_PERF_PLANE || path.join(os.homedir(), 'Downloads', '玭城.ofmp');
const planet = process.env.OFMP_PERF_PLANET;

app.setPath('userData', mkdtempSync(path.join(os.tmpdir(), 'ofmp-camera-history-')));
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('enable-unsafe-swiftshader');
let file = sample;
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
const timeout = setTimeout(() => app.exit(2), 120000);

app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents;
  wc.setBackgroundThrottling(false);
  wc.on('console-message', ({ message, level }) => {
    if (level === 'warning' || level === 'error') console.error('RENDERER', message);
  });
  const run = source => wc.executeJavaScript(source);
  const mouse = event => wc.sendInputEvent(event);
  const percentile = (data, p) => data.toSorted((a, b) => a - b)[Math.min(data.length - 1, Math.floor(data.length * p))];
  const round = n => Math.round(n * 10) / 10;
  const open = async fixture => {
    file = fixture;
    await run(`(async () => {
      const result = await window.desktop.openProject();
      await __ofmpLoadProjectForTest(result.project ?? JSON.parse(result.data));
    })()`);
    await wait(200);
  };
  const center = () => run(`(() => {
    const r = document.getElementById('viewport').getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), width: r.width };
  })()`);
  async function camera(label, globe = false) {
    const { x, y, width } = await center();
    const begin = () => run(`(() => {
      const probe = { frames: [], inputs: 0, published: 0, moving: true, stop: false, longFrames: [] };
      window.__cameraBenchmark = probe;
      const countInput = () => probe.inputs++;
      window.addEventListener('pointermove', countInput, true);
      window.addEventListener('wheel', countInput, true);
      const observer = new MutationObserver(() => { if (probe.moving) probe.published++; });
      observer.observe(document.querySelector('${globe ? ".planet-globe" : label === "mercator" ? ".planet-vector-overlay" : "#scene"}'), { childList:true, subtree:true });
      const longFrames = new PerformanceObserver(list => {
        for (const entry of list.getEntries()) {
          probe.longFrames.push({ ms: Math.round(entry.duration), scripts: entry.scripts.map(script =>
            [script.sourceFunctionName || script.invoker, Math.round(script.duration)]) });
        }
      });
      longFrames.observe({ type:'long-animation-frame' });
      const frame = now => {
        if (probe.stop) {
          observer.disconnect();
          longFrames.disconnect();
          for (const event of ['pointermove','wheel']) window.removeEventListener(event,countInput,true);
        } else {
          probe.frames.push(now); requestAnimationFrame(frame);
        }
      };
      requestAnimationFrame(frame);
    })()`);
    await begin();
    mouse({type:'mouseMove', x, y});
    const button = globe ? 'left' : 'middle';
    mouse({type:'mouseDown', button, x, y, clickCount:1});
    for (let i = 1; i <= 72; i++) {
      mouse({type:'mouseMove', button, x:Math.round(x + (width * .42) * Math.sin(i / 13)), y:y + Math.round(60 * Math.sin(i / 21))});
      await wait(12);
    }
    mouse({type:'mouseUp', button, x, y, clickCount:1});
    for (let i = 0; i < 56; i++) {
      mouse({ type:'mouseWheel', x, y, deltaX:0, deltaY: -((Math.floor(i / 8) % 2) * 2 - 1) * 100, modifiers:[], canScroll:true });
      await wait(18);
    }
    const stats = await run(`(() => {
      const probe = window.__cameraBenchmark;
      probe.moving = false; probe.stop = true;
      return probe;
    })()`);
    const drops = stats.frames.slice(1).map((end, i) => end - stats.frames[i]);
    assert.ok(drops.length && stats.inputs > 10, label + ' did not receive gestures');
    if (process.env.OFMP_VERIFY_PROGRESS === '1' && !globe)
      assert.ok(stats.published > 0, label + ' scene must update during the gesture');
    console.log('CAMERA', JSON.stringify({ label, events:stats.inputs, frames: drops.length,
      p95ms:round(percentile(drops,.95)), maxMs:round(Math.max(...drops)), over50:drops.filter(ms=>ms>50).length,
      sceneUpdates:stats.published, longest:stats.longFrames.toSorted((a,b)=>b.ms-a.ms).slice(0,5) }));
    await wait(600);
  }
  async function measureHistory(id) {
    return round(await run(`(async () => {
      const start = performance.now();
      await document.getElementById('${id}').onclick();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return performance.now() - start;
    })()`));
  }

  try {
    await run(`new Promise(resolve => {
      const check = () => typeof __ofmpLoadProjectForTest === 'function' ? resolve() : setTimeout(check, 50);
      check();
    })`);
    await open(sample);
    console.log('FIXTURE', JSON.stringify(await run('__ofmpPerformanceSummary()')));
    await camera('plane');
    await run("document.getElementById('fit').click()");
    const {x,y} = await center();
    const count = await run('__ofmpPerformanceSummary().features');
    await run(`(() => {
      document.querySelector('[data-category=traffic_signals]')?.click();
      document.querySelector('[data-tool=draw]').click();
    })()`);
    mouse({type:'mouseDown', button:'left', x,y,clickCount:1});
    mouse({type:'mouseUp', button:'left', x,y,clickCount:1});
    assert.equal(await run('__ofmpPerformanceSummary().features'), count + 1, 'point edit did not commit');
    const times = [];
    await run('window.__ofmpTraceHistory = true');
    for (let i = 0; i < 6; i++) {
      const id = i % 2 ? 'redo' : 'undo';
      const duration = await measureHistory(id);
      assert.equal(await run('__ofmpPerformanceSummary().features'), count + (i % 2), id + ' restored wrong count');
      times.push(round(duration));
    }
    console.log('HISTORY', JSON.stringify({ firstMs: times.slice(0,2), repeatedMs:times.slice(2),
      stages: await run('window.__ofmpHistoryTiming') }));
    for (const offset of [18,36]) {
      await run("document.querySelector('[data-tool=draw]').click()");
      mouse({type:'mouseDown', button:'left', x:x+offset, y, clickCount:1});
      mouse({type:'mouseUp', button:'left', x:x+offset, y, clickCount:1});
    }
    assert.equal(await run('__ofmpPerformanceSummary().features'), count + 3);
    const sequence = [];
    for (const [id, extra] of [['undo',2],['undo',1],['undo',0],['redo',1],['redo',2],['redo',3]]) {
      sequence.push(await measureHistory(id));
      assert.equal(await run('__ofmpPerformanceSummary().features'), count + extra);
    }
    console.log('HISTORY_SEQUENCE', JSON.stringify(sequence));
    const formerName = await run("document.getElementById('projectName').value");
    await run(`(() => {
      const field = document.getElementById('projectName');
      field.value += ' camera benchmark';
      field.dispatchEvent(new Event('change'));
    })()`);
    const generalUndo = await measureHistory('undo');
    assert.equal(await run("document.getElementById('projectName').value"), formerName);
    const generalRedo = await measureHistory('redo');
    assert.equal(await run("document.getElementById('projectName').value"), formerName + ' camera benchmark');
    console.log('NAME_HISTORY', JSON.stringify({ undoMs: generalUndo, redoMs: generalRedo }));
    const width = await run("Number(document.getElementById('mapWidth').value)");
    await run(`(() => {
      document.getElementById('mapWidth').value = ${width + 1};
      document.getElementById('resize').click();
    })()`);
    const snapshotUndo = await measureHistory('undo');
    assert.equal(await run("Number(document.getElementById('mapWidth').value)"), width);
    const snapshotRedo = await measureHistory('redo');
    assert.equal(await run("Number(document.getElementById('mapWidth').value)"), width + 1);
    console.log('SNAPSHOT_HISTORY', JSON.stringify({ undoMs: snapshotUndo, redoMs: snapshotRedo,
      stages: await run('window.__ofmpHistoryTiming') }));
    if (!process.env.OFMP_PERF_PLANE_ONLY) {
      const loadPlanet = () => planet ? open(planet) : run(`(async () => {
        const result = await desktop.openProject();
        const source = result.project ?? JSON.parse(result.data);
        const { createPlanet } = await import('./src/planet/project.js');
        const { importMap } = await import('./src/planet/transfer.js');
        const { projectCoordinate } = await import('./src/planet/coordinates.js');
        const p = createPlanet(), params = p.extensions.planet;
        const center = projectCoordinate(0, 20, params);
        const box = {x:center.x-source.extent.width/2, y:center.y-source.extent.height/2,
          w:source.extent.width, h:source.extent.height, scale:1};
        importMap(p, source, box);
        const w = box.w * 1.12, h = w * document.getElementById('viewport').clientHeight / document.getElementById('viewport').clientWidth;
        params.view = 'mercator';
        params.viewport = { x:center.x-w/2,y:center.y-h/2,w,h,projection:'mercator' };
        params.viewports = { mercator:params.viewport };
        params.zoom = 1.5 * params.radius / w;
        try { await __ofmpLoadProjectForTest(p); }
        catch (error) { throw Error(error.stack); }
      })()`);
      await loadPlanet();
      assert.equal(await run("document.body.classList.contains('planet-overview')"), true,
        'planet performance requires an actual planet project');
      const projection = async value => run(`(() => {
        const picker = document.getElementById('planetProjection'); picker.value = '${value}';
        picker.dispatchEvent(new Event('change', {bubbles:true}));
      })()`);
      await projection('mercator');
      await wait(1800);
      console.log('PLANET_VIEW', await run("document.querySelector('.planet-globe').__planetViewportProbe()"));
      await run("document.querySelector('[data-planet=edit]').click()");
      for (const direction of [-1,1]) {
        const corner = await center();
        const x = Math.round(corner.x + direction * corner.width * .42), y = corner.y + direction * 210;
        mouse({type:'mouseDown', button:'left', x,y,clickCount:1});
        mouse({type:'mouseUp', button:'left', x,y,clickCount:1});
      }
      wc.sendInputEvent({ type:'keyDown', keyCode:'Enter' });
      wc.sendInputEvent({ type:'keyUp', keyCode:'Enter' });
      for (let i = 0; i < 60 && await run("!document.querySelector('.planet-globe').__planetEditProbe()"); i++) await wait(200);
      assert.ok(await run("document.querySelector('.planet-globe').__planetEditProbe()"), 'planet edit did not open');
      const localFixture = await run('__ofmpPerformanceSummary()');
      assert.ok(localFixture.features > 100, 'planet edit did not select the populated atlas region');
      console.log('PLANET_EDIT_FIXTURE', localFixture);
      await camera('planet-edit');
      await run(`(() => {
        const confirm = window.confirm;
        window.confirm = () => true;
        try { document.querySelector('[data-planet=cancel-edit]').click(); }
        finally { window.confirm = confirm; }
      })()`);
      for (let i = 0; i < 45 && await run("!document.body.classList.contains('planet-overview')"); i++) await wait(200);
      assert.ok(await run("document.body.classList.contains('planet-overview')"), 'planet edit did not close');
      await wait(1800);
      await camera('mercator');
      await projection('globe');
      await wait(1800);
      if (await run("!!document.querySelector('[data-ofmp-globe-canvas]')?.getClientRects().length"))
        await camera('globe', true);
      else console.log('GLOBE_UNAVAILABLE', await run(`({
        picker: document.getElementById('planetProjection').value,
        status: document.getElementById('status')?.textContent,
        toast: document.getElementById('toast')?.textContent,
        gl: !!document.createElement('canvas').getContext('webgl2')
      })`));
    }
    clearTimeout(timeout);
    app.exit(0);
  } catch (error) {
    console.error(error);
    clearTimeout(timeout);
    app.exit(1);
  }
}));
require('../../electron/main.cjs');
