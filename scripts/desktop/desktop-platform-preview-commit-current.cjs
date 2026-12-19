const { app } = require('electron');
const fs = require('node:fs/promises'), path = require('node:path'), assert = require('node:assert/strict');
const root = require('../helpers/project-root.cjs');
const { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const output = path.join(root, '.desktop-test/platform-preview-commit');
app.setPath('userData', path.join(output, 'profile'));
const timeout = setTimeout(() => app.exit(2), 150000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents, input = await createNativeInput(wc), run = code => wc.executeJavaScript(code);
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const until = async code => {
    for (let i=0;i<400;i++) { if (await run(code)) return; await wait(50); }
    throw Error('Timed out: '+code);
  };
  const at = (x,y) => run(`(()=>{const p=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:p.x,y:p.y}})()`);
  const click = async selector => {
    const point = await run(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);
    await input.click(point);
  };
  const shot = async name => {
    await run('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
    await fs.writeFile(path.join(output,name+'.png'),(await wc.capturePage()).toPNG());
  };
  try {
    await fs.mkdir(output,{recursive:true}); win.setSize(1500,950); win.setIgnoreMouseEvents(true); wc.focus();
    await until("typeof __ofmpLoadProjectForTest==='function'");
    const results=[];
    for (const curve of [false,true]) {
      await run(`(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();
        p.extent={width:700,height:400};p.extensions.display.snap=false;
        for(const y of[180,185,190])addFeature(p,'rail',Array.from({length:601},(_,i)=>({x:50+i,y:y+${curve?'.0002*(i-300)**2':'0'}})));
        window.__previewFixture=p;await __ofmpLoadProjectForTest(p);})()`);
      await wait(200); await input.key('-'); await click('#platformDraw');
      const y=curve?187:182.5;
      await input.click(await at(200,y)); await input.move(await at(500,y));
      await until("!!document.querySelector('[data-platform-track-preview]') && !!document.querySelector('[data-platform-preview]')");
      await shot(`${curve?'curved':'straight'}-preview`);
      const preview=await run(`({surface:document.querySelector('[data-platform-preview]').getAttribute('d'),
        tracks:[...document.querySelectorAll('[data-platform-track-preview]')].map(e=>e.getAttribute('d'))})`);
      // Confirm from the focused length input, through the normal key handler.
      await input.key('Enter');
      await until("__previewFixture.features.some(f=>f.category==='platform_area')");
      const metrics=await run(`(async()=>{
        const{measuredPath,pathHit}=await import('./src/editor/geometry/alignment/turnout.js');
        const p=__previewFixture,f=p.features.find(f=>f.category==='platform_area');
        const preview=${JSON.stringify(preview)};
        const parse=d=>[...d.matchAll(/[ML]([\\d.e+-]+),([\\d.e+-]+)/g)].map(m=>({x:+m[1],y:+m[2]}));
        const actual=f.nodes.map(id=>p.nodes[id]);
        const rails=p.features.filter(f=>f.geometry==='line').map(f=>measuredPath(f.nodes.map(id=>p.nodes[id])));
        const errors=preview.tracks.map(d=>Math.min(...rails.map(path=>Math.max(...parse(d).map(q=>pathHit(path,q).d)))));
        return{errors,platformExact:JSON.stringify(actual)===JSON.stringify(parse(preview.surface)),railNodes:p.features.filter(f=>f.geometry==='line').map(f=>f.nodes.length)};
      })()`);
      assert.ok(metrics.errors.every(error=>error<.011),JSON.stringify(metrics));
      assert.equal(metrics.platformExact,true);
      results.push({curve,...metrics});await shot(`${curve?'curved':'straight'}-generated`);
      await input.key('Escape');
    }
    // Reproduce the saved island failure through the actual cursor, controls,
    // Worker and Enter commit, rather than only calling the model solver.
    const saved = JSON.parse(await fs.readFile(path.join(root, 'tests/fixtures/platform-current-nov18-island.json'), 'utf8'));
    const data = saved.extensions.stationReexecution.island;
    saved.extensions.platformTool = { mode: 'island', island: data.options, autoSimplify: true };
    await run(`(async()=>{const p=${JSON.stringify(saved)};window.__previewFixture=p;await __ofmpLoadProjectForTest(p);
      const{platformHostRails}=await import('./src/editor/model/platforms.js');
      const{pathPose}=await import('./src/editor/geometry/alignment/turnout.js');
      const{transverseHit}=await import('./src/editor/geometry/alignment/platform.js');
      const data=p.extensions.stationReexecution.island,rails=platformHostRails(p);
      const[a,b]=data.tracks.map(id=>rails.find(r=>r.id===id));
      const center=fraction=>{const q=pathPose(a.path,a.path.length*fraction),r=transverseHit(b.path,q);return{x:(q.x+r.x)/2,y:(q.y+r.y)/2}};
      window.__savedStroke={start:center(data.start),end:center(data.end),mid:center((data.start+data.end)/2)};
      window.__savedBefore=structuredClone(p);
    })()`);
    await wait(200);
    const stroke = await run('__savedStroke');
    for (let i=0;i<15 && await run("document.getElementById('map').getScreenCTM().a < 2");i++) {
      await input.wheel(await at(stroke.mid.x,stroke.mid.y),-500); await wait(100);
    }
    await input.key('-'); await click('#platformDraw');
    await input.click(await at(stroke.start.x,stroke.start.y));
    await input.move(await at(stroke.end.x,stroke.end.y));
    await until("!!document.querySelector('[data-platform-track-preview]') && !!document.querySelector('[data-platform-preview]')");
    assert.ok(!await run("document.querySelector('[data-platform-status]').textContent.includes('外侧')"),'the island UI must not offer an exterior side platform');
    await shot('saved-island-preview');
    await input.key('Enter');
    await until('__previewFixture.features.length === __savedBefore.features.length + 1');
    const island = await run(`(()=>{
      const p=__previewFixture,before=__savedBefore,ids=new Set(before.features.map(f=>f.id));
      const added=p.features.find(f=>!ids.has(f.id));
      const old=new Map(before.features.map(f=>[f.id,f]));
      const changed=p.features.filter(f=>old.has(f.id)&&(JSON.stringify(f)!==JSON.stringify(old.get(f.id))||
        JSON.stringify(f.nodes.map(id=>p.nodes[id]))!==JSON.stringify(old.get(f.id).nodes.map(id=>before.nodes[id])))).map(f=>f.id);
      return{mode:added.extensions.railwayPlatform.mode,tracks:added.extensions.railwayPlatform.tracks,changed};
    })()`);
    assert.equal(island.mode,'island');
    assert.deepEqual(island.tracks.slice().sort(),data.tracks.slice().sort());
    assert.deepEqual(island.changed.sort(),data.tracks.slice().sort(),'only the two intended hosts may change in the UI');
    results.push({savedIsland:island}); await shot('saved-island-generated');
    await fs.writeFile(path.join(output,'results.json'),JSON.stringify(results,null,2));
    console.log(JSON.stringify(results)); clearTimeout(timeout); app.exit(0);
  } catch(error) {console.error(error);await shot('failure').catch(()=>{});clearTimeout(timeout);app.exit(1);}
}));
require('../../electron/main.cjs');
