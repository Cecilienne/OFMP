const { app } = require('electron'),
  fs = require('node:fs/promises'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const root = require('../helpers/project-root.cjs'),
  { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const output = path.join(
  root,
  '.desktop-test/fill-smart-2026-10-29/native-' + (process.env.OFMP_CURRENT_STAGE || 'red') + '-' + Date.now(),
);
app.setPath('userData', path.join(output, 'profile'));
const timeout = setTimeout(() => app.exit(2), 480000);
app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents,
      results = [],
      wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const input = await createNativeInput(wc),
      run = async (expression) => {
        const r = await wc.debugger.sendCommand('Runtime.evaluate', {
          expression,
          awaitPromise: true,
          returnByValue: true,
        });
        if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
        return r.result.value;
      };
    const until = async (s) => {
      for (let i = 0; i < 400; i++) {
        if (await run(s)) return;
        await wait(50);
      }
      throw Error('timeout: ' + s);
    };
    const at = (x, y) =>
      run(
        `(()=>{const q=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:q.x,y:q.y}})()`,
      );
    const click = async (selector, text) => {
      const q = await run(
        `(async()=>{const e=[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.getClientRects().length&&(!${JSON.stringify(text || '')}||e.textContent.trim()===${JSON.stringify(text || '')}));if(!e)throw Error('missing control '+${JSON.stringify(selector)});e.scrollIntoView({block:'nearest'});await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));const b=e.getBoundingClientRect();return{x:b.x+b.width/2,y:b.y+b.height/2}})()`,
      );
      await input.click(q);
      await wait(60);
    };
    const load = async (body) => {
      await input.keyUp('Shift');
      await input.keyUp('Control');
      await input.key('Escape');
      await run(
        `(async()=>{document.querySelectorAll('dialog[open]').forEach(d=>d.close());const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:600,height:420};p.extensions.display.lodEnabled=false;p.extensions.display.snap=false;${body};window.currentFixture=p;await __ofmpLoadProjectForTest(p)})()`,
      );
      await wait(120);
    };
    const shot = async (name, selector = '.canvas-wrap') => {
      await run('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
      const rect = await run(
        `(()=>{const e=document.querySelector(${JSON.stringify(selector)})||document.getElementById('map');const r=e.getBoundingClientRect();return{x:Math.ceil(r.x),y:Math.ceil(r.y),width:Math.floor(r.width),height:Math.floor(r.height)}})()`,
      );
      await fs.writeFile(path.join(output, name + '.png'), (await wc.capturePage(rect)).toPNG());
    };
    const check = async (name, fn) => {
      if (process.env.OFMP_CURRENT_FILTER && !name.includes(process.env.OFMP_CURRENT_FILTER)) return;
      console.log('START ' + name);
      try {
        await fn();
        results.push({ name, pass: true });
      } catch (e) {
        results.push({ name, pass: false, error: e.stack });
        await shot('failure-' + results.length).catch(() => {});
      }
      console.log(JSON.stringify(results.at(-1)));
      await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2));
    };
    try {
      await fs.mkdir(output, { recursive: true });
      win.setSize(1600, 1050);
      wc.setBackgroundThrottling(false);
      await until('typeof __ofmpLoadProjectForTest==="function"');
      for (const kind of ['line-middle', 'line-node', 'polygon-edge', 'polygon-middle', 'point'])
        await check('Shift group movement from ' + kind, async () => {
          const polygon = kind.startsWith('polygon'),
            point = kind === 'point',
            geometry = point ? 'point' : polygon ? 'polygon' : 'line',
            category = point ? 'custom_point' : polygon ? 'building' : 'street';
          const points = point
            ? '[{x:150,y:170}]'
            : polygon
              ? '[{x:100,y:100},{x:200,y:100},{x:200,y:240},{x:100,y:240}]'
              : '[{x:100,y:170},{x:200,y:170}]';
          await load(
            `for(const [i,dx] of [0,220].entries())addFeature(p,${JSON.stringify(category)},${points}.map(q=>({x:q.x+dx,y:q.y})),{id:'selected-'+i,extensions:{smartRoad:{enabled:false}}})`,
          );
          await input.click(await at(150, 170));
          await input.keyDown('Control');
          await input.click(await at(370, 170));
          await input.keyUp('Control');
          const before = await run(
            'currentFixture.features.map(f=>f.nodes.map(id=>({id,...currentFixture.nodes[id]})))',
          );
          const origin =
            kind === 'line-node'
              ? { x: 100, y: 170 }
              : kind === 'polygon-edge'
                ? { x: 150, y: 100 }
                : { x: 150, y: 170 };
          await input.keyDown('Shift');
          await input.drag(await at(origin.x, origin.y), await at(origin.x + 20, origin.y + 25), { steps: 12 });
          await input.keyUp('Shift');
          const after = await run(
            'currentFixture.features.map(f=>f.nodes.map(id=>({id,...currentFixture.nodes[id]})))',
          );
          for (let i = 0; i < 2; i++) {
            assert.equal(after[i].length, before[i].length);
            for (let j = 0; j < before[i].length; j++) {
              assert.ok(
                Math.abs(after[i][j].x - before[i][j].x - 20) < 1 && Math.abs(after[i][j].y - before[i][j].y - 25) < 1,
                'group vertex did not move ' + JSON.stringify({ kind, i, j, before: before[i][j], after: after[i][j] }),
              );
            }
          }
        });
      await check('smart endpoint drag preview releases its target before mouse release', async () => {
        await load(
          `const path=[{x:350,y:70},{x:450,y:270}],target=addFeature(p,'street',path,{id:'target-road',extensions:{smartRoad:{enabled:false}}}),f=addFeature(p,'primary',[{x:100,y:170},{x:250,y:170},{x:400,y:170,targetPath:path,targetId:target.id}],{id:'smart-source',extensions:{smartRoad:{enabled:true,version:2,mode:'undivided',forwardWidth:10,backwardWidth:10,medianWidth:4}}});const{deriveSmartProject}=await import('./src/smart-roads/model/derived-project.js');const{detachRoadPart}=await import('./src/smart-roads/model/detach-part.js');const scene=deriveSmartProject(p);for(const g of scene.features.filter(g=>g.extensions?.smartPart?.parent===f.id))detachRoadPart(p,scene,g);window.targetBefore=target.nodes.map(id=>({...p.nodes[id]}))`,
        );
        await input.click(await at(180, 170));
        await input.move(await at(400, 170));
        await input.down(await at(400, 170));
        await input.move(await at(400, 240), 1);
        await run('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
        const preview = await run(
          `(async()=>{const{deriveSmartProject}=await import('./src/smart-roads/model/derived-project.js');const{crossSection}=await import('./src/smart-roads/geometry/cross-section.js');const{offsetPath}=await import('./src/smart-roads/geometry/offset-path.js');const f=currentFixture.features.find(f=>f.id==='smart-source'),scene=deriveSmartProject(currentFixture),child=scene.features.find(g=>g.extensions?.smartPart?.parent===f.id&&g.extensions.smartPart.band==='forward'),band=crossSection(currentFixture,f,f.style.widthM).find(b=>b.id==='forward');return{source:currentFixture.nodes[f.nodes.at(-1)],binding:f.extensions.smartEndTargets?.end,actual:scene.nodes[child.nodes.at(-1)],expected:offsetPath(f.nodes.map(id=>currentFixture.nodes[id]),band.offset).at(-1)}})()`,
        );
        assert.ok(Math.abs(preview.source.y - 240) < 1, 'the centreline endpoint did not follow the drag');
        assert.equal(preview.binding, undefined);
        assert.ok(Math.hypot(preview.actual.x - preview.expected.x, preview.actual.y - preview.expected.y) < 1e-5);
        await shot('smart-endpoint-live-preview');
        await input.up(await at(400, 240));
        assert.deepEqual(
          await run('currentFixture.features.find(f=>f.id==="target-road").nodes.map(id=>currentFixture.nodes[id])'),
          await run('targetBefore'),
        );
      });
      await check('single building Tab changes the real source and controls default to 75 percent', async () => {
        await load('');
        await click('#layerSearch');
        await wc.debugger.sendCommand('Input.insertText', { text: '建筑' });
        await click('[data-category=building] .layer-name');
        await input.key('y');
        await click('.fill-tool [data-fill-mode]');
        await input.key('Home');
        await input.key('End');
        await input.key('ArrowUp');
        await input.key('Enter');
        // Select by the actual option value using keyboard navigation.
        const index = await run(
          '[...document.querySelector(".fill-tool [data-fill-mode]").options].findIndex(o=>o.value==="single")',
        );
        await click('.fill-tool [data-fill-mode]');
        await input.key('Home');
        for (let i = 0; i < index; i++) await input.key('ArrowDown');
        await input.key('Enter');
        await click('.fill-tool .fill-advanced summary');
        assert.equal(await run('document.querySelector("[data-fill-option=singleSizeStep]")?.value'), '75');
        await input.click(await at(300, 210));
        await until('currentFixture.features.some(f=>f.extensions?.buildingGenerator)');
        const seen = new Set();
        for (let i = 0; i < 8; i++) {
          const key = await run(
            'JSON.stringify(currentFixture.features.filter(f=>f.extensions?.buildingGenerator).map(f=>f.nodes.map(id=>currentFixture.nodes[id])))',
          );
          assert.ok(!seen.has(key), 'Tab repeated an existing generated footprint');
          seen.add(key);
          if (i < 7) {
            await input.move(await at(300, 210));
            await input.key('Tab');
            await until('!document.querySelector("[data-fill-regenerate]").disabled');
          }
        }
        await shot('single-building-variety');
      });
      await check('administrative hover changes only the administrative overlay', async () => {
        await load(
          `for(let i=0;i<2500;i++){const x=30+i%65*8,y=20+Math.floor(i/65)*8;addFeature(p,'building',[{x,y},{x:x+5,y},{x:x+5,y:y+5},{x,y:y+5}])}addFeature(p,'custom_text',[{x:300,y:210}],{id:'place',name:'行政关系性能检查',properties:{admin_level:'8'}});for(let i=0;i<20;i++)addFeature(p,'boundary_local',[{x:40+i*25,y:30},{x:40+i*25,y:370}],{id:'boundary-'+i})`,
        );
        await input.click(await at(300, 210));
        await click('#properties .property-tabs button', '对象');
        await click('[data-admin-relations]');
        await run(
          `window.adminInitialOverlay=document.querySelector('[data-administrative-edit]');window.adminSceneMutations=0;window.adminObserve=new MutationObserver(list=>{for(const m of list)if(!m.target.closest?.('[data-administrative-edit]'))adminSceneMutations++});adminObserve.observe(document.getElementById('scene'),{subtree:true,childList:true,attributes:true})`,
        );
        const samples = [];
        for (let i = 0; i < 10; i++) {
          const start = Date.now();
          await input.move(await at(40 + i * 25, 330));
          await run('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
          samples.push(Date.now() - start);
        }
        const mutations = await run('adminObserve.disconnect();adminSceneMutations'),
          retained = await run('adminInitialOverlay===document.querySelector("[data-administrative-edit]")');
        const clicks = [];
        for (let i = 0; i < 6; i++) {
          const begin = Date.now();
          await input.click(await at(40 + i * 25, 330));
          await run('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
          clicks.push(Date.now() - begin);
        }
        await fs.writeFile(
          path.join(output, 'admin-performance.json'),
          JSON.stringify({ samples, clicks, mutations, retained }, null, 2),
        );
        assert.equal(mutations, 0, 'hover unnecessarily rebuilt the base map');
        assert.equal(retained, true, 'hover recreated every administrative overlay path');
        await shot('administrative-overlay');
      });
    } catch (error) {
      results.push({ name: 'harness', pass: false, error: error.stack });
      console.error(error.stack);
    }
    await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2));
    console.log(JSON.stringify({ output, results }));
    clearTimeout(timeout);
    app.exit(results.every((r) => r.pass) ? 0 : 1);
  }),
);
require('../../electron/main.cjs');
