const path = require('node:path'),
  fs = require('node:fs/promises'),
  assert = require('node:assert/strict');
const { app } = require('electron');
const root = require('../helpers/project-root.cjs');
const { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const output = path.join(root, '.desktop-test', 'editor-entry-audit-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timer = setTimeout(() => app.exit(2), 240000);
app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents,
      input = await createNativeInput(wc),
      run = (c) => wc.executeJavaScript(c),
      wait = (ms = 180) => new Promise((r) => setTimeout(r, ms)),
      results = [];
    const at = (x, y) =>
      run(
        `(()=>{const q=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return {x:q.x,y:q.y}})()`,
      );
    const button = async (selector) => {
      const q = await run(
        `(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Missing '+${JSON.stringify(selector)});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
      );
      await input.click(q);
      await wait();
    };
    const choose = async (id) => {
      await run(
        `document.querySelector('[data-category="'+${JSON.stringify(id)}+'"] .layer-name').scrollIntoView({block:'center'})`,
      );
      await button('[data-category="' + id + '"] .layer-name');
    };
    const textButton = async (text) => {
      const q = await run(
        `(()=>{const e=[...document.querySelectorAll('button')].find(e=>(e.querySelector('span')?.textContent||e.textContent).trim()===${JSON.stringify(text)}&&e.getBoundingClientRect().width);if(!e)throw Error('Missing button '+${JSON.stringify(text)});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
      );
      await input.click(q);
      await wait();
    };
    const load = async (extra = '') => {
      await input.key('Escape');
      if (await run(`!document.getElementById('engineeringOptions').hidden`))
        await button('#engineeringCancel');
      await run(
        `(async()=>{const {createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:1000,height:800};p.extensions.display={...p.extensions.display,lodEnabled:false,objectDragModifier:''};p.defaults.primary={smartRoadEnabled:false};window.fixture={p,addFeature};${extra};await window.__ofmpLoadProjectForTest(p)})()`,
      );
      await wait();
    };
    const check = async (name, fn) => {
      if (process.env.OFMP_ENTRY_FILTER && !name.includes(process.env.OFMP_ENTRY_FILTER)) return;
      try {
        await fn();
        results.push({ name, pass: true });
      } catch (e) {
        results.push({
          name,
          pass: false,
          error: e.stack,
          state: await run(
            `({debug:window.__ofmpInputDebug(),selection:window.__ofmpSelectionSummary(),dialogs:[...document.querySelectorAll('dialog[open]')].map(e=>e.id),toast:document.getElementById('toast').textContent})`,
          ),
        });
        await fs.writeFile(
          path.join(output, name.replace(/[^a-z0-9]/gi, '-') + '-failure.png'),
          (await wc.capturePage()).toPNG(),
        );
      } finally {
        await input.keyUp('Shift');
        await input.keyUp('Control');
      }
    };
    const shot = async (name, selector = '.inspector') => {
      const r = await run(
        `(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(),x=Math.max(0,Math.floor(r.x)-8),y=Math.max(0,Math.floor(r.y)-8);return{x,y,width:Math.min(innerWidth,Math.ceil(r.right)+8)-x,height:Math.min(innerHeight,Math.ceil(r.bottom)+8)-y}})()`,
      );
      await fs.writeFile(path.join(output, name + '.png'), (await wc.capturePage(r)).toPNG());
    };
    try {
      await fs.mkdir(output, { recursive: true });
      win.setSize(1500, 1000);
      wc.focus();
      await wait(700);
      await check('engineering checkbox text left and no criteria', async () => {
        await load();
        await input.key('e');
        const state = await run(
          `(()=>{const row=document.querySelector('.engineering-simplify-toggle'),r=row.querySelector('input').getBoundingClientRect();const range=document.createRange();range.selectNodeContents([...row.childNodes].find(n=>n.nodeType===3));const t=range.getBoundingClientRect();return{input:r.x,text:t.x,criteria:!!document.querySelector('.engineering-criteria')}})()`,
        );
        await shot('engineering-panel', '.engineering-editor');
        assert.ok(state.text < state.input, JSON.stringify(state));
        assert.equal(state.criteria, false);
      });
      await check('engineering output lock exists and uses shared icon', async () => {
        assert.ok(
          await run(`!!document.querySelector('#engineeringOutputLock svg.ui-icon')`),
          'output layer lock missing',
        );
      });
      await check(
        'engineering lock retains output then unlock follows current layer immediately',
        async () => {
          await load(
            `addFeature(p,'primary',[{x:100,y:100},{x:900,y:100}]);addFeature(p,'street',[{x:100,y:150},{x:900,y:150}]);p.extensions.engineeringGuides={road:[{id:'guide',type:'line',a:{x:100,y:500},b:{x:900,y:500}}],rail:[]};`,
          );
          await choose('primary');
          await input.key('e');
          await button('#engineeringOutputLock');
          await choose('street');
          assert.ok(
            await run(`document.querySelector('.engineering-output-layer').textContent.includes('主干道')`),
          );
          await button('[data-engineering-guide="select"]');
          await input.click(await at(450, 500));
          await button('[data-engineering-guide="path"]');
          let s = await run('window.__ofmpInputDebug()');
          assert.equal(s.featureNodes.filter((f) => f.category === 'primary').length, 2, JSON.stringify(s));
          await button('#engineeringOutputLock');
          assert.ok(
            await run(
              `document.querySelector('.engineering-output-layer').textContent.includes('居住区道路')`,
            ),
          );
          assert.equal(
            await run(`document.querySelector('#engineeringOutputLock').getAttribute('aria-pressed')`),
            'false',
          );
          await shot('engineering-output-controls', '.engineering-editor');
        },
      );
      await check('SVG path and text have no layer style entry', async () => {
        for (const category of ['svg_path', 'svg_text']) {
          await load(
            `const f=addFeature(p,${JSON.stringify(category)},[{x:200,y:300},{x:800,y:300}]);window.fixture.id=f.id;`,
          );
          await run(
            `document.querySelector('[data-category="'+${JSON.stringify(category)}+'"] .layer-name').scrollIntoView({block:'center'})`,
          );
          await button('[data-category="' + category + '"] .layer-name');
          // Active SVG category is read from the actual selection; inspect the layer tab.
          const tabs = await run(
            `Array.from(document.querySelectorAll('.property-tabs button')).map(e=>({text:e.textContent,html:e.outerHTML}))`,
          );
          await button('[data-tab="layer"]');
          assert.equal(
            await run(
              `!!Array.from(document.querySelectorAll('.layer-style-button')).find(e=>e.getBoundingClientRect().width)`,
            ),
            false,
            category + ' ' + JSON.stringify(tabs),
          );
        }
      });
      await check('point menu disables path-only operations', async () => {
        await load(`addFeature(p,'custom_point',[{x:450,y:300}]);`);
        await input.click(await at(450, 300), { button: 'right' });
        await input.key('Escape');
        await textButton('编辑');
        const states = await run(
          `Object.fromEntries([...document.querySelectorAll('.popup-menu button')].map(e=>[e.querySelector('span').textContent,e.disabled]))`,
        );
        for (const text of ['反转线方向', '继续绘制', '拆分线路', '删除选中节点'])
          assert.equal(states[text], true, text + ' ' + JSON.stringify(states));
        await input.key('Escape');
      });
      for (const category of ['custom_point', 'label_suburb', 'custom_line', 'custom_polygon'])
        for (const action of ['复制', '剪切'])
          await check('menu ' + category + ' ' + action, async () => {
            await load(
              `const f=addFeature(p,${JSON.stringify(category)},${category === 'custom_polygon' ? '[{x:350,y:250},{x:550,y:250},{x:550,y:450},{x:350,y:450}]' : category === 'custom_line' ? '[{x:100,y:300},{x:900,y:300}]' : '[{x:450,y:300}]'},{name:'菜单样本',style:{color:'#f08432',widthM:4,iconSizePx:18}});`,
            );
            await input.click(await at(450, category === 'custom_polygon' ? 250 : 300), { button: 'right' });
            await input.key('Escape');
            await textButton('编辑');
            await textButton(action);
            assert.equal((await run('window.__ofmpInputDebug()')).featureCount, action === '复制' ? 1 : 0);
            await textButton('编辑');
            await textButton('原位粘贴');
            await wait(300);
            const s = await run('window.__ofmpInputDebug()');
            assert.equal(s.featureCount, action === '复制' ? 2 : 1, JSON.stringify(s));
            assert.ok(s.featureNodes.every((f) => f.category === category && f.name === '菜单样本'));
          });
      for (const category of ['custom_point', 'custom_line', 'custom_polygon'])
        await check('native custom drawing remembers ' + category, async () => {
          await load(
            `const f=addFeature(p,${JSON.stringify(category)},${category === 'custom_polygon' ? '[{x:100,y:100},{x:200,y:100},{x:150,y:200}]' : category === 'custom_line' ? '[{x:100,y:100},{x:200,y:100}]' : '[{x:100,y:100}]'},{style:{color:'#fa7138',widthM:9,iconSizePx:21,pattern:'dashed'}});`,
          );
          await choose(category);
          await input.key('Tab');
          await input.click(await at(450, 350));
          if (category !== 'custom_point') {
            await input.click(await at(650, 350));
            if (category === 'custom_polygon') await input.click(await at(550, 550));
            await input.key('Enter');
          }
          await wait(300);
          const features = await run(
            `window.fixture.p.features.map(f=>({category:f.category,style:f.style}))`,
          );
          assert.equal(features.length, 2, JSON.stringify(features));
          assert.equal(features[1].style.color, '#fa7138');
          if (category === 'custom_line') assert.equal(features[1].style.widthM, 9);
        });
      for (const entry of ['menu', 'context'])
        for (const category of ['custom_point', 'custom_line', 'custom_polygon'])
          await check('audit duplicate ' + entry + ' ' + category, async () => {
            await load(
              `addFeature(p,${JSON.stringify(category)},${category === 'custom_polygon' ? '[{x:350,y:250},{x:550,y:250},{x:550,y:450},{x:350,y:450}]' : category === 'custom_line' ? '[{x:100,y:300},{x:900,y:300}]' : '[{x:450,y:300}]'},{name:'副本样本',style:{color:'#f08432',widthM:4,iconSizePx:18}});`,
            );
            await input.click(await at(450, category === 'custom_polygon' ? 250 : 300), { button: 'right' });
            if (entry === 'menu') {
              await input.key('Escape');
              await textButton('编辑');
            }
            await textButton('创建副本');
            const s = await run('window.__ofmpInputDebug()');
            assert.equal(s.featureCount, 2, JSON.stringify(s));
            assert.ok(s.featureNodes.every((f) => f.category === category && f.name === '副本样本'));
          });
      for (const category of ['custom_point', 'custom_line', 'custom_polygon'])
        await check('audit menu delete ' + category, async () => {
          await load(
            `addFeature(p,${JSON.stringify(category)},${category === 'custom_polygon' ? '[{x:350,y:250},{x:550,y:250},{x:550,y:450},{x:350,y:450}]' : category === 'custom_line' ? '[{x:100,y:300},{x:900,y:300}]' : '[{x:450,y:300}]'});`,
          );
          await input.click(await at(450, category === 'custom_polygon' ? 250 : 300), { button: 'right' });
          await input.key('Escape');
          await textButton('编辑');
          await textButton('删除对象');
          assert.equal((await run('window.__ofmpInputDebug()')).featureCount, 0);
        });
      for (const entry of ['menu', 'context'])
        await check('audit split ' + entry, async () => {
          await load(`addFeature(p,'custom_line',[{x:100,y:300},{x:450,y:300},{x:900,y:300}]);`);
          await input.click(await at(450, 300), { button: 'right' });
          if (entry === 'menu') {
            await input.key('Escape');
            await textButton('编辑');
            await textButton('拆分线路');
          } else await textButton('在选中节点拆线');
          const s = await run('window.__ofmpInputDebug()');
          assert.equal(s.featureCount, 2, JSON.stringify(s));
          assert.ok(s.featureNodes.every((f) => f.nodes === 2));
        });
      await check('audit polygon context reverse', async () => {
        await load(
          `addFeature(p,'custom_polygon',[{x:350,y:250},{x:550,y:250},{x:550,y:450},{x:350,y:450}]);`,
        );
        await input.click(await at(450, 250), { button: 'right' });
        await textButton('反转节点顺序');
        const s = await run('window.__ofmpInputDebug()');
        assert.deepEqual(s.featureNodes[0].points[0], { x: 350, y: 450 });
      });
      await check('smooth buttons share appearance and centered text', async () => {
        await load(`addFeature(p,'custom_line',[{x:100,y:300},{x:400,y:320},{x:700,y:300}]);`);
        assert.ok(await run(`window.__ofmpHitDebug({x:250,y:310})`), 'line must be hit before selecting');
        await input.click(await at(250, 310), { button: 'right' });
        await input.key('Escape');
        await wait(350);
        await input.key('h');
        await wait();
        const state = await run(
          `['smoothDialogApply','smoothAndSimplifyApply'].map(id=>{const e=document.getElementById(id),s=getComputedStyle(e);return {background:s.backgroundColor,color:s.color,textAlign:s.textAlign,width:e.clientWidth,scroll:e.scrollWidth}})`,
        );
        await shot('smooth-dialog', '#smoothDialog');
        assert.equal(state[1].background, state[0].background);
        assert.equal(state[1].textAlign, 'center');
        assert.ok(state[1].scroll <= state[1].width);
      });
      for (const action of ['复制', '剪切'])
        await check('point context ' + action, async () => {
          await load(
            `const f=addFeature(p,'custom_point',[{x:450,y:300}],{name:'测试点',style:{color:'#ff00ff',iconSizePx:18}});window.fixture.id=f.id;`,
          );
          await input.click(await at(450, 300), { button: 'right' });
          await textButton(action);
          assert.equal(
            (await run(`window.__ofmpInputDebug()`)).featureCount,
            action === '复制' ? 1 : 0,
            'cut must delete the original before paste',
          );
          assert.ok(
            !(await run(`document.getElementById('toast').textContent.includes('至少选择两个节点')`)),
          );
          await input.keyDown('Control');
          await input.key('v');
          await input.keyUp('Control');
          await wait(350);
          const s = await run(`window.__ofmpInputDebug()`);
          assert.equal(s.featureCount, action === '复制' ? 2 : 1, JSON.stringify(s));
          assert.ok(s.featureNodes.every((f) => f.category === 'custom_point'));
        });
      await check('context copy after changing from point node to another line', async () => {
        await load(
          `addFeature(p,'custom_point',[{x:200,y:200}],{name:'先选点'});addFeature(p,'custom_line',[{x:100,y:400},{x:900,y:400}],{name:'后选线'});`,
        );
        await input.click(await at(200, 200), { button: 'right' });
        await input.key('Escape');
        assert.equal(
          (await run(`window.__ofmpHitDebug({x:450,y:400})`))?.category,
          'custom_line',
          'must hit the new context target',
        );
        await input.click(await at(450, 400), { button: 'right' });
        await textButton('复制');
        await input.keyDown('Control');
        await input.key('v');
        await input.keyUp('Control');
        await wait(300);
        const s = await run(`window.__ofmpInputDebug()`);
        assert.equal(s.featureNodes.filter((f) => f.name === '后选线').length, 2, JSON.stringify(s));
      });
      for (const type of ['custom_point', 'label_suburb', 'custom_polygon'])
        await check(type + ' retains name during drag', async () => {
          await load(
            `const f=addFeature(p,${JSON.stringify(type)},${type === 'custom_polygon' ? '[{x:350,y:250},{x:550,y:250},{x:550,y:450},{x:350,y:450}]' : '[{x:450,y:300}]'},{name:'名称保留测试',label:{sizePx:18,minZoom:0},style:{color:'#ff00ff',iconSizePx:18}});window.fixture.id=f.id;`,
          );
          await input.click(await at(450, 300));
          await wait(300);
          const from = await at(type === 'custom_polygon' ? 350 : 450, type === 'custom_polygon' ? 250 : 300),
            to = { x: from.x + 35, y: from.y + 25 };
          if (type === 'custom_polygon') await input.keyDown('Shift');
          await input.move(from);
          await input.down(from);
          await input.move(to, 1);
          await wait(220);
          const state = await run(
            `({debug:window.__ofmpInputDebug(),labels:[...document.querySelectorAll('#scene [data-label="'+window.fixture.id+'"]')].map(e=>({visibility:getComputedStyle(e).visibility,text:e.textContent}))})`,
          );
          await shot('drag-' + type, '#viewport');
          await input.up(to);
          assert.ok(
            state.labels.some((l) => l.visibility !== 'hidden' && l.text.includes('名称保留测试')),
            JSON.stringify(state),
          );
        });
      for (const selectedRoad of [false, true])
        await check('point above smart carriageway drag ' + selectedRoad, async () => {
          await load(
            `p.defaults.primary={smartRoadEnabled:true};const road=addFeature(p,'primary',[{x:100,y:300},{x:900,y:300}],{extensions:{smartRoad:{enabled:true,version:2,mode:'undivided',forwardWidth:20,backwardWidth:20,medianWidth:4}}});const {crossSection}=await import('./src/smart-roads/geometry/cross-section.js');const band=crossSection(p,road,40).find(b=>b.id==='forward');const f=addFeature(p,'custom_point',[{x:450,y:300+band.offset}],{name:'上方点',style:{iconSizePx:18,color:'#ff00ff'}});window.fixture.id=f.id;window.fixture.road=road.id;window.fixture.y=300+band.offset;`,
          );
          if (selectedRoad) {
            await input.click(await at(400, 300));
            await wait(350);
          }
          const y = await run('window.fixture.y');
          const from = await at(450, y);
          await input.drag(from, { x: from.x + 35, y: from.y + 25 });
          const state = await run(`window.__ofmpInputDebug()`),
            point = state.featureNodes.find((f) => f.id === undefined); // actual id read below
          const actual = await run(
            `(()=>{const f=window.fixture.p.features.find(f=>f.id===window.fixture.id);return f&&window.fixture.p.nodes[f.nodes[0]]})()`,
          );
          assert.ok(
            actual && Math.hypot(actual.x - 450, actual.y - y) > 10,
            JSON.stringify({ actual, state }),
          );
          const road = state.featureNodes.find((f) => f.smart);
          assert.deepEqual(road.points, [
            { x: 100, y: 300 },
            { x: 900, y: 300 },
          ]);
        });
      await check('junction tools have no width control', async () => {
        for (const mode of ['road-join', 'road-connector', 'road-roundabout']) {
          await load();
          await button('[data-road-tool="' + mode + '"]');
          assert.equal(
            await run(
              `Array.from(document.querySelectorAll('.road-junction-editor label')).some(e=>e.textContent.includes('道路宽度'))`,
            ),
            false,
            mode,
          );
        }
      });
      await check('drag point whose name was previously suppressed by collision', async () => {
        await load(
          `for(const y of [270,350])addFeature(p,'custom_point',[{x:450,y}],{name:'遮挡对照',style:{iconSizePx:2},label:{position:'center',sizePx:48,priority:100}});const f=addFeature(p,'custom_point',[{x:450,y:300}],{name:'拖动名称',style:{iconSizePx:18,color:'#ff00ff'},label:{sizePx:18,priority:0}});window.fixture.id=f.id;`,
        );
        assert.equal(
          await run(`document.querySelectorAll('#scene [data-label="'+window.fixture.id+'"]').length`),
          0,
          'fixture must start with a genuinely collision-suppressed name',
        );
        const from = await at(450, 300),
          to = await at(750, 300);
        await input.move(from);
        await input.down(from);
        await input.move(to, 1);
        await wait(250);
        const labels = await run(
          `[...document.querySelectorAll('#scene [data-label="'+window.fixture.id+'"]')].map(e=>getComputedStyle(e).visibility)`,
        );
        await fs.writeFile(
          path.join(output, 'drag-revealed-name.png'),
          (
            await wc.capturePage({
              x: Math.round(to.x - 140),
              y: Math.round(to.y - 70),
              width: 280,
              height: 140,
            })
          ).toPNG(),
        );
        await input.up(to);
        assert.ok(
          labels.some((value) => value !== 'hidden'),
          JSON.stringify(labels),
        );
      });
      await check('roundabout uses current layer remembered width', async () => {
        await load(`p.defaults.tertiary={smartRoadEnabled:false,style:{widthM:13}};`);
        await button('[data-road-tool="road-roundabout"]');
        await input.click(await at(450, 350));
        await input.move(await at(530, 350));
        await input.click(await at(530, 350));
        await input.key('Enter');
        await wait(350);
        const state = await run(`window.fixture.p.features.map(f=>({category:f.category,style:f.style}))`);
        assert.equal(state.length, 1, JSON.stringify(state));
        assert.equal(state[0].style.widthM, 13);
      });
      await check('connector uses current layer remembered width', async () => {
        await load(
          `p.defaults.service={smartRoadEnabled:false,style:{widthM:17}};addFeature(p,'service',[{x:100,y:300},{x:900,y:300}],{properties:{oneway:'yes'}});addFeature(p,'service',[{x:450,y:100},{x:450,y:600}],{properties:{oneway:'yes'}});`,
        );
        await button('[data-road-tool="road-connector"]');
        await input.click(await at(250, 300));
        await input.click(await at(450, 500));
        await input.move(await at(450, 300));
        await wait(250);
        assert.ok(await run(`document.querySelector('[data-road-junction-preview="road-connector"] path')`));
        await input.key('Enter');
        await wait(350);
        const s = await run(`window.fixture.p.features.map(f=>({style:f.style,extensions:f.extensions}))`);
        assert.equal(s.length, 3, JSON.stringify(s));
        assert.equal(s[2].style.widthM, 17);
      });
      for (const endpoint of [true, false])
        await check('native derived snap endpoint only ' + endpoint, async () => {
          await load(
            `const source=addFeature(p,'primary',[{x:100,y:300},{x:390,y:300},{x:900,y:300}],{extensions:{smartRoad:{enabled:true,version:2,mode:'undivided',forwardWidth:40,backwardWidth:40,medianWidth:20}}});addFeature(p,'primary',${endpoint ? '[{x:400,y:330},{x:700,y:500}]' : '[{x:300,y:330},{x:400,y:330},{x:500,y:330}]'},{extensions:{ordinaryRoad:true}});window.fixture.source=source.id;`,
          );
          await input.click(await at(390, 300));
          await wait(350);
          await input.drag(await at(390, 300), await at(402, 302));
          const point = await run(
            `(()=>{const f=window.fixture.p.features.find(f=>f.id===window.fixture.source);return window.fixture.p.nodes[f.nodes[1]]})()`,
          );
          const delta = Math.hypot(point.x - 400, point.y - 300);
          if (endpoint) assert.ok(delta < 0.001, JSON.stringify(point));
          else assert.ok(delta > 1, JSON.stringify(point));
        });
      await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2));
      console.log(JSON.stringify({ output, results }));
      clearTimeout(timer);
      app.exit(results.some((r) => !r.pass) ? 1 : 0);
    } catch (e) {
      console.error(e.stack);
      clearTimeout(timer);
      app.exit(1);
    }
  }),
);
require('../../electron/main.cjs');
