const { app } = require('electron');
const fs = require('node:fs/promises'), path = require('node:path'), assert = require('node:assert/strict');
const root = require('../helpers/project-root.cjs');
const { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const output = path.join(root, process.env.OFMP_PLATFORM_OUTPUT || '.desktop-test/platform-nov19-floating');
app.setPath('userData', path.join(output, 'profile-' + Date.now()));
const timeout = setTimeout(() => app.exit(2), 180000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents, input = await createNativeInput(wc), run = code => wc.executeJavaScript(code);
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const until = async code => {
    for (let i = 0; i < 600; i++) { if (await run(code)) return; await wait(50); }
    throw Error('Timed out: ' + code);
  };
  const at = (x, y) => run(`(()=>{const p=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:p.x,y:p.y}})()`);
  const shot = async name => {
    await run('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
    await fs.writeFile(path.join(output, name + '.png'), (await wc.capturePage()).toPNG());
  };
  try {
    await fs.mkdir(output, { recursive: true });
    win.setSize(1500, 950); win.setIgnoreMouseEvents(true); wc.focus(); wc.setBackgroundThrottling(false);
    await until("typeof __ofmpLoadProjectForTest==='function'");
    const fixture = JSON.parse(await fs.readFile(path.join(root, 'tests/fixtures/platform-current-nov19-floating-island.json'), 'utf8'));
    const data = fixture.extensions.stationReexecution.floatingIsland;
    const saved = process.env.OFMP_PLATFORM_FULL
      ? JSON.parse(await fs.readFile(path.join(root, `.desktop-test/platform-nov19-2220-history-${process.env.OFMP_PLATFORM_EXISTING ? 6 : 5}.ofmp`), 'utf8')) : fixture;
    if (process.env.OFMP_PLATFORM_EXISTING && !process.env.OFMP_PLATFORM_FULL) {
      const delta = JSON.parse(await fs.readFile(path.join(root, 'tests/fixtures/platform-current-nov19-floating-island-generated.json'), 'utf8'));
      const updates = new Map(delta.features.map(f => [f.id, f]));
      saved.features = saved.features.map(f => updates.get(f.id) || f);
      for (const f of delta.features) if (!saved.features.some(old => old.id === f.id)) saved.features.push(f);
      Object.assign(saved.nodes, delta.nodes); saved.extensions.platformLayout = delta.platformLayout;
    }
    saved.extensions.stationReexecution = { floatingIsland: data };
    saved.extensions.platformTool = { mode: 'island', island: data.options, autoSimplify: true };
    await run(`(async()=>{const p=${JSON.stringify(saved)};window.__previewFixture=p;await __ofmpLoadProjectForTest(p);
      const{platformHostRails}=await import('./src/editor/model/platforms.js');
      const{pathPose}=await import('./src/editor/geometry/alignment/turnout.js');
      const{transverseHit,platformPick}=await import('./src/editor/geometry/alignment/platform.js');
      const data=p.extensions.stationReexecution.floatingIsland,rails=platformHostRails(p);
      const[a,b]=data.tracks.map(id=>rails.find(r=>r.id===id));
      const center=fraction=>{const q=pathPose(a.path,a.path.length*fraction),r=transverseHit(b.path,q);return{x:q.x*.55+r.x*.45,y:q.y*.55+r.y*.45}};
      window.__savedStroke={start:center(data.start),end:center(data.end),mid:center((data.start+data.end)/2)};
      window.__savedBefore=structuredClone(p);
    })()`);
    const stroke = await run('__savedStroke');
    const click = async selector => {
      const p = await run(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);
      await input.click(p);
    };
    for (let i = 0; i < 15 && await run("document.getElementById('map').getScreenCTM().a > 1.3"); i++) {
      await click('#zoomOut'); await wait(100);
    }
    for (let i = 0; i < 15 && await run("document.getElementById('map').getScreenCTM().a < 0.9"); i++) {
      const mid = await at(stroke.mid.x, stroke.mid.y);
      await input.move(mid); await input.wheel(mid, -300); await wait(100);
    }
    await input.key('-');
    if (process.env.OFMP_PLATFORM_EXISTING) {
      const drag = await run(`(async()=>{
        const {measuredPath,pathHit}=await import('./src/editor/geometry/alignment/turnout.js');
        const p=__previewFixture,f=p.features.find(f=>f.id==='16e0ab3e-b0e1-4215-af8b-7a7f66d5658c'),d=f.extensions.railwayPlatform,q=d.center.at(-1);
        window.__floatingConstraint=JSON.stringify(d.constraint);
        const rail=p.features.find(f=>f.id===d.tracks[0]),h=pathHit(measuredPath(rail.nodes.map(id=>p.nodes[id])),q);
        return {q,target:{x:q.x+Math.cos(h.angle),y:q.y+Math.sin(h.angle)}};
      })()`);
      await shot('existing-before');
      const started = performance.now();
      await input.drag(await at(drag.q.x, drag.q.y), await at(drag.target.x, drag.target.y), { steps: 2 });
      await until("JSON.stringify(__previewFixture.features.find(f=>f.id==='16e0ab3e-b0e1-4215-af8b-7a7f66d5658c').extensions.railwayPlatform.constraint)!==__floatingConstraint");
      const elapsedMs = performance.now() - started;
      const result = await run(`(async()=>{
        const {measuredPath,pathHit}=await import('./src/editor/geometry/alignment/turnout.js');
        const p=__previewFixture,before=__savedBefore,f=p.features.find(f=>f.id==='16e0ab3e-b0e1-4215-af8b-7a7f66d5658c'),d=f.extensions.railwayPlatform,points=f.nodes.map(id=>p.nodes[id]),n=points.length/2;
        const clearance=[points.slice(0,n),points.slice(n).reverse()].map((edge,i)=>{
          const r=p.features.find(f=>f.id===d.tracks[i]),path=measuredPath(r.nodes.map(id=>p.nodes[id]));
          const distances=edge.map(q=>pathHit(path,q).d);return{min:Math.min(...distances),max:Math.max(...distances)};
        });
        const changed=before.features.filter(a=>{const b=p.features.find(b=>b.id===a.id);return JSON.stringify(a.nodes.map(id=>before.nodes[id]))!==JSON.stringify(b.nodes.map(id=>p.nodes[id]));}).map(f=>f.id);
        return {clearance,changed};
      })()`);
      result.elapsedMs = elapsedMs;
      await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(result, null, 2));
      await shot('existing-after');
      assert.ok(result.clearance.every(edge => edge.min >= 1.64 && edge.max <= 1.96), JSON.stringify(result));
      assert.deepEqual(result.changed.slice().sort(), ['16e0ab3e-b0e1-4215-af8b-7a7f66d5658c',
        'd67e9843-2f05-49d8-9203-d90e20da982d','916c7e03-dfe1-4627-b6b4-77b5cf5d514d','f5d126fb-08d6-46d2-b581-5ff1acfd188a'].sort());
      console.log('existing saved station', JSON.stringify(result));
      clearTimeout(timeout); app.exit(0); return;
    }
    const button = await run("(()=>{const e=document.querySelector('#platformDraw');e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()");
    await input.click(button);
    const previewStart = performance.now();
    await input.click(await at(stroke.start.x, stroke.start.y));
    await input.move(await at(stroke.end.x, stroke.end.y));
    await until("!!document.querySelector('[data-platform-track-preview]') && !!document.querySelector('[data-platform-preview]')");
    const previewMs = performance.now() - previewStart;
    await shot('preview');
    const preview = await run(`({surface:document.querySelector('[data-platform-preview]').getAttribute('d'),tracks:[...document.querySelectorAll('[data-platform-track-preview]')].map(e=>e.getAttribute('d'))})`);
    await input.key('Enter');
    await until('__previewFixture.features.length === __savedBefore.features.length + 1');
    await shot('generated');
    const result = await run(`(async()=>{
      const {measuredPath,pathHit}=await import('./src/editor/geometry/alignment/turnout.js');
      const p=__previewFixture,before=__savedBefore,ids=new Set(before.features.map(f=>f.id)),f=p.features.find(f=>!ids.has(f.id));
      const data=f.extensions.railwayPlatform,ps=f.nodes.map(id=>p.nodes[id]),n=ps.length/2;
      const clearance=[ps.slice(0,n),ps.slice(n).reverse()].map((edge,i)=>{
        const r=p.features.find(f=>f.id===data.tracks[i]),path=measuredPath(r.nodes.map(id=>p.nodes[id]));
        const ds=edge.flatMap((a,j)=>j?[a,...[.25,.5,.75].map(t=>({x:edge[j-1].x+(a.x-edge[j-1].x)*t,y:edge[j-1].y+(a.y-edge[j-1].y)*t}))]:[a]).map(q=>pathHit(path,q).d);
        return {min:Math.min(...ds),max:Math.max(...ds)};
      });
      const changed=before.features.filter(a=>{const b=p.features.find(b=>b.id===a.id);return JSON.stringify(a.nodes.map(id=>before.nodes[id]))!==JSON.stringify(b.nodes.map(id=>p.nodes[id]));}).map(f=>f.id);
      const preview=${JSON.stringify(preview)},parse=d=>[...d.matchAll(/[ML]([\\d.e+-]+),([\\d.e+-]+)/g)].map(m=>({x:+m[1],y:+m[2]}));
      const paths=p.features.filter(f=>f.geometry==='line').map(f=>measuredPath(f.nodes.map(id=>p.nodes[id])));
      const errors=preview.tracks.map(d=>Math.min(...paths.map(path=>Math.max(...parse(d).map(q=>pathHit(path,q).d)))));
      return {mode:data.mode,tracks:data.tracks,clearance,changed,errors,platformExact:JSON.stringify(ps)===JSON.stringify(parse(preview.surface)),
        lockedChanged:changed.filter(id=>before.features.find(f=>f.id===id).extensions?.platformLocked)};
    })()`);
    result.previewMs = previewMs;
    await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(result, null, 2));
    console.log(JSON.stringify(result));
    if (process.env.OFMP_PLATFORM_EXPECT_BAD) {
      await input.key('Escape'); await input.key('Escape'); await shot('result');
    }
    assert.equal(result.mode, 'island');
    assert.deepEqual(result.tracks.slice().sort(), data.tracks.slice().sort());
    assert.ok(result.clearance.every(edge => edge.min >= 1.64 && edge.max <= 1.96), JSON.stringify(result.clearance));
    assert.deepEqual(result.lockedChanged, []);
    assert.ok(result.errors.every(error => error < 0.011), JSON.stringify(result.errors));
    assert.equal(result.platformExact, true);
    // Exercise the actual endpoint drag too, including the Worker reply and
    // pointerup commit. Timing just model preview misses release-time stalls.
    const drag = await run(`(async()=>{
      const {measuredPath,pathHit}=await import('./src/editor/geometry/alignment/turnout.js');
      const p=__previewFixture,f=p.features.at(-1),d=f.extensions.railwayPlatform,q=d.center.at(-1);
      const r=p.features.find(f=>f.id===d.tracks[0]),h=pathHit(measuredPath(r.nodes.map(id=>p.nodes[id])),q);
      window.__floatingConstraint=JSON.stringify(d.constraint);
      return {q,target:{x:q.x+Math.cos(h.angle)*10,y:q.y+Math.sin(h.angle)*10}};
    })()`);
    await run(`(()=>{window.__floatingFrames=[];window.__floatingWatching=true;window.__floatingPhase='before';let last=performance.now();
      window.addEventListener('pointerdown',()=>{__floatingPhase='held'}, {capture:true,once:true});
      const tick=t=>{__floatingFrames.push({gap:t-last,phase:__floatingPhase});last=t;if(__floatingWatching)requestAnimationFrame(tick)};requestAnimationFrame(tick)})()`);
    if (process.env.OFMP_PLATFORM_PROFILE) {
      await wc.debugger.sendCommand('Profiler.enable');
      await wc.debugger.sendCommand('Profiler.start');
    }
    const dragStart = performance.now();
    const from = await at(drag.q.x, drag.q.y), to = await at(drag.target.x, drag.target.y);
    await input.move(from); await wait(60); await input.down(from); await wait(24);
    for (let step = 1; step <= 6; step++) {
      await input.move({ x: from.x + (to.x - from.x) * step / 6, y: from.y + (to.y - from.y) * step / 6 }, 1);
      await wait(16);
    }
    // The editor stops pointerup propagation; mark release before sending the
    // real native event instead of relying on a late event listener.
    await run("__floatingPhase='released'");
    const releaseStart = performance.now();
    await input.up(to);
    await until('JSON.stringify(__previewFixture.features.at(-1).extensions.railwayPlatform.constraint)!==__floatingConstraint');
    result.dragMs = performance.now() - dragStart;
    result.releaseMs = performance.now() - releaseStart;
    result.dragFrames = await run(`(()=>{__floatingWatching=false;return{max:Math.max(...__floatingFrames.map(f=>f.gap)),
      heldMax:Math.max(...__floatingFrames.filter(f=>f.phase==='held').map(f=>f.gap)),
      releasedMax:Math.max(...__floatingFrames.filter(f=>f.phase==='released').map(f=>f.gap)),count:__floatingFrames.length}})()`);
    if (process.env.OFMP_PLATFORM_PROFILE) {
      const { profile } = await wc.debugger.sendCommand('Profiler.stop');
      await fs.writeFile(path.join(output, 'drag.cpuprofile'), JSON.stringify(profile));
    }
    result.afterDrag = await run(`(async()=>{
      const {measuredPath,pathHit}=await import('./src/editor/geometry/alignment/turnout.js');
      const p=__previewFixture,f=p.features.at(-1),d=f.extensions.railwayPlatform,ps=f.nodes.map(id=>p.nodes[id]),n=ps.length/2;
      return [ps.slice(0,n),ps.slice(n).reverse()].map((edge,i)=>{
        const r=p.features.find(f=>f.id===d.tracks[i]),path=measuredPath(r.nodes.map(id=>p.nodes[id]));
        const ds=edge.map(q=>pathHit(path,q).d);return{min:Math.min(...ds),max:Math.max(...ds)};
      });
    })()`);
    assert.ok(result.afterDrag.every(edge => edge.min >= 1.64 && edge.max <= 1.96), JSON.stringify(result.afterDrag));
    assert.ok(result.dragFrames.heldMax < 200, `held drag blocked the UI: ${JSON.stringify(result.dragFrames)}`);
    assert.ok(result.releaseMs < 2000, `endpoint release regressed to a multi-second network solve: ${result.releaseMs}ms`);
    await shot('dragged');
    await input.key('Escape'); await input.key('Escape');
    await shot('result');
    await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(result, null, 2));
    console.log('completed', JSON.stringify(result));
    clearTimeout(timeout); app.exit(0);
  } catch (error) {
    console.error(error); await shot('failure').catch(() => {}); clearTimeout(timeout); app.exit(1);
  }
}));
require(process.env.OFMP_APP_ROOT ? path.join(process.env.OFMP_APP_ROOT, 'electron/main.cjs') : '../../electron/main.cjs');
