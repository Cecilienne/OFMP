const { app } = require('electron'),
  fs = require('node:fs/promises'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const root = require('../helpers/project-root.cjs'),
  { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const mode = process.env.OFMP_VISUAL_MODE || 'gallery',
  stage = process.env.OFMP_VISUAL_STAGE || 'source',
  out = path.join(root, '.desktop-test/fill-smart-2026-10-29/' + mode + '-' + stage + '-' + Date.now());
app.setPath('userData', path.join(out, 'profile'));
const timer = setTimeout(() => app.exit(2), 900000);
app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents,
      input = await createNativeInput(wc),
      run = async (s) => {
        const r = await wc.debugger.sendCommand('Runtime.evaluate', {
          expression: s,
          awaitPromise: true,
          returnByValue: true,
        });
        if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
        return r.result.value;
      },
      wait = (ms) => new Promise((r) => setTimeout(r, ms)),
      rows = [];
    const until = async (s) => {
      for (let i = 0; i < 1800; i++) {
        if (await run(s)) return;
        await wait(50);
      }
      throw Error('timeout ' + s);
    };
    const click = async (selector, text) => {
      const p = await run(
        `(()=>{const e=[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.getClientRects().length&&(!${JSON.stringify(text || '')}||e.textContent.trim().startsWith(${JSON.stringify(text || '')})));if(!e)throw Error('missing '+${JSON.stringify(selector + ':' + text)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
      );
      await input.click(p);
    };
    const at = (x, y) =>
      run(
        `(()=>{const p=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:p.x,y:p.y}})()`,
      );
    const center = () =>
      run(
        '(()=>{const r=document.getElementById("viewport").getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()',
      );
    const zoom = async (z) => {
      const q = await center();
      for (let i = 0; i < 90; i++) {
        const v = await run('Math.log2(document.getElementById("map").getScreenCTM().a*156543.033928)');
        if (Math.floor(v + 1e-7) === z) return;
        await input.wheel(q, v < z ? -100 : 100);
      }
      throw Error('zoom ' + z);
    };
    const pan = async (x, y) => {
      for (let i = 0; i < 40; i++) {
        const a = await at(x, y),
          b = await center(),
          dx = b.x - a.x,
          dy = b.y - a.y;
        if (Math.hypot(dx, dy) < 3) return;
        await input.drag(
          b,
          { x: b.x + Math.max(-180, Math.min(180, dx)), y: b.y + Math.max(-150, Math.min(150, dy)) },
          { button: 'middle', steps: 8 },
        );
      }
      throw Error('pan did not settle');
    };
    const shot = async (name, selector = '#viewport') => {
      await run('document.fonts.ready');
      await run('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r))))');
      wc.invalidate();
      await wait(100);
      const r = await run(
        `(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:Math.ceil(r.x),y:Math.ceil(r.y),width:Math.floor(r.width),height:Math.floor(r.height)}})()`,
      );
      await fs.writeFile(path.join(out, name + '.png'), (await wc.capturePage(r)).toPNG());
    };
    try {
      await fs.mkdir(out, { recursive: true });
      win.setSize(1700, 1120);
      wc.setBackgroundThrottling(false);
      await until('typeof __ofmpLoadProjectForTest==="function"');
      if (mode === 'admin') {
        const source = await fs.readFile(path.join(root, '.desktop-test/fill-smart-2026-10-29/source.ofmp'), 'utf8');
        await run(`window.currentFixture=${source};__ofmpLoadProjectForTest(currentFixture)`);
        await zoom(17);
        await pan(14426.4587, 10514.7562);
        await wait(500);
        await click('[data-label="61f87e6b-3e7a-4b86-95c8-9b4a6930abfc"]');
        await click('#properties .property-tabs button', '对象');
        await click('[data-admin-relations]');
        await wait(400);
        const samples = [],
          clicks = [];
        await run('window.beforeAdminOverlay=document.querySelector("[data-administrative-edit]")');
        const targets = await run(
          `(()=>{const r=document.getElementById('viewport').getBoundingClientRect(),out=[];for(const e of document.querySelectorAll('[data-admin-edge]'))for(const f of [.2,.4,.6,.8]){const q=e.getPointAtLength(e.getTotalLength()*f),p=new DOMPoint(q.x,q.y).matrixTransform(e.getScreenCTM());if(p.x>r.x+30&&p.x<r.right-30&&p.y>r.y+30&&p.y<r.bottom-90)out.push({x:p.x,y:p.y});}return out.slice(0,12)})()`,
        );
        assert.ok(targets.length >= 4, 'too few real boundary targets');
        for (const p of targets) {
          const start = performance.now();
          await input.move(p);
          await run('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
          samples.push(performance.now() - start);
          const begin = performance.now();
          await input.down(p);
          await run('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
          clicks.push(performance.now() - begin);
          await input.up(p);
          await wait(50);
        }
        rows.push({
          objects: await run('currentFixture.features.length'),
          nodes: await run('Object.keys(currentFixture.nodes).length'),
          hover: samples,
          clicks,
          overlayRetained: await run('beforeAdminOverlay===document.querySelector("[data-administrative-edit]")'),
        });
        await shot('actual-save-admin');
      } else if(mode==='editor'){
        await run(`(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:500,height:400};addFeature(p,'parking',[{x:100,y:100},{x:350,y:100},{x:350,y:300},{x:100,y:300}],{id:'outline-fixture'});window.currentFixture=p;await __ofmpLoadProjectForTest(p)})()`);
        await zoom(18);await click('#layerSearch');await wc.debugger.sendCommand('Input.insertText',{text:'停车场'});await click('[data-category=parking] .layer-name');
        const open=async()=>{await click('#properties button','图层样式');await click('#layerStyle .form-tabs button','填充')};
        const setNumber=async(selector,value)=>{await click(selector);await input.keyDown('Control');await input.key('a');await input.keyUp('Control');await wc.debugger.sendCommand('Input.insertText',{text:String(value)});await input.key('Tab')};
        await open();await setNumber('#areaStrokeMinAreaPx',1000000);await click('#layerStyle button','应用');
        const painted=()=>run('document.querySelectorAll("#scene [data-id=outline-fixture][data-area-outline-pass]").length');
        assert.equal(await painted(),0,'minimum-area control did not suppress the outline');
        await open();await setNumber('#areaStrokeMinAreaPx',0);await setNumber('#areaStrokeOpacity',.4);await shot('outline-editor-controls','#layerStyle');await click('#layerStyle button','应用');
        assert.ok(await painted()>0,'outline did not return after clearing the area threshold');
        const opacity=await run('document.querySelector("#scene [data-id=outline-fixture][data-area-outline-pass]").getAttribute("opacity")');assert.equal(Number(opacity),.4);
        rows.push({minimumAreaControl:true,opacityControl:true,opacity});await shot('outline-after-interface-edit');
      } else {
        if (mode !== 'fill') {
          await run(
            `(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const{BASE_CATEGORIES}=await import('./src/editor/model/catalog.js');const p=createProject();p.extent={width:450,height:650};window.galleryTypes=BASE_CATEGORIES.filter(c=>c.group==='用地'&&c.geometry==='polygon').map(c=>({id:c.id,name:c.name}));for(const[c,t]of galleryTypes.entries()){const x=10+c%6*75,y=15+Math.floor(c/6)*55;addFeature(p,t.id,[{x,y},{x:x+60,y},{x:x+60,y:y+30},{x,y:y+30}],{name:t.name})}window.currentFixture=p;await __ofmpLoadProjectForTest(p)})()`,
          );
          for (const [id, name] of [
            ['osm', '使用 OSM 默认样式'],
            ['gray', '使用灰色样式'],
            ['dark', '使用暗黑样式'],
          ]) {
            await click('.menu-bar button', '样式');
            await click('.popup-menu button', name);
            await zoom(18);
            for (const [part, y] of [
              ['upper', 180],
              ['lower', 460],
            ]) {
              await pan(225, y);
              await shot(id + '-land-' + part);
              rows.push({
                preset: id,
                part,
                zoom: await run('document.getElementById("zoomLabel").textContent'),
                layers: await run('galleryTypes'),
              });
            }
          }
        }
        const source = await fs.readFile(path.join(root, '.desktop-test/fill-smart-2026-10-29/source.ofmp'), 'utf8');
        await run(`window.currentFixture=${source};__ofmpLoadProjectForTest(currentFixture)`);
        await zoom(18);
        await pan(13993.859, 12004.362);
        await shot('actual-save-recovery-location');
        if (mode === 'fill') {
          await click('#layerSearch');
          await wc.debugger.sendCommand('Input.insertText', { text: '绿地' });
          await click('[data-category=park] .layer-name');
          await input.key('y');
          for (const key of ['ignoreLowRoads', 'excludeBuildings'])
            if (!(await run(`document.querySelector('[data-fill-option=${key}]').checked`)))
              await click(`[data-fill-option=${key}]`);
          const before = await run('currentFixture.features.length');
          await input.move(await at(13993.859, 12004.362));
          await until('!!document.querySelector("[data-fill-preview=land]")');
          await shot('actual-save-land-preview');
          const preview = await run('document.querySelector("[data-fill-preview=land]").getAttribute("d")');
          await input.click(await at(13993.859, 12004.362));
          await until(`currentFixture.features.length>${before}`);
          await shot('actual-save-land-committed');
          const created = await run(
            'currentFixture.features.slice(' +
              before +
              ').map(f=>({id:f.id,category:f.category,points:f.nodes.map(id=>currentFixture.nodes[id])}))',
          );
          assert.ok(created.some((f) => f.category === 'park'));
          rows.push({ preview, created });
        }
      }
      await fs.writeFile(path.join(out, 'results.json'), JSON.stringify(rows, null, 2));
      console.log(JSON.stringify({ out, rows }));
      clearTimeout(timer);
      app.exit(0);
    } catch (e) {
      console.error(e.stack);
      console.error(
        await run(
          `JSON.stringify({map:{box:document.getElementById("map").getBoundingClientRect().toJSON(),view:document.getElementById("map").getAttribute("viewBox"),ctm:document.getElementById("map").getScreenCTM()},label:document.querySelector('[data-label="61f87e6b-3e7a-4b86-95c8-9b4a6930abfc"]')?.getBoundingClientRect().toJSON(),panel:document.getElementById("properties").textContent,tabs:[...document.querySelectorAll(".property-tabs button")].map(e=>e.textContent)})`,
        ).catch(() => ''),
      );
      await shot('failure').catch(() => {});
      await fs.writeFile(path.join(out, 'error.txt'), e.stack);
      clearTimeout(timer);
      app.exit(1);
    }
  }),
);
require(
  process.env.OFMP_VISUAL_STAGE === 'release'
    ? path.join(root, 'release/1.0.0/OFMP-win32-x64/resources/app/electron/main.cjs')
    : '../../electron/main.cjs',
);
