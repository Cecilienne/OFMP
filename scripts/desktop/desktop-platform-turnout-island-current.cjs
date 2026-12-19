const { app } = require('electron');
const fs = require('node:fs/promises'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const root = require('../helpers/project-root.cjs');
const { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const output = path.join(root, process.env.OFMP_PLATFORM_OUTPUT || '.desktop-test/platform-nov19-island');
app.setPath('userData', path.join(output, 'profile'));
const timeout = setTimeout(() => app.exit(2), 150000);
app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents,
      input = await createNativeInput(wc),
      run = (code) => wc.executeJavaScript(code);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const until = async (code) => {
      for (let i = 0; i < 400; i++) {
        if (await run(code)) return;
        await wait(50);
      }
      throw Error('Timed out: ' + code);
    };
    const at = (x, y) =>
      run(
        `(()=>{const p=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:p.x,y:p.y}})()`,
      );
    const click = async (selector) => {
      const point = await run(
        `(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
      );
      await input.click(point);
    };
    const shot = async (name) => {
      await run('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
      await fs.writeFile(path.join(output, name + '.png'), (await wc.capturePage()).toPNG());
    };
    try {
      await fs.mkdir(output, { recursive: true });
      win.setSize(1500, 950);
      win.setIgnoreMouseEvents(true);
      wc.focus();
      await until("typeof __ofmpLoadProjectForTest==='function'");
      const results = [];
      // Reproduce the saved island failure through the actual cursor, controls,
      // Worker and Enter commit, rather than only calling the model solver.
      const saved = JSON.parse(
        await fs.readFile(path.join(root, 'tests/fixtures/platform-current-nov19-turnout-island.json'), 'utf8'),
      );
      const data = saved.extensions.stationReexecution.island;
      if (process.env.OFMP_PLATFORM_FULL) {
        const full = JSON.parse(
          await fs.readFile(path.join(root, '.desktop-test/platform-nov19-history-3.ofmp'), 'utf8'),
        );
        const current = JSON.parse(
          await fs.readFile(path.join(root, '.desktop-test/platform-nov19-latest-source.ofmp'), 'utf8'),
        );
        full.references = current.references;
        full.extensions.stationReexecution = { island: data };
        Object.assign(saved, full);
      }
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
      for (let i = 0; i < 15 && (await run("document.getElementById('map').getScreenCTM().a < 2")); i++) {
        await input.wheel(await at(stroke.mid.x, stroke.mid.y), -500);
        await wait(100);
      }
      await input.key('-');
      await click('#platformDraw');
      await input.click(await at(stroke.start.x, stroke.start.y));
      await input.move(await at(stroke.end.x, stroke.end.y));
      await until(
        "!!document.querySelector('[data-platform-track-preview]') && !!document.querySelector('[data-platform-preview]')",
      );
      await shot('saved-island-preview');
      assert.ok(
        !(await run("document.querySelector('[data-platform-status]').textContent.includes('外侧')")),
        'the island UI must not offer an exterior side platform',
      );
      const savedPreview = await run(`({surface:document.querySelector('[data-platform-preview]').getAttribute('d'),
      tracks:[...document.querySelectorAll('[data-platform-track-preview]')].map(e=>e.getAttribute('d'))})`);
      await input.key('Enter');
      await until('__previewFixture.features.length === __savedBefore.features.length + 1');
      const island = await run(`(async()=>{
      const{measuredPath,pathHit}=await import('./src/editor/geometry/alignment/turnout.js');
      const p=__previewFixture,before=__savedBefore,ids=new Set(before.features.map(f=>f.id));
      const added=p.features.find(f=>!ids.has(f.id));
      const old=new Map(before.features.map(f=>[f.id,f]));
      const changed=p.features.filter(f=>old.has(f.id)&&(JSON.stringify(f)!==JSON.stringify(old.get(f.id))||
        JSON.stringify(f.nodes.map(id=>p.nodes[id]))!==JSON.stringify(old.get(f.id).nodes.map(id=>before.nodes[id])))).map(f=>f.id);
      const geometryChanged=p.features.filter(f=>old.has(f.id)&&
        JSON.stringify(f.nodes.map(id=>p.nodes[id]))!==JSON.stringify(old.get(f.id).nodes.map(id=>before.nodes[id]))).map(f=>f.id);
      const preview=${JSON.stringify(savedPreview)},parse=d=>[...d.matchAll(/[ML]([\\d.e+-]+),([\\d.e+-]+)/g)].map(m=>({x:+m[1],y:+m[2]}));
      const paths=p.features.filter(f=>f.geometry==='line').map(f=>measuredPath(f.nodes.map(id=>p.nodes[id])));
      const errors=preview.tracks.map(d=>Math.min(...paths.map(path=>Math.max(...parse(d).map(q=>pathHit(path,q).d)))));
      return{mode:added.extensions.railwayPlatform.mode,tracks:added.extensions.railwayPlatform.tracks,changed,geometryChanged,errors,
        platformExact:JSON.stringify(added.nodes.map(id=>p.nodes[id]))===JSON.stringify(parse(preview.surface))};
    })()`);
      assert.equal(island.mode, 'island');
      assert.deepEqual(island.tracks.slice().sort(), data.tracks.slice().sort());
      assert.ok(island.changed.includes(data.tracks[0]), 'the unlocked turnout host must move');
      assert.ok(!island.changed.includes(data.tracks[1]), 'the locked host must stay fixed');
      assert.deepEqual(island.geometryChanged, [data.tracks[0]], 'only the unlocked host geometry may change');
      assert.ok(
        island.errors.every((error) => error < 0.011),
        JSON.stringify(island),
      );
      assert.equal(island.platformExact, true);
      results.push({ savedIsland: island });
      await shot('saved-island-generated');
      await input.key('Escape');
      const tip = await run(
        `(()=>{const p=__previewFixture,f=p.features.find(f=>f.id===${JSON.stringify(data.tracks[0])});return p.nodes[f.nodes[0]]})()`,
      );
      await input.click(await at(tip.x, tip.y));
      await input.key('p', { modifiers: ['control'] });
      await until("!!document.querySelector('[data-property=gauge]')");
      const fields = await run("[...document.querySelectorAll('[data-property]')].map(e=>e.dataset.property)");
      for (const key of ['oneway', 'driving_side', 'tracks'])
        assert.ok(!fields.includes(key), 'removed railway field ' + key);
      results.push({ railwayFields: fields });
      await shot('railway-properties');
      await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2));
      console.log(JSON.stringify(results));
      clearTimeout(timeout);
      app.exit(0);
    } catch (error) {
      console.error(error);
      await shot('failure').catch(() => {});
      clearTimeout(timeout);
      app.exit(1);
    }
  }),
);
require(
  process.env.OFMP_APP_ROOT ? path.join(process.env.OFMP_APP_ROOT, 'electron/main.cjs') : '../../electron/main.cjs',
);
