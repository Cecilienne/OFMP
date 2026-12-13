const path = require('node:path');
const fs = require('node:fs/promises');
const assert = require('node:assert/strict');
const { app } = require('electron');
const root = require('../helpers/project-root.cjs');
const { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const output = path.join(root, '.desktop-test', 'smart-profile-current-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timer = setTimeout(() => app.exit(2), 60000);
app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents,
      run = (code) => wc.executeJavaScript(code);
    wc.on('console-message', (_event, level, message) => {
      if (level >= 3) console.error('RENDERER', message);
    });
    const wait = (ms = 180) => new Promise((r) => setTimeout(r, ms));
    const failures = [],
      results = [];
    try {
      await fs.mkdir(output, { recursive: true });
      const input = await createNativeInput(wc);
      wc.focus();
      await wait(400);
      const test = async (name, fn) => {
        try {
          await fn();
          results.push({ name, pass: true });
        } catch (e) {
          failures.push({ name, error: e.message });
          await fs.writeFile(path.join(output, `failure-${failures.length}.png`), (await wc.capturePage()).toPNG());
          await fs.writeFile(
            path.join(output, `failure-${failures.length}.json`),
            JSON.stringify(await run(`window.__ofmpInputDebug()`), null, 2),
          );
        }
      };
      const at = (x, y) =>
        run(
          `(()=>{const p=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:p.x,y:p.y}})()`,
        );
      await run(
        `(async()=>{const {createProject,addFeature}=await import('./src/editor/model/model.js');const {connectSmartRoadCrossings}=await import('./src/smart-roads/model/smart-topology.js');const p=createProject();p.extent={width:1000,height:800};p.extensions.display.lodEnabled=false;const f=addFeature(p,'primary',[{x:100,y:350},{x:500,y:350},{x:900,y:350}]);connectSmartRoadCrossings(p,f);window.fixture={p,f};await window.__ofmpLoadProjectForTest(p);})()`,
      );
      await wait(400);
      await run(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
      await input.click(await at(400, 350));
      await wait();
      const set = async (selector, value) => {
        const point = await run(
          `(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('missing control '+${JSON.stringify(selector)});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
        );
        await input.click(point);
        await input.keyDown('Control');
        await input.key('a');
        await input.keyUp('Control');
        await wc.debugger.sendCommand('Input.insertText', { text: String(value) });
        await input.key('Tab');
        await wait();
      };
      await test('single main width control changes both individual main paths and retains median', async () => {
        await set('[data-smart-road="medianWidth"]', 6);
        for (const width of [12, 8, 16]) {
          await set('[data-smart-road="mainWidth"]', width);
          const state = await run(
            `(()=>{const {p,f}=fixture;const c=p.features.filter(g=>g.extensions?.smartPart?.parent===f.id&&g.extensions.smartPart.role==='main');return{widths:c.map(g=>g.style.widthM),gap:Math.abs(p.nodes[c[0].nodes[0]].y-p.nodes[c[1].nodes[0]].y)-(c[0].style.widthM+c[1].style.widthM)/2}})()`,
          );
          assert.deepEqual(state.widths, [width, width]);
          assert.ok(Math.abs(state.gap - 6) < 1e-6, JSON.stringify(state));
        }
      });
      await test('editing a legacy saved main path keeps its median clear', async () => {
        await run(
          `(async()=>{const {createProject,addFeature}=await import('./src/editor/model/model.js');const {connectSmartRoadCrossings}=await import('./src/smart-roads/model/smart-topology.js');const p=createProject();p.extent={width:1000,height:800};p.extensions.display.lodEnabled=false;const f=addFeature(p,'primary',[{x:100,y:350},{x:500,y:350},{x:900,y:350}],{extensions:{smartRoad:{enabled:true,version:1,mode:'undivided',forwardWidth:6,backwardWidth:6,medianWidth:5}}});connectSmartRoadCrossings(p,f);window.fixture={p,f};await window.__ofmpLoadProjectForTest(p);})()`,
        );
        await wait(300);
        await input.click(await at(400, 350));
        await set('[data-smart-road="mainWidth"]', 12);
        await set('[data-smart-road="medianWidth"]', 6);
        const state = await run(
          `(async()=>{const {deriveSmartProject}=await import('./src/smart-roads/model/derived-project.js');const {p,f}=fixture,s=deriveSmartProject(p);const c=s.features.filter(g=>g.extensions?.smartPart?.parent===f.id&&g.extensions.smartPart.role==='main');return{bands:c.map(g=>g.extensions.smartPart.band),gap:Math.abs(s.nodes[c[0].nodes[0]].y-s.nodes[c[1].nodes[0]].y)-(c[0].style.widthM+c[1].style.widthM)/2}})()`,
        );
        assert.deepEqual(state.bands.sort(), ['backward', 'forward']);
        assert.ok(Math.abs(state.gap - 6) < 1e-6, JSON.stringify(state));
        const a = await at(70, 300),
          b = await at(930, 400);
        await fs.writeFile(
          path.join(output, 'legacy-median.png'),
          (
            await wc.capturePage({
              x: Math.floor(a.x),
              y: Math.floor(a.y),
              width: Math.ceil(b.x - a.x),
              height: Math.ceil(b.y - a.y),
            })
          ).toPNG(),
        );
      });
      await test('smart drawing exposes no road form control', async () => {
        await input.key('Escape');
        await input.key('Tab');
        await wait();
        assert.equal(await run('window.__ofmpInputDebug().tool'), 'line');
        assert.equal(await run(`!!document.querySelector('[data-smart-road="mode"]')`), false);
      });
      await test('dragging a centerline snaps its derived path instead of putting the center on the target', async () => {
        await run(
          `(async()=>{const {createProject,addFeature}=await import('./src/editor/model/model.js');const {connectSmartRoadCrossings}=await import('./src/smart-roads/model/smart-topology.js');const p=createProject();p.extent={width:1000,height:800};p.extensions.display.lodEnabled=false;p.extensions.display.snapRadius=12;const f=addFeature(p,'primary',[{x:100,y:350},{x:700,y:350}],{extensions:{smartRoad:{enabled:true,version:2,mode:'undivided',forwardWidth:40,backwardWidth:40,medianWidth:10}}});connectSmartRoadCrossings(p,f);p.defaults.street={smartRoadEnabled:false};const target=addFeature(p,'street',[{x:900,y:375},{x:950,y:375}]);window.snapFixture={p,f,target};await window.__ofmpLoadProjectForTest(p);})()`,
        );
        await wait(350);
        await input.click(await at(400, 350));
        await input.drag(await at(700, 350), await at(899, 348), { steps: 16 });
        await wait(200);
        const state = await run(
          `(()=>{const {p,f,target}=snapFixture;const main=p.features.find(g=>g.extensions?.smartPart?.parent===f.id&&g.extensions.smartPart.band==='forward');return{center:p.nodes[f.nodes.at(-1)],member:p.nodes[main.nodes.at(-1)],target:p.nodes[target.nodes[0]]}})()`,
        );
        assert.ok(
          Math.hypot(state.member.x - state.target.x, state.member.y - state.target.y) < 1e-5,
          JSON.stringify(state),
        );
        assert.ok(
          Math.abs(state.center.y - state.target.y) > 20,
          'the design node must stay offset from its physical snap target',
        );
      });
      await test('drawing uses the same physical-member snap as dragging', async () => {
        await run(
          `(async()=>{const {createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:1000,height:800};p.extensions.display.lodEnabled=false;p.defaults.primary={smartRoadEnabled:true,smartRoad:{enabled:true,version:2,mode:'undivided',forwardWidth:40,backwardWidth:40,medianWidth:10}};p.defaults.street={smartRoadEnabled:false};const target=addFeature(p,'street',[{x:900,y:375},{x:950,y:375}]);window.drawingFixture={p,target};await window.__ofmpLoadProjectForTest(p);})()`,
        );
        await wait(300);
        const layer = await run(
          `(()=>{const e=document.querySelector('[data-category="primary"] .layer-name');const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
        );
        await input.click(layer);
        await input.key('Tab');
        await wait();
        assert.equal(await run('window.__ofmpInputDebug().tool'), 'line');
        await input.click(await at(100, 350));
        await input.click(await at(899, 348));
        await input.key('Enter');
        await wait(250);
        const state = await run(
          `(()=>{const {p,target}=drawingFixture;const f=p.features.find(g=>g.extensions?.smartRoad?.enabled);if(!f)return{missing:true,debug:window.__ofmpInputDebug()};const c=p.features.find(g=>g.extensions?.smartPart?.parent===f.id&&g.extensions.smartPart.band==='forward');return{point:p.nodes[c.nodes.at(-1)],target:p.nodes[target.nodes[0]]}})()`,
        );
        assert.ok(state.point, JSON.stringify(state));
        assert.ok(
          Math.hypot(state.point.x - state.target.x, state.point.y - state.target.y) < 1e-5,
          JSON.stringify(state),
        );
      });
      await test('motorway preview and committed strokes have identical screen pixel widths', async () => {
        await run(
          `(async()=>{const {createProject}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:1000,height:800};p.extensions.display.lodEnabled=false;window.previewFixture={p};await window.__ofmpLoadProjectForTest(p);})()`,
        );
        await wait(300);
        const layer = await run(
          `(()=>{const r=document.querySelector('[data-category="motorway"] .layer-name').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
        );
        await input.click(layer);
        await input.key('Tab');
        await wait();
        await input.click(await at(100, 300));
        await input.move(await at(850, 420));
        await wait(250);
        const widths = (selector) =>
          run(
            `Array.from(document.querySelectorAll(${JSON.stringify(selector)})).map(e=>{const m=e.getScreenCTM();return parseFloat(getComputedStyle(e).strokeWidth)*Math.hypot(m.a,m.b)}).sort((a,b)=>a-b)`,
          );
        const before = await widths('#overlay [data-smart-preview] path[stroke-width]');
        assert.ok(before.length >= 4, JSON.stringify(before));
        const a = await at(70, 240),
          b = await at(920, 480),
          rect = { x: Math.floor(a.x), y: Math.floor(a.y), width: Math.ceil(b.x - a.x), height: Math.ceil(b.y - a.y) };
        await fs.writeFile(path.join(output, 'motorway-preview.png'), (await wc.capturePage(rect)).toPNG());
        await input.click(await at(850, 420));
        await input.key('Enter');
        await wait(250);
        const after = await widths('#scene path[stroke-width]');
        assert.deepEqual(after, before);
        assert.deepEqual(
          await run(
            `previewFixture.p.features.filter(f=>f.extensions?.smartRoad?.enabled).map(f=>f.extensions.smartRoad.mode)`,
          ),
          ['undivided'],
        );
        await fs.writeFile(path.join(output, 'motorway-committed.png'), (await wc.capturePage(rect)).toPNG());
      });
      // A normal editable line isolates keyboard sequencing from smart geometry.
      const loadSmooth = async () => {
        await run(
          `(async()=>{const {createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:1000,height:800};p.extensions.display={...p.extensions.display,lodEnabled:false,simplifyTolerance:0.8,autoSimplifyTolerance:0.8,smoothTolerance:10};p.defaults.street={smartRoadEnabled:false};const f=addFeature(p,'street',[{x:100,y:500},{x:300,y:500},{x:420,y:460},{x:540,y:340},{x:700,y:240},{x:900,y:240}]);window.smoothFixture={p,f};await window.__ofmpLoadProjectForTest(p);})()`,
        );
        await wait(350);
        await input.click(await at(220, 500));
      };
      const smoothPoints = () => run(`smoothFixture.f.nodes.map(id=>smoothFixture.p.nodes[id])`);
      const toggleAutoSimplify = async () => {
        const toggle = await run(`(() => {
          const r = document.querySelector('#smoothAutoSimplify').getBoundingClientRect();
          return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        })()`);
        await input.click(toggle);
        assert.equal(await run("document.querySelector('#smoothAutoSimplify').checked"), false);
      };
      await test('the smoothing panel applies optional automatic simplification', async () => {
        await loadSmooth();
        await input.key('h'); await wait();
        assert.equal(await run("!!document.querySelector('#properties #smoothDialog')"), true);
        assert.deepEqual(await run(`[...document.querySelectorAll('#smoothDialog .button-row button')].map(e=>e.textContent.trim())`), ['取消', '应用']);
        assert.equal(await run("document.querySelector('#smoothAutoSimplify').checked"), true);
        assert.equal(await run("document.querySelector('#smoothAutoSimplifyTolerance').value"), '0.8');
        await input.key('h'); await wait();
        const combined = await smoothPoints();
        assert.ok(combined.length > 6);
        await loadSmooth();
        await input.key('h'); await wait();
        await toggleAutoSimplify();
        await input.key('Enter'); await wait();
        assert.ok((await smoothPoints()).length > combined.length);
      });
      await test('automatic and manual simplification produce identical geometry at equal tolerance', async () => {
        await loadSmooth();
        await input.key('h'); await wait();
        await input.key('Enter'); await wait();
        const combined = await smoothPoints();
        await loadSmooth();
        await input.key('h'); await wait();
        await toggleAutoSimplify();
        await input.key('h'); await wait();
        await input.key('g'); await wait();
        assert.equal(await run("document.querySelector('#simplifyTolerance').value"), '0.8');
        await input.key('g'); await wait();
        assert.deepEqual(await smoothPoints(), combined);
      });
      await test('engineering shortcut hints separate entries with spaces', async () => {
        await input.key('Escape');
        await input.key('e');
        await wait();
        const hint = await run(`document.getElementById('hint').textContent`);
        assert.match(hint, /线段.*圆弧.*缓和曲线/);
        assert.equal(hint.includes('·'), false, hint);
      });
      await fs.writeFile(path.join(output, 'result.json'), JSON.stringify({ results, failures }, null, 2));
      await fs.writeFile(path.join(output, 'result.png'), (await wc.capturePage()).toPNG());
      console.log(JSON.stringify({ output, results, failures }));
      clearTimeout(timer);
      app.exit(failures.length ? 1 : 0);
    } catch (e) {
      console.error(e.stack);
      clearTimeout(timer);
      app.exit(1);
    }
  }),
);
require('../../electron/main.cjs');
