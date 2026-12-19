const { app, dialog } = require('electron');
const fs = require('node:fs/promises'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const root = require('../helpers/project-root.cjs'),
  { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const output = path.join(root, '.desktop-test', 'misc-refinements-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
dialog.showSaveDialog = async (...args) => ({
  canceled: false,
  filePath: path.join(output, path.basename(args.at(-1)?.defaultPath || 'project.ofmp')),
});
const stop = setTimeout(() => app.exit(2), 240000);
app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents,
      results = [];
    wc.on('console-message', (event) => {
      if (event.level === 'error' || event.level >= 3) console.error('Renderer:', event.message);
    });
    try {
      await fs.mkdir(output, { recursive: true });
      win.setSize(1500, 1000);
      wc.focus();
      const input = await createNativeInput(wc),
        run = (code) => wc.executeJavaScript(code),
        wait = (ms = 160) => new Promise((r) => setTimeout(r, ms));
      const click = async (selector) => {
        const q = await run(
          `(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Missing '+${JSON.stringify(selector)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();if(!r.width||!r.height)throw Error('Hidden '+${JSON.stringify(selector)});return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
        );
        await input.click(q);
        await wait();
      };
      const at = async (x, y) =>
        run(
          `(()=>{const q=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:q.x,y:q.y}})()`,
        );
      const selectValue = async (selector, value) => {
        const index = await run(
          `Array.from(document.querySelector(${JSON.stringify(selector)}).options).findIndex(o=>o.value===${JSON.stringify(value)})`,
        );
        assert.ok(index >= 0);
        await click(selector);
        await input.key('Home');
        for (let i = 0; i < index; i++) await input.key('ArrowDown');
        await input.key('Enter');
        await wait();
      };
      const clickText = async (selector, text) => {
        const q = await run(
          `(()=>{const e=[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.textContent.trim()===${JSON.stringify(text)});if(!e)throw Error('Missing text '+${JSON.stringify(text)});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
        );
        await input.click(q);
        await wait();
      };
      const test = async (name, task) => {
        if (process.env.OFMP_MISC_FILTER && !name.includes(process.env.OFMP_MISC_FILTER)) return;
        try {
          await task();
          results.push({ name, pass: true });
        } catch (error) {
          results.push({ name, pass: false, error: error.stack });
          await fs.writeFile(
            path.join(output, name.replace(/[^\w-]/g, '_') + '.png'),
            (await wc.capturePage()).toPNG(),
          );
        }
        console.log(JSON.stringify(results.at(-1)));
      };
      await wait(500);
      await test('engineering-project-switch-does-not-replace-saved-guides', async () => {
        await run(
          `(async()=>{const{createProject}=await import('./src/editor/model/model.js');window.miscProjects=[200,500].map(y=>{const p=createProject();p.extent={width:1000,height:800};p.extensions.engineeringGuides={road:[{id:'guide-'+y,type:'line',a:{x:100,y},b:{x:900,y}}],rail:[]};return p});await __ofmpLoadProjectForTest(miscProjects[0])})()`,
        );
        if (await run('document.getElementById("engineeringOptions").hidden')) await input.key('e');
        await run('__ofmpLoadProjectForTest(miscProjects[1])');
        await wait();
        if (await run('document.getElementById("engineeringOptions").hidden')) await input.key('e');
        await click('[data-engineering-guide="line"]');
        await input.click(await at(150, 650));
        await input.click(await at(800, 650));
        await wait();
        const ids = await run('miscProjects[1].extensions.engineeringGuides.road.map(g=>g.id)');
        assert.ok(
          ids.includes('guide-500'),
          'opening project B and drawing a guide must preserve B, not write A: ' + JSON.stringify(ids),
        );
        assert.ok(!ids.includes('guide-200'), 'project A guides must not leak into B');
      });
      await test('engineering-locked-output-follows-road-rail-scope-on-entry', async () => {
        await run(
          `(async()=>{const{createProject}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:1000,height:800};await __ofmpLoadProjectForTest(p)})()`,
        );
        await click('[data-category="street"] .layer-name');
        if (await run('document.getElementById("engineeringOptions").hidden')) await input.key('e');
        if (
          (await run('document.getElementById("engineeringOutputLock").getAttribute("aria-pressed")')) !==
          'true'
        )
          await click('#engineeringOutputLock');
        await clickText('#engineeringOptions button', '退出工程');
        if (!(await run('!!document.querySelector("[data-category=rail] .layer-name")')))
          await click('[data-expand="交通路线"]');
        await click('[data-category="rail"] .layer-name');
        await input.key('e');
        assert.match(
          await run('document.querySelector(".engineering-output-layer").textContent'),
          /干线铁路/,
        );
        assert.equal(
          await run('document.getElementById("engineeringOutputLock").getAttribute("aria-pressed")'),
          'true',
        );
        await clickText('#engineeringOptions button', '退出工程');
        await click('[data-category="street"] .layer-name');
        await input.key('e');
        assert.match(
          await run('document.querySelector(".engineering-output-layer").textContent'),
          /居住区道路/,
        );
        assert.equal(
          await run('document.getElementById("engineeringOutputLock").getAttribute("aria-pressed")'),
          'true',
        );
      });
      await test('engineering-undo-redo-continue-save-reopen-keeps-all-guides', async () => {
        await run(
          `(async()=>{const{createProject}=await import('./src/editor/model/model.js');const p=createProject();p.name='工程参考线回归';p.extent={width:1000,height:800};p.extensions.engineeringGuides={road:[{id:'retained-road',type:'line',a:{x:100,y:200},b:{x:900,y:200}}],rail:[{id:'retained-rail',type:'circle',center:{x:500,y:400},radius:90}]};await __ofmpLoadProjectForTest(p)})()`,
        );
        await click('[data-category="street"] .layer-name');
        await input.key('e');
        const line = async (y) => {
          await click('[data-engineering-guide="line"]');
          await input.click(await at(150, y));
          await input.click(await at(800, y));
          await wait();
        };
        await line(500);
        await click('#undo');
        await wait(300);
        await click('#redo');
        await wait(300);
        await line(650);
        await input.keyDown('Control');
        await input.key('s');
        await input.keyUp('Control');
        await wait(700);
        const filename = path.join(output, '工程参考线回归.ofmp');
        const saved = JSON.parse(await fs.readFile(filename, 'utf8'));
        assert.equal(
          saved.extensions.engineeringGuides.road.length,
          3,
          'drawing after engineering undo/redo must remain in the actual saved project',
        );
        assert.equal(saved.extensions.engineeringGuides.rail.length, 1);
        assert.equal(saved.extensions.engineeringGuides.rail[0].radius, 90);
        assert.deepEqual(saved.extensions.engineeringGuides.road[0].a, { x: 100, y: 200 });
        await run(`__ofmpLoadProjectForTest(${JSON.stringify(saved)})`);
        await input.key('e');
        assert.equal(await run('document.querySelectorAll("[data-engineering-overlay] path").length'), 3);
      });
      for (const category of [
        'metro',
        'rail',
        'rail_station',
        'metro_station',
        'fuel',
        'hospital',
        'bus_stop',
        'custom_point',
        'custom_line',
        'custom_polygon',
        'custom_text',
        'label_suburb',
        'water',
        'building',
        'forest',
        'river',
        'svg_path',
        'svg_text',
        'primary',
      ])
        await test('recent-color-' + category, async () => {
          await run(
            `(async()=>{const{createProject,addFeature,category}=await import('./src/editor/model/model.js'),{applyStyleBundle}=await import('./src/editor/model/style-io.js'),{stylePreset}=await import('./src/editor/model/style-resource.js');const p=createProject();applyStyleBundle(p,stylePreset('gray'));p.extent={width:1000,height:800};p.extensions.display.lodEnabled=false;p.extensions.display.recentColors=['#ff00aa','#008844'];p.extensions.stylePolicies[${JSON.stringify(category)}]={allowColor:true,allowStyle:false,allowWidth:true,allowLabelColor:true};const c=category(${JSON.stringify(category)}),points=c.geometry==='point'?[{x:500,y:400}]:c.geometry==='line'?[{x:200,y:400},{x:800,y:400}]:[{x:200,y:200},{x:800,y:200},{x:800,y:600},{x:200,y:600}];p.defaults[c.id]={smartRoadEnabled:false};const f=addFeature(p,c.id,points,{name:'颜色测试'});window.miscFixture={p,f};await __ofmpLoadProjectForTest(p)})()`,
          );
          const pickX = await run('miscFixture.f.geometry==="polygon"?200:500');
          await input.click(await at(pickX, 400));
          await wait();
          assert.equal(await run('__ofmpSelectionSummary().selected[0]'), await run('miscFixture.f.id'));
          if (await run('document.querySelector("#featureColor")?.getBoundingClientRect().width===0'))
            await click('.property-tabs button[data-tab="properties"]');
          assert.equal(
            await run(
              'getComputedStyle(document.querySelector("[data-recent-color=\\"#ff00aa\\"]")).backgroundColor',
            ),
            'rgb(255, 0, 170)',
            'recent swatch must visibly display its stored colour',
          );
          await click('[data-recent-color="#ff00aa"]');
          const value = await run(
            `(async()=>{const{resolvedStyle}=await import('./src/editor/model/style-resolver.js');return [14,16,20].map(z=>resolvedStyle(miscFixture.p,miscFixture.f,z).color)})()`,
          );
          assert.deepEqual(
            value,
            ['#ff00aa', '#ff00aa', '#ff00aa'],
            'the actual resolved object color must change at every zoom',
          );
          const paints = await run(
            `(()=>{const e=document.querySelector('#scene [data-id="'+miscFixture.f.id+'"]')||document.querySelector('#scene [data-label="'+miscFixture.f.id+'"]');if(!e)return [];const nodes=[e,...e.querySelectorAll('*')];for(const n of [...nodes]){const match=getComputedStyle(n).fill.match(/#([^)"]+)/);if(match){const pattern=document.getElementById(match[1]);if(pattern)nodes.push(...pattern.querySelectorAll('[fill]'));}}return nodes.flatMap(n=>[getComputedStyle(n).fill,getComputedStyle(n).stroke])})()`,
          );
          assert.ok(
            paints.includes('rgb(255, 0, 170)'),
            'the visible SVG must use the chosen color: ' + JSON.stringify([...new Set(paints)]),
          );
          assert.equal(await run('miscFixture.p.extensions.display.recentColors[0]'), '#ff00aa');
        });
      for(const member of [false,true])await test('color-smart-road-'+(member?'member':'source'),async()=>{
        await run(`(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:1000,height:800};p.extensions.display.lodEnabled=false;p.extensions.display.recentColors=['#ff00aa'];p.extensions.stylePolicies.primary={allowColor:true,allowStyle:false,allowWidth:true};const f=addFeature(p,'primary',[{x:200,y:400},{x:800,y:400}],{extensions:{smartRoad:{enabled:true,version:2,mode:'undivided',forwardWidth:20,backwardWidth:20,medianWidth:8}}});window.miscFixture={p,f};await __ofmpLoadProjectForTest(p)})()`);
        await input.click(await at(500,member?418:400));await wait();
        const selected=await run('__ofmpSelectionSummary().selected[0]');assert.ok(selected);if(!member)assert.equal(selected,await run('miscFixture.f.id'));else assert.notEqual(selected,await run('miscFixture.f.id'));
        if(await run('document.getElementById("featureColor")?.getBoundingClientRect().width===0'))await click('.property-tabs [data-tab="properties"]');
        await click('[data-recent-color="#ff00aa"]');
        const color=await run(`miscFixture.p.features.find(f=>f.id===${JSON.stringify(selected)})?.style.color`);assert.equal(color,'#ff00aa');
        assert.ok(await run(`Array.from(document.querySelectorAll('#scene [stroke],#scene [fill]')).some(e=>getComputedStyle(e).stroke==='rgb(255, 0, 170)'||getComputedStyle(e).fill==='rgb(255, 0, 170)')`));
        if(member)assert.notEqual(await run('miscFixture.f.style.color'),'#ff00aa','one member edit must not recolour its source or siblings');
      });
      await test('sidebar-resize-keeps-dragged-width', async () => {
        await run(
          `import('./src/editor/model/model.js').then(m=>__ofmpLoadProjectForTest(m.createProject()))`,
        );
        await wait(300);
        const start = await run(
          `(()=>{const r=document.querySelector('.sidebar-resizer.right').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
        );
        const target = await run(`document.elementFromPoint(${start.x},${start.y}).outerHTML.slice(0,180)`);
        await run(
          `window.miscResizeEvents=[];document.querySelector('.sidebar-resizer.right').addEventListener('pointerdown',()=>miscResizeEvents.push('down'));document.addEventListener('pointermove',e=>miscResizeEvents.push({width:document.querySelector('.inspector').getBoundingClientRect().width,target:e.target.className,grid:document.querySelector('.workspace').style.gridTemplateColumns}))`,
        );
        await input.drag(start, { x: start.x - 90, y: start.y }, { steps: 12 });
        await wait(350);
        const width = await run('document.querySelector(".inspector").getBoundingClientRect().width');
        assert.ok(
          width >= 380 && width <= 400,
          'expected ~390px, actual ' +
            width +
            ' target ' +
            target +
            ' events ' +
            (await run('JSON.stringify(miscResizeEvents)')),
        );
      });
      for (const copied of [false, true])
        await test(
          'custom-memory-after-delete-' + (copied ? 'copied-station' : 'older-selected-object'),
          async () => {
            await run(
              `(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:1000,height:800};p.extensions.display.lodEnabled=false;const a=addFeature(p,'custom_point',[{x:300,y:400}],{style:{color:'#bb2200',iconSizePx:17}});if(!${copied})addFeature(p,'custom_point',[{x:700,y:400}],{style:{color:'#0088aa',iconSizePx:23}});window.miscFixture={p,f:a};await __ofmpLoadProjectForTest(p)})()`,
            );
            await input.click(await at(300, 400));
            await wait();
            if (copied) {
              await click('#resetStyle');
              await selectValue('#appearanceCategory', 'rail_station');
              await click('#copyAppearance');
              await click('#objectStyleApply');
              await wait();
            }
            await run(
              'window.miscExpectedAppearance=structuredClone({style:miscFixture.f.style,styleRanges:miscFixture.f.styleRanges||[],display:miscFixture.f.display||{}})',
            );
            await input.key('Delete');
            await wait();
            if (!(await run('!!document.querySelector("[data-category=custom_point] .layer-name")')))
              await click('[data-expand="自定义"]');
            await click('[data-category="custom_point"] .layer-name');
            await input.key('Tab');
            await input.click(await at(500, 600));
            await wait();
            const actual = await run(
              '(()=>{const f=miscFixture.p.features.at(-1);return{style:f.style,styleRanges:f.styleRanges||[],display:f.display||{}}})()',
            );
            assert.deepEqual(
              actual,
              await run('miscExpectedAppearance'),
              'new custom point must retain the last selected appearance, including ranges after deletion',
            );
          },
        );
      for (const method of ['tab', 'double'])
        await test('circle-entry-' + method, async () => {
          await run(
            `(async()=>{const{createProject}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:1000,height:800};p.extensions.customLayers=[{id:'custom_test_circle',name:'测试圆形图层',group:'自定义',geometry:'polygon',order:20,drawMode:'circle'}];window.miscFixture={p};await __ofmpLoadProjectForTest(p)})()`,
          );
          if (!(await run('!!document.querySelector("[data-category=custom_test_circle] .layer-name")')))
            await click('[data-expand="自定义"]');
          await click('[data-category="custom_test_circle"] .layer-name');
          if (method === 'tab') {
            await input.key('Tab');
            await input.click(await at(400, 400));
          } else {
            await input.click(await at(400, 400));
            await input.click(await at(400, 400), { count: 2 });
          }
          await input.move(await at(500, 400));
          await wait();
          await input.click(await at(500, 400));
          await wait();
          const circles = await run(
            'miscFixture.p.features.filter(f=>f.extensions?.circle).map(f=>f.extensions.circle)',
          );
          assert.equal(circles.length, 1, 'same center/radius gesture creates a circle');
          assert.ok(Math.abs(circles[0].radius - 100) < 2);
          assert.ok(Math.hypot(circles[0].center.x - 400, circles[0].center.y - 400) < 2);
        });
      await test('roundabout-two-clicks', async () => {
        await run(
          `(async()=>{const{createProject}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:1000,height:800};window.miscFixture={p};await __ofmpLoadProjectForTest(p)})()`,
        );
        await click('[data-road-tool="road-roundabout"]');
        await input.click(await at(400, 400));
        await input.move(await at(500, 400));
        await wait();
        await input.click(await at(500, 400));
        await wait();
        assert.equal(
          await run('miscFixture.p.features.length'),
          1,
          'second click must commit the roundabout',
        );
      });
      await test('color-multicolor-icon-keeps-white-detail', async () => {
        await run(
          `(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:1000,height:800};p.extensions.display.recentColors=['#ff00aa'];const f=addFeature(p,'custom_point',[{x:500,y:400}],{style:{color:'#123456',iconSizePx:24,iconSvg:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><circle cx="10" cy="10" r="10" fill="#123456"/><rect x="8" y="8" width="4" height="4" fill="#ffffff"/></svg>'}});window.miscFixture={p,f};await __ofmpLoadProjectForTest(p)})()`,
        );
        await input.click(await at(500, 400));
        await wait();
        await click('[data-recent-color="#ff00aa"]');
        const fills = await run(
          `Array.from(document.querySelectorAll('#scene [data-id="'+miscFixture.f.id+'"] [fill]')).map(e=>getComputedStyle(e).fill)`,
        );
        assert.ok(fills.includes('rgb(255, 0, 170)'), 'primary SVG color must follow object paint');
        assert.ok(fills.includes('rgb(255, 255, 255)'), 'white detail must remain white');
      });
      await test('object-style-color-enters-recent-palette', async () => {
        await run(
          `(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:1000,height:800};const f=addFeature(p,'custom_point',[{x:500,y:400}]);window.miscFixture={p,f};await __ofmpLoadProjectForTest(p)})()`,
        );
        await input.click(await at(500, 400));
        await wait();
        await click('#resetStyle');
        await click('#objectStyle [name="color"]');
        await input.keyDown('Control');
        await input.key('a');
        await input.keyUp('Control');
        await wc.debugger.sendCommand('Input.insertText', { text: '#778833' });
        await input.key('Tab');
        await click('#objectStyleApply');
        assert.equal(await run('miscFixture.p.extensions.display.recentColors?.[0]'), '#778833');
      });
      await test('allowed-independent-label-color-has-an-editor', async () => {
        await run(
          `(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:1000,height:800};p.styles.metro.label.minZoom=0;p.extensions.display.styleRanges.metro=[];p.extensions.stylePolicies.metro={allowColor:false,allowStyle:false,allowWidth:false,allowLabelColor:true};const f=addFeature(p,'metro',[{x:200,y:400},{x:800,y:400}],{name:'独立文字颜色'});window.miscFixture={p,f};await __ofmpLoadProjectForTest(p)})()`,
        );
        await input.click(await at(500, 400));
        await wait();
        assert.ok(
          await run('!!document.querySelector("[data-label=color]")'),
          'allowLabelColor must expose a usable color editor',
        );
        if (await run('document.querySelector("[data-label=color]").getBoundingClientRect().width===0'))
          await click('.property-tabs [data-tab="style"]');
        await click('[data-label="color"]');
        await input.keyDown('Control');
        await input.key('a');
        await input.keyUp('Control');
        await wc.debugger.sendCommand('Input.insertText', { text: '#22aacc' });
        await input.key('Tab');
        await wait();
        assert.equal(await run('miscFixture.f.label.color'), '#22aacc');
        assert.equal(await run('miscFixture.p.extensions.display.recentColors[0]'), '#22aacc');
        assert.equal(
          await run(
            'getComputedStyle(document.querySelector("[data-recent-color=\\"#22aacc\\"]")).backgroundColor',
          ),
          'rgb(34, 170, 204)',
          'text colour memory swatch uses the selected colour',
        );
        assert.ok(
          await run(
            `Array.from(document.querySelectorAll('#scene [data-label="'+miscFixture.f.id+'"]')).some(e=>getComputedStyle(e).fill==='rgb(34, 170, 204)')`,
          ),
        );
      });
      await test('color-hex-input-invalid-value-and-undo', async () => {
        await run(
          `(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:1000,height:800};const f=addFeature(p,'custom_point',[{x:500,y:400}],{style:{color:'#123456'}});window.miscFixture={p,f};await __ofmpLoadProjectForTest(p)})()`,
        );
        await input.click(await at(500, 400));
        await wait();
        const enter = async (text) => {
          await click('#featureColor');
          await input.keyDown('Control');
          await input.key('a');
          await input.keyUp('Control');
          await wc.debugger.sendCommand('Input.insertText', { text });
          await input.key('Tab');
          await wait();
        };
        await enter('#AbC');
        assert.equal(await run('miscFixture.f.style.color'), '#aabbcc');
        await enter('wrong');
        assert.equal(await run('miscFixture.f.style.color'), '#aabbcc');
        await input.click(await at(900, 700));
        await input.keyDown('Control');
        await input.key('z');
        await input.keyUp('Control');
        await wait(350);
        await input.click(await at(500, 400));
        await wait();
        assert.equal(await run('document.getElementById("featureColor").value'), '#123456');
      });
      await test('allowed-object-style-enables-ordinary-point-icon-editing', async () => {
        await run(
          `(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:1000,height:800};p.extensions.display.lodEnabled=false;p.extensions.stylePolicies.fuel={allowColor:false,allowStyle:true,allowLabelColor:false};const f=addFeature(p,'fuel',[{x:500,y:400}],{name:'可单独编辑图标'});window.miscFixture={p,f};await __ofmpLoadProjectForTest(p)})()`,
        );
        await input.click(await at(500, 400));
        await wait();
        if (await run('document.getElementById("resetStyle").getBoundingClientRect().width===0'))
          await click('.property-tabs [data-tab="properties"]');
        assert.equal(
          await run('document.getElementById("resetStyle").textContent'),
          '对象样式…',
          'allowStyle must expose an object style editor, not just a reset action',
        );
        await click('#resetStyle');
        await clickText('#objectStyle .form-tabs button', '图标');
        await click('#objectStyle [name="iconSizePx"]');
        await input.keyDown('Control');
        await input.key('a');
        await input.keyUp('Control');
        await wc.debugger.sendCommand('Input.insertText', { text: '30' });
        await input.key('Tab');
        await click('#objectStyleApply');
        assert.equal(
          await run(
            `import('./src/editor/model/style-resolver.js').then(m=>m.resolvedStyle(miscFixture.p,miscFixture.f,18).iconSizePx)`,
          ),
          30,
        );
        assert.equal(
          await run('document.getElementById("saveObjectLayer")'),
          null,
          'only custom objects can be saved as new layers',
        );
      });
      await test('color-css-svg-main-paint-follows-choice', async () => {
        await run(
          `(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:1000,height:800};p.extensions.display.recentColors=['#ff00aa'];const f=addFeature(p,'custom_point',[{x:500,y:400}],{style:{color:'#123456',iconSizePx:30,iconSvg:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><circle cx="10" cy="10" r="9" style="fill:#123456"/><rect x="8" y="8" width="4" height="4" fill="white"/></svg>'}});window.miscFixture={p,f};await __ofmpLoadProjectForTest(p)})()`,
        );
        await input.click(await at(500, 400));
        await wait();
        await click('[data-recent-color="#ff00aa"]');
        assert.equal(
          await run(
            `getComputedStyle(document.querySelector('#scene [data-id="'+miscFixture.f.id+'"] circle')).fill`,
          ),
          'rgb(255, 0, 170)',
        );
      });
      await test('color-zoom-range-edit-enters-recent-memory', async () => {
        await run(
          `(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:1000,height:800};const f=addFeature(p,'custom_point',[{x:500,y:400}],{styleRanges:[{minZoom:14,maxZoom:24,style:{color:'#123456'}}]});window.miscFixture={p,f};await __ofmpLoadProjectForTest(p)})()`,
        );
        await input.click(await at(500, 400));
        await wait();
        await click('#resetStyle');
        await clickText('#objectStyle .form-tabs button', '显示级别');
        await click('#objectStyle [data-range-field="color"]');
        await input.keyDown('Control');
        await input.key('a');
        await input.keyUp('Control');
        await wc.debugger.sendCommand('Input.insertText', { text: '#3948ab' });
        await input.key('Tab');
        await click('#objectStyleApply');
        assert.equal(await run('miscFixture.p.extensions.display.recentColors?.[0]'), '#3948ab');
        assert.equal(await run('miscFixture.f.styleRanges[0].style.color'), '#3948ab');
      });
      await test('project-layer-save-draw-export-preset-history', async () => {
        await run(
          `(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:1000,height:800};for(const x of [300,700])addFeature(p,'custom_point',[{x,y:400}],{name:'教学楼',style:{color:'#2c91b5',iconSizePx:18}});window.miscFixture={p};await __ofmpLoadProjectForTest(p)})()`,
        );
        await input.click(await at(300, 400));
        await wait();
        const widths = await run(
          'Array.from(document.querySelectorAll("#resetStyle,#saveObjectLayer")).map(e=>e.getBoundingClientRect().width)',
        );
        assert.equal(widths.length, 2);
        assert.ok(Math.abs(widths[0] - widths[1]) < 1, 'the two object actions must have equal width');
        await click('#saveObjectLayer');
        assert.ok(
          !(await run(
            'Array.from(document.querySelector("#customLayerGroup").options).some(o=>o.value==="矢量对象")',
          )),
        );
        await click('#customLayerName');
        await input.keyDown('Control');
        await input.key('a');
        await input.keyUp('Control');
        await wc.debugger.sendCommand('Input.insertText', { text: '项目教学楼' });
        await click('#saveCustomLayerApply');
        await wait();
        const id = await run('miscFixture.p.extensions.customLayers[0].id');
        assert.ok(await run('miscFixture.p.features.every(f=>f.category===' + JSON.stringify(id) + ')'));
        assert.equal(
          await run('document.querySelector("[data-category=\\"' + id + '\\"] .layer-name").textContent'),
          '项目教学楼',
        );
        assert.ok(
          await run('miscFixture.p.extensions.display.favorites.includes(' + JSON.stringify(id) + ')'),
        );
        await click('.property-tabs [data-tab="layer"]');
        await click('.layer-style-button');
        assert.equal(await run('document.querySelector("#layerStyle [name=color]").value'), '#2c91b5');
        await input.key('Escape');
        await click('[data-category="' + id + '"] .layer-name');
        await input.key('Tab');
        await input.click(await at(500, 600));
        await wait();
        assert.equal(await run('miscFixture.p.features.length'), 3);
        assert.equal(await run('miscFixture.p.features.at(-1).category'), id);
        await clickText('.menu-bar > button', '样式');
        await clickText('.popup-menu button', '使用暗黑样式');
        assert.equal(await run('miscFixture.p.styles[' + JSON.stringify(id) + '].color'), '#2c91b5');
        await input.keyDown('Control');
        await input.key('s');
        await input.keyUp('Control');
        await wait(900);
        const saved = await run('miscFixture.p.name+".ofmp"');
        assert.ok(saved, 'native Save writes the project');
        const project = JSON.parse(await fs.readFile(path.join(output, saved), 'utf8'));
        assert.equal(project.extensions.customLayers[0].id, id);
        assert.equal(project.features.length, 3);
        await clickText('.menu-bar > button', '样式');
        await clickText('.popup-menu button', '导出样式…');
        await wait(700);
        const exported = (await fs.readdir(output)).find((name) => name.endsWith('.style'));
        assert.ok(exported);
        const { readStyleFile } = await import(
          require('node:url').pathToFileURL(path.join(root, 'src/editor/model/style-package.js')).href
        );
        const bundle = readStyleFile(new Uint8Array(await fs.readFile(path.join(output, exported))));
        assert.equal(bundle.styles[id], undefined);
        await input.key('Escape');
        for (let n = 0; n < 3; n++) {
          await input.keyDown('Control');
          await input.key('z');
          await input.keyUp('Control');
          await wait(250);
        }
        assert.equal(
          await run('!!document.querySelector("[data-category=\\"' + id + '\\"]")'),
          false,
          'undo restores the original objects and removes the saved layer',
        );
        const area = await run(
          `(()=>{const r=document.querySelector('.inspector').getBoundingClientRect();return{x:Math.floor(r.x),y:Math.floor(r.y),width:Math.ceil(r.width),height:Math.ceil(r.height)}})()`,
        );
        await fs.writeFile(
          path.join(output, 'project-layer-controls.png'),
          (await wc.capturePage(area)).toPNG(),
        );
      });
      for (const kind of ['custom_polygon', 'custom_text'])
        await test('project-layer-drawing-type-' + kind, async () => {
          await run(
            `(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:1000,height:800};const kind=${JSON.stringify(kind)};const points=kind==='custom_text'?[{x:300,y:400}]:Array.from({length:32},(_,i)=>({x:300+70*Math.cos(i*Math.PI/16),y:400+70*Math.sin(i*Math.PI/16)}));const f=addFeature(p,kind,points,{name:'项目'+kind});if(kind==='custom_polygon')f.extensions.circle={center:{x:300,y:400},radius:70};window.miscFixture={p,f};await __ofmpLoadProjectForTest(p)})()`,
          );
          await input.click(await at(kind === 'custom_polygon' ? 230 : 300, 400));
          await wait();
          if (await run('document.getElementById("saveObjectLayer").getBoundingClientRect().width===0'))
            await click('.property-tabs [data-tab="properties"]');
          await click('#saveObjectLayer');
          await click('#saveCustomLayerApply');
          await wait();
          const id = await run('miscFixture.p.extensions.customLayers[0].id');
          await click('.property-tabs [data-tab="layer"]');
          await click('[data-tool="draw"]');
          await input.click(await at(600, 400));
          if (kind === 'custom_polygon') {
            await input.move(await at(680, 400));
            await input.click(await at(680, 400));
          } else {
            await wc.debugger.sendCommand('Input.insertText', { text: '自定义图层文字' });
            await input.key('Enter');
          }
          await wait();
          assert.equal(await run('miscFixture.p.features.at(-1).category'), id);
          assert.equal(await run('miscFixture.p.features.length'), 2);
          if (kind === 'custom_polygon')
            assert.ok(
              Math.abs((await run('miscFixture.p.features.at(-1).extensions.circle.radius')) - 80) < 2,
            );
          else assert.equal(await run('miscFixture.p.features.at(-1).name'), '自定义图层文字');
        });
      await test('legacy-embedded-hillshade-appears-as-independent-image', async () => {
        const source = path.join(output, 'legacy-input.ofmp');
        await fs.copyFile('C:/Users/18169/Downloads/玭城.ofmp', source);
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [source] });
        await run(
          `(async()=>{const loaded=await desktop.openProject();window.miscLegacy=JSON.parse(loaded.data);await __ofmpLoadProjectForTest(miscLegacy)})()`,
        );
        await wait(600);
        assert.ok(
          await run('miscLegacy.references.some(r=>r.kind==="image")'),
          'legacy embedded hillshade must be addressable in the image layer list',
        );
        assert.equal(
          await run(
            'miscLegacy.references.filter(r=>r.svgMarkup).reduce((n,r)=>n+new DOMParser().parseFromString(r.svgMarkup,"image/svg+xml").querySelectorAll("image").length,0)',
          ),
          0,
          'image bytes must leave the SVG source',
        );
        assert.ok(await run('!!document.querySelector("[data-reference-layer]")'));
        const counts = await run(
          'Object.fromEntries(Object.entries(miscLegacy.extensions.engineeringGuides).map(([scope,list])=>[scope,list.length]))',
        );
        assert.deepEqual(counts, { road: 49, rail: 19 });
        await run('__ofmpLoadProjectForTest(miscLegacy)');
        assert.equal(
          await run('miscLegacy.references.filter(r=>r.kind==="image").length'),
          1,
          'migration must be idempotent',
        );
      });
      await test('legacy-planet-image-remains-visible-in-indexed-windows', async () => {
        const result = await run(
          `(async()=>{const{createProject}=await import('./src/editor/model/model.js'),{createPlanet}=await import('./src/planet/project.js'),{importMap,placementBox}=await import('./src/planet/transfer.js'),{archivePlanetEdits,planetWindow}=await import('./src/planet/atlas.js'),{migrateLegacyEmbeddedImages}=await import('./src/editor/import/legacy-images.js');const source=createProject();source.extent={width:1000,height:800};const c=document.createElement('canvas');c.width=c.height=8;c.getContext('2d').fillRect(0,0,8,8);const svg='<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><image width="8" height="8" href="'+c.toDataURL()+'"/></svg>';source.references=[{id:'old-svg',name:'旧地形',kind:'vector',svgMarkup:svg,data:'data:image/svg+xml;base64,'+btoa(svg),x:0,y:0,width:1000,height:800}];const p=createPlanet(),box=placementBox(source,p.extensions.planet,{longitude:30,latitude:25});importMap(p,source,box);archivePlanetEdits(p);await migrateLegacyEmbeddedImages(p);return{stored:Object.values(p.extensions.planetAtlas.references).filter(r=>r.kind==='image').length,visible:planetWindow(p,box).references.filter(r=>r.kind==='image').length}})()`,
        );
        assert.deepEqual(result, { stored: 1, visible: 1 });
      });
      await test('legacy-projected-svg-merge-uses-source-materializer', async () => {
        const result = await run(
          `(async()=>{const{createProject}=await import('./src/editor/model/model.js'),{importProjectFile}=await import('./src/editor/import/project.js');const source=createProject();source.extent={width:1000,height:800};const c=document.createElement('canvas');c.width=c.height=8;const svg='<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><image width="8" height="8" href="'+c.toDataURL()+'"/></svg>';source.references=[{id:'legacy',name:'地形',kind:'vector',svgMarkup:svg,data:'data:image/svg+xml;base64,'+btoa(svg),x:0,y:0,width:1000,height:800,opacity:1,svgProjection:{reference:{},planet:{},box:{}}}];let calls=0;await importProjectFile({text:async()=>JSON.stringify(source)},{getProject:()=>createProject(),edit:fn=>fn(),onDone:()=>{},materializeReference:async(_r,data)=>{calls++;return data}});return calls})()`,
        );
        assert.equal(result, 2, 'source image and SVG must both use the stored geographic materialization');
        await input.key('Escape');
      });
      await test('svg-split-preserves-images-after-metadata', async () => {
        const result = await run(
          `(async()=>{const{parseSVG}=await import('./src/editor/import/import.js'),{separateSVGImages}=await import('./src/editor/import/svg-images.js');const canvas=document.createElement('canvas');canvas.width=canvas.height=8;canvas.getContext('2d').fillRect(0,0,8,8);const doc=parseSVG('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><metadata>editor metadata</metadata><g><rect width="3" height="3"/></g><image width="8" height="8" href="'+canvas.toDataURL()+'"/></svg>');const image=separateSVGImages(doc);return{images:new DOMParser().parseFromString(image,'image/svg+xml').querySelectorAll('image').length,vectorImages:doc.querySelectorAll('image').length}})()`,
        );
        assert.deepEqual(result, { images: 1, vectorImages: 0 });
      });
      await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2));
      console.log(
        JSON.stringify({ output, tests: results.length, failed: results.filter((r) => !r.pass).length }),
      );
      clearTimeout(stop);
      app.exit(results.every((r) => r.pass) ? 0 : 1);
    } catch (error) {
      console.error(error);
      clearTimeout(stop);
      app.exit(1);
    }
  }),
);
require('../../electron/main.cjs');
