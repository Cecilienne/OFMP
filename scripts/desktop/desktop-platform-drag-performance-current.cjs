const { app } = require('electron');
const fs = require('node:fs/promises'), path = require('node:path'), assert = require('node:assert/strict');
const root = require('../helpers/project-root.cjs'), appRoot = process.env.OFMP_PLATFORM_APP_ROOT || root;
const { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const output = path.join(root, '.desktop-test', process.env.OFMP_PLATFORM_RUN || 'platform-drag-ui-performance');
app.setPath('userData', path.join(output, 'profile'));
const timeout = setTimeout(() => app.exit(2), 180000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents;
  if (!wc.getURL().endsWith('/index.html')) return;
  const run = code => wc.executeJavaScript(code), wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const input = await createNativeInput(wc);
  const until = async code => { for (let i = 0; i < 600; i++) { if (await run(code)) return; await wait(30); } throw Error('Timeout: ' + code); };
  const errors = [];
  wc.on('console-message', details => { if (details.level === 'error' || details.level >= 3) errors.push(details.message); });
  try {
    await fs.mkdir(output, { recursive: true }); win.setSize(1500, 950); win.setIgnoreMouseEvents(true); wc.setBackgroundThrottling(false); wc.focus();
    await until("typeof __ofmpLoadProjectForTest==='function'");
    const full = process.env.OFMP_PLATFORM_FULL === '1';
    const file = full ? path.resolve(root, '../OFMP-work/platform-nov18-remote/1.json') : path.join(root, 'tests/fixtures/platform-current-nov18-remote.json');
    const fixture = JSON.parse(await fs.readFile(file));
    const saved = JSON.parse(await fs.readFile(path.join(root, 'tests/fixtures/platform-current-nov18-remote.json')));
    fixture.extensions.stationReexecution = saved.extensions.stationReexecution;
    const id = fixture.extensions.stationReexecution.platformEdit.id;
    await run(`(async()=>{window.dragFixture=${JSON.stringify(fixture)};await __ofmpLoadProjectForTest(dragFixture);})()`);
    await wait(250); await input.key('-');
    const selector = `[data-platform-id="${id}"][data-platform-end="0"]`;
    await until(`!!document.querySelector(${JSON.stringify(selector)})`);
    const atHandle = () => run(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);
    for (let i = 0; i < 18 && await run("document.getElementById('map').getScreenCTM().a < 2"); i++) {
      await input.wheel(await atHandle(), -400); await wait(60);
    }
    await wait(600);
    await until(`!!document.querySelector(${JSON.stringify(selector)})`);
    assert.ok(await run(`document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect().width < 13`), 'zoom must preserve screen-sized platform handles');
    const start = await atHandle(), target = { x: start.x + 22, y: start.y - 30 };
    assert.equal(await run(`document.elementFromPoint(${Math.round(start.x)},${Math.round(start.y)})?.matches(${JSON.stringify(selector)})`), true, 'must press the endpoint, not a different overlapping handle');
    await run(`(async()=>{
      const{platformHostRails,platformDragGuide,platformEdit}=await import('./src/editor/model/platforms.js');
      const p=dragFixture,f=p.features.find(f=>f.id===${JSON.stringify(id)}),rails=platformHostRails(p),guide=platformDragGuide(p,f,rails);
      const world=s=>{const {view:{x,y,w,h},inputRect:r}=__ofmpPerformanceDebug();
        return{x:x+(Math.round(s.x)-r.left)/r.width*w,y:y+(Math.round(s.y)-r.top)/r.height*h}};
      const a=world(${JSON.stringify(start)}),q=world(${JSON.stringify(target)}),origin=guide(a);
      window.dragExpected=platformEdit(p,f,{kind:'end',index:0,q,guide,originStation:origin.baseStation},rails);
      window.dragOriginal=JSON.stringify(p);
      window.dragBeforeGeometry=JSON.stringify(__ofmpInputDebug().featureNodes);
      window.dragEvents=[];
      window.addEventListener('pointerdown',e=>dragEvents.push({type:e.type,x:e.clientX,y:e.clientY,target:e.target.outerHTML?.slice(0,500)}),true);
      window.dragTimes=[];window.dragTasks=[];window.dragFrame=0;
      window.dragObserver=new PerformanceObserver(list=>dragTasks.push(...list.getEntries().map(e=>({start:e.startTime,duration:e.duration}))));dragObserver.observe({type:'longtask'});
      window.dragClock=()=>{dragTimes.push(performance.now());dragFrame=requestAnimationFrame(dragClock)};
    })()`);
    await input.move(start); await input.down(start); await wait(100);
    await run('window.dragStarted=performance.now();dragClock();');
    const dispatch = [];
    for (let step = 1; step <= 5; step++) {
      const point = { x: start.x + (target.x - start.x) * step / 5, y: start.y + (target.y - start.y) * step / 5 };
      const began = Date.now(); await input.move(point, 1); dispatch.push(Date.now() - began); await wait(25);
    }
    await until(`document.querySelector('[data-platform-overlay] path[fill="#6fc49d"]')?.getAttribute('d')===dragExpected.surface.points.map((p,i)=>(i?'L':'M')+p.x+','+p.y).join(' ')+'Z'`);
    await run('window.heldFrameCount=dragTimes.length;');
    assert.equal(await run('JSON.stringify(dragFixture)===dragOriginal'), true, 'held drag must not change stored objects');
    await fs.writeFile(path.join(output, 'held.png'), (await wc.capturePage()).toPNG());
    await run('window.__ofmpFillPerformanceProbe=true;');
    if (process.env.OFMP_PLATFORM_PROFILE) {
      await wc.debugger.sendCommand('Profiler.enable');
      await wc.debugger.sendCommand('Profiler.start');
    }
    await run(`(()=>{
      window.dragReleased=performance.now();
      const watch=()=>{
        const c=dragFixture.features.find(f=>f.id===${JSON.stringify(id)}).extensions.railwayPlatform.constraint;
        if(c.start===dragExpected.request.start&&c.end===dragExpected.request.end)window.dragCommitted=performance.now();
        else requestAnimationFrame(watch);
      };requestAnimationFrame(watch);
    })();`);
    await input.up(target);
    await until(`JSON.stringify(dragFixture.features.find(f=>f.id===${JSON.stringify(id)}).extensions.railwayPlatform.constraint)===JSON.stringify({start:dragExpected.request.start,end:dragExpected.request.end})`);
    await until('Number.isFinite(window.dragCommitted)');
    await wait(100);
    if (process.env.OFMP_PLATFORM_PROFILE) {
      const { profile } = await wc.debugger.sendCommand('Profiler.stop');
      await fs.writeFile(path.join(output, 'commit.cpuprofile'), JSON.stringify(profile));
    }
    const metrics = await run(`(()=>{
      cancelAnimationFrame(dragFrame);dragObserver.disconnect();
      const f=dragFixture.features.find(f=>f.id===${JSON.stringify(id)}),actual=f.nodes.map(id=>dragFixture.nodes[id]);
      const gaps=dragTimes.slice(1).map((v,i)=>v-dragTimes[i]);
      return{objects:dragFixture.features.length,previewExact:JSON.stringify(actual)===JSON.stringify(dragExpected.surface.points),
        constraint:f.extensions.railwayPlatform.constraint,expectedConstraint:{start:dragExpected.request.start,end:dragExpected.request.end},
        constraintExact:JSON.stringify(f.extensions.railwayPlatform.constraint)===JSON.stringify({start:dragExpected.request.start,end:dragExpected.request.end}),
        frames:dragTimes.length,maximumFrameGap:Math.max(...gaps),heldMaximumFrameGap:Math.max(...gaps.slice(0,heldFrameCount-1)),
        releaseToCommit:dragCommitted-dragReleased,longTasks:dragTasks.filter(t=>t.start>=dragStarted),elapsed:performance.now()-dragStarted};})()`);
    metrics.dispatch = dispatch;
    metrics.editTimings = await run('window.__ofmpEditTimings');
    metrics.historyCaptures = await run('window.__ofmpHistoryCaptureTimings');
    await fs.writeFile(path.join(output, 'metrics.json'), JSON.stringify(metrics, null, 2));
    await fs.writeFile(path.join(output, 'committed.png'), (await wc.capturePage()).toPNG());
    assert.equal(metrics.previewExact, true, 'release must commit the exact final pointer solve');
    assert.equal(metrics.constraintExact, true);
    if (full) assert.ok(metrics.releaseToCommit < 700, `full-map release stalled: ${metrics.releaseToCommit} ms`);
    assert.ok(Math.max(...dispatch) < 150, `pointer handling blocked: ${JSON.stringify(dispatch)}`);
    assert.ok(metrics.frames > 8, 'background solve must let the UI continue drawing');
    await run('window.dragAfterGeometry=JSON.stringify(__ofmpInputDebug().featureNodes);');
    // Cancel an in-flight solve through the actual keyboard route. The
    // worker's late response must neither change the project nor reappear.
    await run('window.cancelOriginal=JSON.stringify(dragFixture);');
    const cancelStart = await atHandle(), cancelEnd = { x: cancelStart.x + 18, y: cancelStart.y - 18 };
    await input.move(cancelStart); await input.down(cancelStart); await input.move(cancelEnd, 1); await wait(35);
    await input.key('Escape'); await input.up(cancelEnd); await wait(1500);
    assert.equal(await run('JSON.stringify(dragFixture)===cancelOriginal'), true, 'cancel must discard the running result');
    assert.equal(await run("!!document.querySelector('[data-platform-overlay]')"), false);
    // A fresh drag after cancellation must use a fresh model context.
    await input.key('-'); await until(`!!document.querySelector(${JSON.stringify(selector)})`);
    const nextStart = await atHandle(), nextEnd = { x: nextStart.x - 12, y: nextStart.y + 15 };
    await run(`(async()=>{
      const {platformHostRails,platformDragGuide,platformEdit}=await import('./src/editor/model/platforms.js');
      const p=dragFixture,f=p.features.find(f=>f.id===${JSON.stringify(id)}),rails=platformHostRails(p),guide=platformDragGuide(p,f,rails);
      const world=s=>{const {view:{x,y,w,h},inputRect:r}=__ofmpPerformanceDebug();
        return{x:x+(Math.round(s.x)-r.left)/r.width*w,y:y+(Math.round(s.y)-r.top)/r.height*h}};
      window.nextExpected=platformEdit(p,f,{kind:'end',index:0,q:world(${JSON.stringify(nextEnd)}),guide,originStation:guide(world(${JSON.stringify(nextStart)})).baseStation},rails);
    })()`);
    await input.move(nextStart); await input.down(nextStart); await input.move(nextEnd, 1); await input.up(nextEnd);
    await until(`JSON.stringify(dragFixture.features.find(f=>f.id===${JSON.stringify(id)}).extensions.railwayPlatform.constraint)===JSON.stringify({start:nextExpected.request.start,end:nextExpected.request.end})`);
    assert.equal(await run(`JSON.stringify(dragFixture.features.find(f=>f.id===${JSON.stringify(id)}).nodes.map(id=>dragFixture.nodes[id]))===JSON.stringify(nextExpected.surface.points)`), true);
    await run('window.latestGeometry=JSON.stringify(__ofmpInputDebug().featureNodes);');
    await input.key('Escape');
    for (const expected of ['dragAfterGeometry', 'dragBeforeGeometry']) {
      await input.keyDown('Control'); await input.key('z'); await input.keyUp('Control');
      await until('JSON.stringify(__ofmpInputDebug().featureNodes)===' + expected);
    }
    for (const expected of ['dragAfterGeometry', 'latestGeometry']) {
      await input.keyDown('Control'); await input.keyDown('Shift'); await input.key('z'); await input.keyUp('Shift'); await input.keyUp('Control');
      await until('JSON.stringify(__ofmpInputDebug().featureNodes)===' + expected);
    }
    metrics.undoRedoExact = true;
    assert.deepEqual(errors, [], 'no preview/worker errors');
    metrics.cancelExact = metrics.nextDragExact = true;
    await fs.writeFile(path.join(output, 'metrics.json'), JSON.stringify(metrics, null, 2));
    console.log(JSON.stringify(metrics)); clearTimeout(timeout); app.exit(0);
  } catch (error) {
    console.error(error, errors);console.log(await run('JSON.stringify({events:window.dragEvents,expected:window.dragExpected?.request,constraint:window.dragFixture?.features.find(f=>f.id===window.dragExpected?.request.id)?.extensions.railwayPlatform.constraint})').catch(()=>''));
    await fs.writeFile(path.join(output, 'failure.png'), (await wc.capturePage()).toPNG()).catch(() => {});
    clearTimeout(timeout); app.exit(1);
  }
}));
require(path.join(appRoot, 'electron/main.cjs'));
