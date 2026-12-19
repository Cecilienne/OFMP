const projectRoot = require("../helpers/project-root.cjs");
const { app } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createNativeInput } = require("../helpers/desktop-native-input.cjs");
app.commandLine.appendSwitch('disable-gpu');
const output = path.join(projectRoot, "scripts", '../.desktop-test/layer-tools-map-check-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timeout = setTimeout(() => app.exit(1), 180000);
app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents,
      input = await createNativeInput(wc),
      results = [];
    const run = (s) => wc.executeJavaScript(s),
      wait = (ms = 160) => new Promise((r) => setTimeout(r, ms));
    const rect = (selector) =>
      run(
        `(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height}})()`,
      );
    const button = async (selector) => {
      await run(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'center'})`);
      const r = await rect(selector);
      await input.click({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
      await wait();
    };
    const textButton = async (selector, text) => {
      const r = await run(
        `(()=>{const e=[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.textContent.includes(${JSON.stringify(text)}));if(!e)throw Error('Missing button: '+${JSON.stringify(text)});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
      );
      await input.click(r);
      await wait();
    };
    const at = (x, y) =>
      run(
        `(()=>{const q=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:q.x,y:q.y}})()`,
      );
    const click = async (x, y, opts) => {
      await input.click(await at(x, y), opts);
      await wait();
    };
    const crop = async (name, selector, padding = 0) => {
      const r = await rect(selector);
      await fs.writeFile(
        path.join(output, name + '.png'),
        (
          await wc.capturePage({
            x: Math.floor(r.x - padding),
            y: Math.floor(r.y - padding),
            width: Math.ceil(r.width + 2 * padding),
            height: Math.ceil(r.height + 2 * padding),
          })
        ).toPNG(),
      );
    };
    const state = () => run('window.__ofmpInputDebug()');
    const check = async (name, fn) => {
      if (process.env.OFMP_LAYER_TEST_FILTER && !name.includes(process.env.OFMP_LAYER_TEST_FILTER)) return;
      try {
        await fn();
        results.push({ name, pass: true });
      } catch (e) {
        results.push({ name, pass: false, error: e.message });
        await fs.writeFile(path.join(output, name + '-failure.png'), (await wc.capturePage()).toPNG());
      }
    };
    const load = async (body = '') => {
      await input.key('Escape');
      await run(
        `(async()=>{const {createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.name='图层与地图检查';p.extent={width:600,height:450};p.extensions.display={lodEnabled:false};${body};const t=new DataTransfer();t.items.add(new File([JSON.stringify(p)],'layer-check.ofmp'));const e=document.getElementById('fileOpen');e.files=t.files;e.dispatchEvent(new Event('change'))})()`,
      );
      await wait(450);
    };
    const choose = async (id) => {
      await run(`document.querySelector('[data-category="${id}"] .layer-name').scrollIntoView({block:'center'})`);
      await button(`[data-category="${id}"] .layer-name`);
    };
    const openCheck = async () => {
      await textButton('.menu-bar > button', '工具');
      await textButton('.popup-menu button', '检查地图');
      await wait(700);
    };
    try {
      await fs.mkdir(output, { recursive: true });
      win.setSize(1500, 980);
      await run('void (window.confirm = () => true)');
      await load();
      await check('normal-menu-buttons-without-split-arrows', async () => {
        assert.equal(await run(`document.querySelectorAll('.tool-config-arrow,.tool-config-group').length`), 0);
        const before = await run(`document.getElementById('snap').checked`);
        await button('#snapToolbar');
        assert.equal(await run(`document.getElementById('snap').checked`), before, 'opening must not toggle snapping');
        assert.ok(await run(`document.querySelector('.popup-menu').textContent.includes('启用吸附')`));
        await crop('snap-menu', '.popup-menu');
        await textButton('.popup-menu button', '启用吸附');
        assert.equal(await run(`document.getElementById('snap').checked`), !before);
        await button('#snapToolbar');
        await textButton('.popup-menu button', '启用吸附');
        await button('[data-tool="box"]');
        assert.notEqual((await state()).tool, 'box');
        await crop('box-menu', '.popup-menu');
        await textButton('.popup-menu button', '启用框选');
        assert.equal((await state()).tool, 'box');
        await button('[data-tool="select"]');
        await crop('normal-toolbar', '.canvas-bar');
      });
      await check('layer-only-tab-and-object-last-layer-tab', async () => {
        await load(`addFeature(p,'street',[{x:60,y:100},{x:500,y:100}],{name:'测试路'});`);
        await choose('street');
        let tabs = await run(`[...document.querySelectorAll('.property-tabs button')].map(e=>e.textContent)`);
        assert.ok(tabs.includes('图层'));
        assert.ok(tabs.includes('对象'));
        await button('[data-tab="layer"]');
        assert.equal(await run(`document.querySelector('.layer-properties .layer-property-heading').textContent.includes('居住区道路')`), true);
        const widths = await run(`[...document.querySelectorAll('.layer-property-actions > button')].map(e=>e.getBoundingClientRect().width)`);
        assert.equal(widths.length, 2);
        assert.ok(Math.abs(widths[0] - widths[1]) < 1, 'layer action buttons must have equal widths: ' + widths);
        await crop('layer-selected', 'aside.inspector');
        await click(250, 100);
        tabs = await run(`[...document.querySelectorAll('.property-tabs button')].map(e=>e.textContent)`);
        assert.ok(tabs.includes('对象'));
        assert.equal(tabs.at(-1), '图层');
        await button('[data-tab="layer"]');
        assert.deepEqual(await run(`[...document.querySelectorAll('.property-tab-pane:not([hidden]) .layer-property-actions button')].map(e=>e.textContent)`),
          ['图层样式', '类别样式']);
        await crop('object-layer-tab', 'aside.inspector');
        await button('[data-tab="properties"]');
        assert.ok(await run(`document.getElementById('featureName')`));
      });
      await check('mixed-selection-exposes-both-corresponding-layers', async () => {
        await load(
          `addFeature(p,'street',[{x:60,y:100},{x:500,y:100}]);addFeature(p,'river',[{x:60,y:250},{x:500,y:250}]);`,
        );
        await click(250, 100);
        await click(250, 250, { modifiers: ['control'] });
        assert.equal((await state()).selected.length, 2);
        await button('[data-tab="layer"]');
        assert.equal(await run(`document.querySelectorAll('.layer-properties section').length`), 2);
        await crop('mixed-layers', 'aside.inspector');
      });
      await check('name-generator-neutral-gray-popover', async () => {
        await load(`addFeature(p,'street',[{x:100,y:180},{x:400,y:180}],{name:'地名测试'});`);
        await click(250, 180);
        await button('[data-tab="properties"]');
        await button('[data-name-generator-target="featureName"]');
        for (let i = 0; i < 40; i++) {
          if (await run(`document.querySelectorAll('.name-generator-result').length > 0`)) break;
          await wait(100);
        }
        assert.ok(await run(`document.querySelectorAll('.name-generator-result').length > 0`));
        const tones = await run(`['.name-generator-popover','.name-generator-options select','.name-generator-result'].map(s=>getComputedStyle(document.querySelector(s)).backgroundColor.match(/[0-9.]+/g).slice(0,3).map(Number))`);
        assert.ok(tones.every(rgb => Math.max(...rgb) - Math.min(...rgb) <= 10), 'neutral gray surfaces: ' + JSON.stringify(tones));
        await crop('name-generator-gray', '.name-generator-popover');
        await button('[data-name-generator-close]');
      });
      await check('scale-real-pixel-centres', async () => {
        const errors = await run(
          `[...document.querySelectorAll('.scale text')].map(e=>{const r=e.getBoundingClientRect(),q=new DOMPoint(Number(e.getAttribute('x')),0).matrixTransform(e.getScreenCTM());return Math.abs(r.x+r.width/2-q.x)})`,
        );
        assert.equal(errors.length, 6);
        assert.ok(
          errors.every((e) => e < 0.5),
          JSON.stringify(errors),
        );
        await crop('scale-centred', '.scale');
      });
      await check('water-drawing-snaps-to-another-water-category', async () => {
        await load(
          `p.extensions.display.favorites=['river','stream'];addFeature(p,'river',[{x:60,y:150},{x:450,y:150}]);`,
        );
        await choose('stream');
        await input.key('Tab');
        await click(100, 280);
        await click(250, 152);
        await input.key('Enter');
        const f = (await state()).featureNodes.find((f) => f.category === 'stream');
        assert.ok(f);
        assert.ok(Math.abs(f.points.at(-1).y - 150) < 1e-7);
        await crop('water-cross-category-snap', '#viewport');
        await button('[data-tool="select"]');
      });
      await check('water-node-drag-shares-policy-and-same-layer-restriction', async () => {
        const fixture = `addFeature(p,'river',[{x:60,y:150},{x:450,y:150}]);addFeature(p,'stream',[{x:100,y:280},{x:240,y:190}]);`;
        await load(fixture);
        await click(170, 235);
        await input.drag(await at(240, 190), await at(250, 152));
        let stream = (await state()).featureNodes.find((f) => f.category === 'stream');
        assert.ok(Math.abs(stream.points.at(-1).y - 150) < 1e-7);
        await load(fixture);
        await button('#snapToolbar');
        await textButton('.popup-menu button', '仅同一子图层');
        await click(170, 235);
        await input.drag(await at(240, 190), await at(250, 152));
        stream = (await state()).featureNodes.find((f) => f.category === 'stream');
        assert.ok(Math.abs(stream.points.at(-1).y - 150) > 0.5);
        await button('#snapToolbar');
        await textButton('.popup-menu button', '仅同一子图层');
      });
      await check('smart-source-J-merges-derived-paths', async () => {
        await load(
          `const config={extensions:{smartRoad:{enabled:true,mode:'divided',forwardWidth:8,backwardWidth:8,medianWidth:3,sideLeft:false,sideRight:false}}};const a=addFeature(p,'primary',[{x:60,y:180},{x:180,y:180},{x:300,y:180}],structuredClone(config));const b=addFeature(p,'primary',[{x:300,y:180},{x:420,y:180},{x:540,y:180}],structuredClone(config));const {deriveSmartProject}=await import('./src/smart-roads/model/derived-project.js');const {detachRoadPart}=await import('./src/smart-roads/model/detach-part.js');const scene=deriveSmartProject(p);for(const f of scene.features.filter(f=>['forward','backward'].includes(f.extensions?.smartPart?.band)))detachRoadPart(p,scene,f);`,
        );
        await click(130, 180);
        await click(460, 180, { modifiers: ['control'] });
        assert.equal((await state()).selected.length, 2);
        await input.key('j');
        await wait(300);
        const s = await state();
        assert.equal(s.featureNodes.filter((f) => f.smart).length, 1);
        assert.equal(s.featureNodes.filter((f) => f.part === 'main').length, 2);
        await crop('smart-family-merged', '#viewport');
      });
      const issuesFixture = `addFeature(p,'street',[{x:100,y:120},{x:300,y:120}],{name:'保留路名'});addFeature(p,'street',[{x:300,y:120},{x:200,y:120},{x:100,y:120}]);addFeature(p,'river',[{x:80,y:280},{x:180,y:280},{x:180,y:280},{x:350,y:330}]);`;
      await check('map-check-marker-clears-on-close-and-tab-change', async () => {
        await load(issuesFixture);
        await openCheck();
        await textButton('[data-check-issue]', '相邻重复节点');
        assert.equal(await run(`document.querySelectorAll('[data-map-check-marker]').length`), 1);
        await button('#closeAdvanced');
        assert.equal(await run(`document.querySelectorAll('[data-map-check-marker]').length`), 0, 'closing checker must clear marker');
        await openCheck();
        await textButton('[data-check-issue]', '相邻重复节点');
        await button('[data-advanced-tab="history"]');
        assert.equal(await run(`document.querySelectorAll('[data-map-check-marker]').length`), 0, 'leaving checker must clear marker');
        await button('#closeAdvanced');
      });
      await check('map-check-error-uses-shared-red-cross', async () => {
        await load(`addFeature(p,'building',[{x:100,y:100},{x:350,y:300},{x:100,y:300},{x:350,y:100}]);`);
        await openCheck();
        await textButton('[data-check-issue]', '存在自交');
        assert.equal(await run(`document.querySelector('[data-map-check-marker] text').textContent`), '×');
        assert.equal(await run(`document.querySelector('[data-map-check-marker] text').getAttribute('fill')`), '#ae4236');
        await crop('issue-marker-error', '[data-map-check-marker]', 40);
        await button('#closeAdvanced');
      });
      await check('map-check-locates-and-one-click-repairs-with-undo', async () => {
        await load(issuesFixture);
        await openCheck();
        assert.equal(await run(`document.querySelectorAll('[data-check-fix]').length`), 2);
        await textButton('[data-check-issue]', '相邻重复节点');
        assert.ok(await run(`document.querySelector('[data-map-check-marker]')`));
        assert.ok(await run(`document.querySelector('[data-map-check-marker] text').textContent.match(/[!×]/)`));
        const markerWidth = (await rect('[data-map-check-marker]')).width;
        assert.ok(markerWidth < 22, 'compact shared engineering marker: ' + markerWidth);
        await crop('issue-marker-detail', '[data-map-check-marker]', 40);
        await crop('issue-location', '#viewport');
        await crop('map-check-results', '#advancedPanel');
        const repeated = await run(
          `[...document.querySelectorAll('[data-check-issue]')].find(e=>e.textContent.includes('相邻重复节点')).dataset.checkIssue`,
        );
        await button(`[data-check-fix="${repeated}"]`);
        await wait(650);
        assert.equal((await state()).featureNodes.find((f) => f.category === 'river').nodes, 3);
        assert.equal(await run(`document.querySelectorAll('[data-map-check-marker]').length`), 0);
        await textButton('[data-check-issue]', '完全重叠');
        await crop('duplicate-location', '#viewport');
        const duplicate = await run(
          `[...document.querySelectorAll('[data-check-issue]')].find(e=>e.textContent.includes('完全重叠')).dataset.checkIssue`,
        );
        await button(`[data-check-fix="${duplicate}"]`);
        await wait(650);
        assert.equal((await state()).featureCount, 2);
        assert.ok((await state()).featureNodes.some((f) => f.name === '保留路名'));
        assert.equal(await run(`document.querySelectorAll('[data-check-fix]').length`), 0);
        await crop('map-check-repaired', '#advancedPanel');
        await input.keyDown('Control');
        await input.key('z');
        await input.keyUp('Control');
        await wait();
        assert.equal((await state()).featureCount, 3);
      });
      await check('map-check-empty-smart-road', async () => {
        await load(`
          const {deriveSmartProject}=await import('./src/smart-roads/model/derived-project.js');
          const road=y=>addFeature(p,'primary',[{x:60,y},{x:500,y}],{extensions:{smartRoad:{enabled:true,mode:'undivided',forwardWidth:5,backwardWidth:5}}});
          const empty=road(100); road(200);
          empty.extensions.smartRoadRemovedMembers=deriveSmartProject(p).smartBands.get(empty.id).map(f=>({band:f.extensions.smartPart.band,from:0,to:1}));
        `);
        await openCheck();
        const row = await run(`[...document.querySelectorAll('[data-check-issue]')].find(e=>e.textContent.includes('智能道路没有派生道路'))?.dataset.checkIssue`);
        assert.ok(row);
        await button(`[data-check-fix="${row}"]`);
        assert.equal(await run(`[...document.querySelectorAll('[data-check-issue]')].some(e=>e.textContent.includes('智能道路没有派生道路'))`), false);
        assert.equal((await state()).featureNodes.filter(f=>f.category==='primary').length, 1);
      });
      await check('map-check-row-text-contrast', async () => {
        await load(issuesFixture);
        await openCheck();
        const contrast = await run(
          `(()=>{const e=document.querySelector('[data-check-issue]'),s=getComputedStyle(e);const brightness=c=>c.match(/[0-9.]+/g).slice(0,3).reduce((a,b)=>a+Number(b),0)/3;return Math.abs(brightness(s.color)-brightness(s.backgroundColor))})()`,
        );
        assert.ok(contrast > 80, 'issue text must contrast with row background: ' + contrast);
      });
      await check('map-check-panel-overlays-canvas-controls', async () => {
        await load(issuesFixture);
        await openCheck();
        const covered = await run(`(()=>{
        const panel=document.getElementById('advancedPanel'),a=panel.getBoundingClientRect();
        return [...document.querySelectorAll('.zoom,.active-layer-badge,#hint')].every(e=>{
          const b=e.getBoundingClientRect(),left=Math.max(a.left,b.left),right=Math.min(a.right,b.right),
            top=Math.max(a.top,b.top),bottom=Math.min(a.bottom,b.bottom);
          return left>=right||top>=bottom||panel.contains(document.elementFromPoint((left+right)/2,(top+bottom)/2));
        });
      })()`);
        assert.ok(covered, 'canvas controls must not cover the map-check panel');
        await crop('map-check-panel-overlay', '#advancedPanel');
      });
      await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2));
      console.log(JSON.stringify({ output, results }, null, 2));
      clearTimeout(timeout);
      app.exit(results.some((r) => !r.pass) ? 1 : 0);
    } catch (e) {
      console.error(e.stack);
      clearTimeout(timeout);
      app.exit(1);
    }
  }),
);
require("../../electron/main.cjs");
