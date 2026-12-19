const { app } = require('electron'),
  fs = require('node:fs/promises'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const root = require('../helpers/project-root.cjs'),
  { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const output = path.join(root, '.desktop-test', 'layer-refinements-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timer = setTimeout(() => app.exit(2), 240000);
app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents,
      run = (code) => wc.executeJavaScript(code),
      wait = () => new Promise((r) => setTimeout(r, 180)),
      results = [];
    wc.on('console-message', (event) => {
      if (event.level === 'error' || event.level >= 3) console.error('Renderer:', event.message);
    });
    try {
      await fs.mkdir(output, { recursive: true });
      win.setSize(1500, 1000);
      wc.focus();
      const input = await createNativeInput(wc);
      const click = async (selector, text) => {
        const q = await run(
          `(()=>{const e=[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>!e.hidden&&(!${JSON.stringify(text || '')}||e.textContent.trim()===${JSON.stringify(text || '')}));if(!e)throw Error('Missing ${selector} ${text || ''}');e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
        );
        await input.click(q);
        await wait();
      };
      const test = async (name, task) => {
        try {
          await task();
          results.push({ name, pass: true });
        } catch (e) {
          results.push({ name, pass: false, error: e.stack });
        }
        console.log(JSON.stringify(results.at(-1)));
      };
      await wait();
      await run(
        `(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:1000,height:800};window.layerFixture=addFeature(p,'primary',[{x:100,y:400},{x:500,y:400},{x:900,y:400}],{name:'测试道路'});window.layerProject=p;await __ofmpLoadProjectForTest(p)})()`,
      );
      await wait();
      const point = await run(
        `(()=>{const q=new DOMPoint(500,400).matrixTransform(document.getElementById('map').getScreenCTM());return{x:q.x,y:q.y}})()`,
      );
      await input.click(point);
      await wait();
      await test('tabs-have-square-corners', async () => {
        const radii = await run(
          `Array.from(document.querySelectorAll('#properties .property-tabs button')).map(e=>getComputedStyle(e).borderRadius)`,
        );
        assert.ok(radii.length);
        assert.ok(
          radii.every((v) => v === '0px'),
          JSON.stringify(radii),
        );
      });
      await click('#properties .property-tabs button', '样式');
      await test('structure-actions-share-a-row', async () => {
        const boxes = await run(
          `['setBridge','setTunnel','setGround'].map(id=>{const r=document.getElementById(id).getBoundingClientRect();return{x:r.x,y:r.y,w:r.width}})`,
        );
        assert.ok(
          boxes.every((b) => b.w > 40 && b.y > 0 && Math.abs(b.y - boxes[0].y) < 1),
          JSON.stringify(boxes),
        );
      });
      await click('#properties .property-tabs button', '对象');
      await test('geometry-actions-share-space-equally', async () => {
        const q = await run(
          `['simplify','smooth'].map(a=>{const r=document.querySelector('[data-geometry-action="'+a+'"]').getBoundingClientRect();return{x:r.x,y:r.y,w:r.width}})`,
        );
        assert.ok(
          q.every((b) => b.w > 40 && b.y > 0) && Math.abs(q[0].y - q[1].y) < 1 && Math.abs(q[0].w - q[1].w) < 1,
          JSON.stringify(q),
        );
      });
      await click('#properties .property-tabs button', '变换');
      await test('secondary-tabs-are-square-and-close-to-main-tabs', async () => {
        const q = await run(
          `(()=>{const nav=document.querySelector('#properties>.property-tabs').getBoundingClientRect(),sub=document.querySelector('#properties .transform-tabs').getBoundingClientRect();return{gap:sub.top-nav.bottom,radii:[...document.querySelectorAll('#properties .transform-tabs button')].map(e=>getComputedStyle(e).borderRadius)}})()`,
        );
        assert.ok(q.gap >= 0 && q.gap <= 6, JSON.stringify(q));
        assert.ok(q.radii.every((r) => r === '0px'));
      });
      const capture = async (name, selector, maxHeight = Infinity) => {
        const q = await run(
          `(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:Math.floor(r.x),y:Math.floor(r.y),width:Math.ceil(r.width),height:Math.ceil(r.height)}})()`,
        );
        q.height = Math.min(q.height, maxHeight);
        await fs.writeFile(path.join(output, name + '.png'), (await wc.capturePage(q)).toPNG());
      };
      await capture('transform-tabs', '.inspector');
      await capture('tab-stack-crop', '.inspector', 310);
      for (const width of [240, 300, 500])
        await test('action-layout-at-sidebar-' + width, async () => {
          const resize = await run(
            `(()=>{const r=document.querySelector('.sidebar-resizer.right').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2,width:document.querySelector('.inspector').getBoundingClientRect().width}})()`,
          );
          await input.drag(
            { x: resize.x, y: resize.y },
            { x: resize.x + resize.width - width, y: resize.y },
            { steps: 12 },
          );
          await wait();
          await click('#properties .property-tabs button', '样式');
          const boxes = await run(
            `['setBridge','setTunnel','setGround'].map(id=>{const e=document.getElementById(id),r=e.getBoundingClientRect();return{y:r.y,width:r.width,overflow:e.scrollWidth>e.clientWidth}})`,
          );
          assert.ok(
            boxes.every((b) => b.width > 40 && !b.overflow && Math.abs(b.y - boxes[0].y) < 1),
            JSON.stringify(boxes),
          );
          await capture('structure-buttons-' + width, '.structure-actions');
          await click('#properties .property-tabs button', '对象');
          await capture('geometry-buttons-' + width, '.advanced-object-tools');
        });
      await click('#properties .property-tabs button', '图层');
      await click('.layer-style-button');
      await click('#layerStyle .form-tabs button', '编号');
      await test('reference-editor-edits-live-layer-and-ranges', async () => {
        const field = await run(
          `(()=>{const r=document.getElementById('refSize').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
        );
        await input.click(field);
        await input.keyDown('Control');
        await input.key('a');
        await input.keyUp('Control');
        await wc.debugger.sendCommand('Input.insertText', { text: '15' });
        await input.key('Tab');
        await capture('road-reference-editor', '#layerStyle');
        await click('#layerStyle button[type="submit"]');
        assert.equal(await run(`layerProject.styles.primary.roadRef.sizePx`), 15);
        assert.ok(
          await run(`layerProject.extensions.display.styleRanges.primary.every(r=>r.style.roadRef.sizePx===15)`),
        );
      });
      await run(
        `(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const{saveObjectAsLayer}=await import('./src/editor/model/project-layers.js');const p=createProject();p.extent={width:1000,height:800};const f=addFeature(p,'custom_point',[{x:500,y:400}],{name:'项目自定义图层测试'});window.savedLayer=saveObjectAsLayer(p,f,{group:'自定义',name:'测试图层'});window.savedLayerProject=p;await __ofmpLoadProjectForTest(p)})()`,
      );
      await wait();
      const customPoint = await run(
        `(()=>{const q=new DOMPoint(500,400).matrixTransform(document.getElementById('map').getScreenCTM());return{x:q.x,y:q.y}})()`,
      );
      await input.click(customPoint);
      await wait();
      await click('#properties .property-tabs button', '图层');
      await test('saved-custom-category-layer-has-style-entry', async () => {
        await click('.layer-style-button');
        assert.ok(await run(`document.getElementById('layerStyle').open`));
        await capture('custom-layer-style', '#layerStyle');
        await click('#allowStyle');
        await click('#layerStyle button[type="submit"]');
      });
      await test('editable-layer-object-exposes-independent-zoom-limits', async () => {
        await click('#properties .property-tabs button', '对象');
        const q = await run(
          `['featureMinZoom','featureMaxZoom'].map(id=>{const e=document.getElementById(id);return!!e&&!e.disabled&&e.getBoundingClientRect().width>0})`,
        );
        assert.deepEqual(q, [true, true]);
        await capture('custom-object-display-limits', '.inspector');
      });
      await test('smart-source-properties-propagate-through-real-inspector-inputs', async () => {
        await run(
          `(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const{connectSmartRoadCrossings}=await import('./src/smart-roads/model/smart-topology.js');const p=createProject();p.extent={width:1000,height:800};const f=addFeature(p,'primary',[{x:100,y:400},{x:500,y:400},{x:900,y:400}],{extensions:{smartRoad:{enabled:true,version:2,mode:'undivided',forwardWidth:10,backwardWidth:10,medianWidth:4}}});connectSmartRoadCrossings(p,f);window.propertyProject=p;window.propertySource=f;await __ofmpLoadProjectForTest(p)})()`,
        );
        await wait();
        const q = await run(
          `(()=>{const q=new DOMPoint(500,400).matrixTransform(document.getElementById('map').getScreenCTM());return{x:q.x,y:q.y}})()`,
        );
        await input.click(q);
        await wait();
        await click('#properties .property-tabs button', '道路');
        for (const [key, value] of [
          ['lanes', '13'],
          ['maxspeed', '80'],
          ['ref', 'G123'],
          ['description', '同步检验'],
        ]) {
          if (key === 'ref') await click('#properties .property-tabs button', '对象');
          const field = await run(
            `(()=>{const e=[...document.querySelectorAll('[data-property="${key}"]')].find(e=>e.getBoundingClientRect().width>0);if(!e)throw Error('missing visible ${key}');e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
          );
          await input.click(field);
          await input.keyDown('Control');
          await input.key('a');
          await input.keyUp('Control');
          await wc.debugger.sendCommand('Input.insertText', { text: value });
          await input.key('Tab');
          await wait();
        }
        const data = await run(
          `propertyProject.features.filter(f=>f.extensions?.smartPart?.parent===propertySource.id&&f.extensions.smartPart.role==='main').map(f=>f.properties)`,
        );
        assert.deepEqual(
          data.map((p) => p.lanes).sort((a, b) => a - b),
          [6, 7],
        );
        for (const p of data) {
          assert.equal(p.maxspeed, 80);
          assert.equal(p.ref, 'G123');
          assert.equal(p.description, '同步检验');
        }
        await capture('smart-property-sync', '.inspector');
      });
      await test('native-copy-preserves-source-and-physical-members', async () => {
        const q = await run(
          `(()=>{const q=new DOMPoint(350,400).matrixTransform(document.getElementById('map').getScreenCTM());return{x:q.x,y:q.y}})()`,
        );
        await input.click(q);
        await wait();
        await input.keyDown('Control');
        await input.key('c');
        await input.keyUp('Control');
        await wait();
        await input.keyDown('Control');
        await input.key('v');
        await input.keyUp('Control');
        await wait();
        const result = await run(
          `(async()=>{const{manualIntervals}=await import('./src/smart-roads/model/manual-sections.js');const sources=propertyProject.features.filter(f=>f.extensions?.smartRoad?.enabled);return sources.map(source=>({id:source.id,members:propertyProject.features.filter(f=>f.extensions?.smartPart?.parent===source.id&&f.extensions.smartPart.role==='main').map(f=>({manual:manualIntervals(propertyProject,f).length}))}))})()`,
        );
        assert.equal(result.length, 2);
        for (const source of result) {
          assert.equal(source.members.length, 2);
          assert.ok(source.members.every((m) => m.manual === 0));
        }
      });
      await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2));
      console.log(JSON.stringify({ output, failed: results.filter((r) => !r.pass).length }));
      clearTimeout(timer);
      app.exit(results.every((r) => r.pass) ? 0 : 1);
    } catch (e) {
      console.error(e);
      clearTimeout(timer);
      app.exit(1);
    }
  }),
);
require('../../electron/main.cjs');
