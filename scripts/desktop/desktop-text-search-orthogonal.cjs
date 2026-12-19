const path = require('node:path'),
  fs = require('node:fs/promises'),
  assert = require('node:assert/strict');
const { app } = require('electron'),
  root = require('../helpers/project-root.cjs');
const { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const output = path.join(root, '.desktop-test', 'text-search-orthogonal-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timeout = setTimeout(() => app.exit(2), 240000);
app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents,
      input = await createNativeInput(wc),
      run = (c) => wc.executeJavaScript(c),
      wait = (ms = 200) => new Promise((r) => setTimeout(r, ms)),
      results = [];
    const rect = (selector) =>
      run(
        `(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Missing '+${JSON.stringify(selector)});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
      );
    const click = async (selector) => {
      await input.click(await rect(selector));
      await wait();
    };
    const text = async (value) => {
      const q = await run(
        `(()=>{const e=[...document.querySelectorAll('button')].find(e=>(e.querySelector('span')?.textContent||e.textContent).trim()===${JSON.stringify(value)}&&e.getBoundingClientRect().width);if(!e)throw Error('Missing '+${JSON.stringify(value)});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
      );
      await input.click(q);
      await wait();
    };
    const at = (x, y) =>
      run(
        `(()=>{const q=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:q.x,y:q.y}})()`,
      );
    const choose = async (id) => {
      await run(
        `document.querySelector('[data-category="'+${JSON.stringify(id)}+'"] .layer-name').scrollIntoView({block:'center'})`,
      );
      await click('[data-category="' + id + '"] .layer-name');
    };
    const load = async (body = '') => {
      await input.key('Escape');
      if (await run(`!document.getElementById('engineeringOptions').hidden`)) await click('#engineeringCancel');
      await run(
        `(async()=>{const {createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:1000,height:800};p.extensions.display={...p.extensions.display,lodEnabled:false};p.defaults.street={smartRoadEnabled:false};window.fixture={p};${body};await window.__ofmpLoadProjectForTest(p)})()`,
      );
      await wait();
    };
    const check = async (name, fn) => {
      if (process.env.OFMP_NEXT_FILTER && !name.includes(process.env.OFMP_NEXT_FILTER)) return;
      try {
        await fn();
        results.push({ name, pass: true });
      } catch (e) {
        results.push({
          name,
          pass: false,
          error: e.stack,
          state: await run(
            `({selection:window.__ofmpSelectionSummary(),toast:document.getElementById('toast').textContent,error:document.querySelector('dialog[open] .form-error')?.textContent,invalid:[...document.querySelectorAll('dialog[open] input,dialog[open] select,dialog[open] textarea')].filter(e=>!e.checkValidity()).map(e=>({id:e.id,value:e.value,message:e.validationMessage}))})`,
          ),
        });
      } finally {
        await input.keyUp('Shift');
        await input.keyUp('Control');
      }
    };
    const shot = async (name, selector) => {
      const r = await run(
        `(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(),x=Math.max(0,Math.floor(r.x)-8),y=Math.max(0,Math.floor(r.y)-8);return{x,y,width:Math.min(innerWidth,Math.ceil(r.right)+8)-x,height:Math.min(innerHeight,Math.ceil(r.bottom)+8)-y}})()`,
      );
      await fs.writeFile(path.join(output, name + '.png'), (await wc.capturePage(r)).toPNG());
    };
    const select = async (selector, value) => {
      const index = await run(
        `Array.from(document.querySelector(${JSON.stringify(selector)}).options).findIndex(o=>o.value===${JSON.stringify(value)})`,
      );
      assert.ok(index >= 0);
      await click(selector);
      await input.key('Home');
      for (let n = 0; n < index; n++) await input.key('ArrowDown');
      await input.key('Enter');
      await wait();
    };
    try {
      await fs.mkdir(output, { recursive: true });
      win.setSize(1500, 1000);
      wc.focus();
      await wait(800);
      await check('search sidebar selection survives closing search', async () => {
        await load(
          `addFeature(p,'street',[{x:100,y:200},{x:900,y:200}]);addFeature(p,'footway',[{x:100,y:300},{x:900,y:300}]);`,
        );
        await input.key(' ');
        await wc.debugger.sendCommand('Input.insertText', { text: '人行' });
        await wait();
        await choose('footway');
        assert.equal((await run('window.__ofmpSelectionSummary()')).active, 'footway');
        assert.equal(await run(`document.querySelector('.layer-search-overlay').hidden`), true);
      });
      for (const source of ['atm', 'rail_station', 'traffic_signals'])
        await check('custom point copies ' + source, async () => {
          await load(`const f=addFeature(p,'custom_point',[{x:450,y:300}]);window.fixture.id=f.id;`);
          await input.click(await at(450, 300));
          await wait(350);
          await click('[data-tab="properties"]');
          await click('#resetStyle');
          await select('#appearanceCategory', source);
          await click('#copyAppearance');
          await click('#objectStyleApply');
          await wait(300);
          assert.equal(await run(`!!document.querySelector('#objectStyle[open]')`), false);
          const icon = () =>
            run(
              `!!document.querySelector('#scene [data-id="'+window.fixture.id+'"] [data-style-icon],#scene [data-id="'+window.fixture.id+'"] [data-map-symbol]')`,
            );
          for (let n = 0; n < 6 && !(await icon()); n++) {
            await input.wheel(await at(450, 300), -200);
            await wait(250);
          }
          const state = await run(`({style:window.fixture.p.features[0].style})`);
          assert.equal(await icon(), true, JSON.stringify(state));
        });
      await check('engineering checkbox order and toolbar order', async () => {
        await load();
        await choose('street');
        await input.key('e');
        const s = await run(
          `(()=>{const row=document.querySelector('.engineering-ignore-warnings'),input=row.querySelector('input').getBoundingClientRect(),layer=document.querySelector('.engineering-output-layer').getBoundingClientRect(),r=row.getBoundingClientRect(),tools=[...document.querySelector('#tools').children].map(e=>e.id);return{input:input.x,row:r.x,below:r.y>=layer.bottom,tools}})()`,
        );
        await shot('engineering-controls', '.engineering-editor');
        assert.ok(s.below && s.input > s.row + 100, JSON.stringify(s));
        assert.equal(s.tools.indexOf('orthogonalTool'), s.tools.indexOf('engineeringTool') + 1);
      });
      for (const mode of ['road-join', 'road-connector'])
        await check('junction panel ' + mode, async () => {
          await load();
          await click('[data-road-tool="' + mode + '"]');
          const s = await run(
            `(()=>{const panel=document.querySelector('.road-junction-editor'),row=[...panel.querySelectorAll('label')].find(e=>e.textContent.includes('生成路径时自动简化节点'));return{help:[...panel.querySelectorAll('p')].filter(e=>e.textContent.trim()).length,type:[...panel.querySelectorAll('label')].some(e=>e.textContent.includes('生成道路类型')),left:row.getBoundingClientRect().x,right:row.querySelector('input').getBoundingClientRect().x}})()`,
          );
          await shot(mode, '.road-junction-editor');
          assert.equal(s.help, 0);
          assert.ok(s.right > s.left + 100);
          assert.equal(s.type, mode === 'road-connector');
        });
      await check('project and standalone shortcuts use same controls and grid', async () => {
        await load();
        await text('文件');
        await text('快捷键…');
        const a = await run(
          `({choices:!!document.querySelector('#shortcutSettings .line-drag-choices'),columns:getComputedStyle(document.querySelector('#shortcutSettings .form-scroll')).gridTemplateColumns})`,
        );
        await shot('standalone-shortcuts', '#shortcutSettings');
        await input.key('Escape');
        await text('文件');
        await text('项目设置…');
        await text('快捷键');
        const b = await run(
          `({choices:!!document.querySelector('#projectSettings .line-drag-choices'),columns:getComputedStyle(document.querySelector('#projectSettings #key_draw').closest('.form-tab-panel')).gridTemplateColumns})`,
        );
        await shot('project-shortcuts', '#projectSettings');
        assert.equal(b.choices, a.choices);
        assert.equal(b.columns.split(' ').length, a.columns.split(' ').length);
      });
      await check('shortcut choice buttons do not submit the settings dialog', async () => {
        await load();
        await text('文件');
        await text('快捷键…');
        await text('移动线');
        assert.ok(await run(`document.querySelector('#shortcutSettings[open]')`), 'a choice must not close the dialog');
        await input.key('Escape');
      });
      await check('place text style excludes point icon controls', async () => {
        await load(`addFeature(p,'label_suburb',[{x:450,y:300}],{name:'文字样本'});`);
        await choose('label_suburb');
        await click('[data-tab="layer"]');
        await click('.layer-style-button');
        const names = await run(
          `Array.from(document.querySelectorAll('#layerStyle .form-tabs button')).map(e=>e.textContent)`,
        );
        assert.ok(!names.includes('图标'));
        await text('显示级别');
        await text('＋ 添加缩放区间');
        await click('.style-range-toggle');
        assert.equal(
          await run(`!!document.querySelector('[data-range-field="iconSizePx"],[data-range-field="label.color"]')`),
          false,
        );
        await shot('text-style', '#layerStyle');
      });
      await check('unset text halo color is not displayed as authored black', async () => {
        await load(`p.extensions.display.styleRanges.label_suburb[0].style.label.haloColor=null;`);
        await choose('label_suburb');
        await click('[data-tab="layer"]');
        await click('.layer-style-button');
        await text('显示级别');
        await click('.style-range-toggle');
        const value = await run(
          `(()=>{const i=document.querySelector('[data-color-for="label.haloColor"]');return{value:i.value,placeholder:i.placeholder}})()`,
        );
        assert.equal(value.value, '');
        assert.equal(value.placeholder, '无描边');
        await shot('text-range-null-color', '#layerStyle');
        await click('#layerStyleApply');
        assert.equal(
          await run(`window.fixture.p.extensions.display.styleRanges.label_suburb[0].style.label.haloColor`),
          null,
        );
      });
      await check('rgba halo color survives opening and applying its existing style', async () => {
        const color='rgba(255,255,255,0.6)';
        await load(`p.styles.label_suburb.label.haloColor=${JSON.stringify(color)};p.extensions.display.styleRanges.label_suburb[0].style.label.haloColor=${JSON.stringify(color)};`);
        await choose('label_suburb');await click('[data-tab="layer"]');await click('.layer-style-button');
        assert.equal(await run(`document.querySelector('[data-color-for="haloColor"]').value`),color);
        await text('显示级别');await click('.style-range-toggle');
        assert.equal(await run(`document.querySelector('[data-color-for="label.haloColor"]').value`),color);
        await shot('rgba-halo-color','#layerStyle');await click('#layerStyleApply');
        assert.equal(await run(`window.fixture.p.styles.label_suburb.label.haloColor`),color);
        assert.equal(await run(`window.fixture.p.extensions.display.styleRanges.label_suburb[0].style.label.haloColor`),color);
      });
      await check('text halo color can be edited and cleared back to inheritance', async () => {
        await load(
          `p.styles.label_suburb.label.haloColor='#ffffff';p.extensions.display.styleRanges.label_suburb[0].style.label.haloColor='#ff0000';`,
        );
        await choose('label_suburb');
        await click('[data-tab="layer"]');
        await click('.layer-style-button');
        await text('显示级别');
        await click('.style-range-toggle');
        await click('[data-color-for="label.haloColor"]');
        await input.keyDown('Control');
        await input.key('a');
        await input.keyUp('Control');
        await wc.debugger.sendCommand('Input.insertText', { text: '#00ff00' });
        await click('#layerStyleApply');
        assert.equal(
          await run(`window.fixture.p.extensions.display.styleRanges.label_suburb[0].style.label.haloColor`),
          '#00ff00',
        );
        await click('.layer-style-button');
        await text('显示级别');
        await click('.style-range-toggle');
        await click('[data-color-for="label.haloColor"]');
        await input.keyDown('Control');
        await input.key('a');
        await input.keyUp('Control');
        await input.key('Backspace');
        await click('#layerStyleApply');
        assert.equal(
          await run(`window.fixture.p.extensions.display.styleRanges.label_suburb[0].style.label.haloColor`),
          undefined,
        );
      });
      await check('unchanged place style can apply its valid negative line spacing', async () => {
        await load();
        await choose('label_suburb');
        await click('[data-tab="layer"]');
        await click('.layer-style-button');
        await click('#layerStyleApply');
        assert.equal(await run(`!!document.querySelector('#layerStyle[open]')`), false);
      });
      await check('clearing custom point icon range inherits the base size', async () => {
        await load(
          `addFeature(p,'custom_point',[{x:450,y:300}],{style:{iconSizePx:20,color:'#336699'},styleRanges:[{minZoom:0,maxZoom:24,style:{iconSizePx:12}}]});`,
        );
        await input.click(await at(450, 300));
        await wait(350);
        await click('[data-tab="properties"]');
        await click('#resetStyle');
        await text('显示级别');
        await click('.style-range-toggle');
        await click('[data-range-field="iconSizePx"]');
        await input.keyDown('Control');
        await input.key('a');
        await input.keyUp('Control');
        await input.key('Backspace');
        await click('#objectStyleApply');
        assert.equal(await run(`window.fixture.p.features[0].styleRanges[0].style.iconSizePx`), undefined);
      });
      await check('custom text draws edits and has no point icon or point appearance source', async () => {
        await load();
        await choose('custom_text');
        await input.key('Tab');
        await input.click(await at(450, 300));
        await wc.debugger.sendCommand('Input.insertText', { text: '自定义注释' });
        await input.key('Enter');
        await wait(250);
        let s = await run('window.__ofmpInputDebug()');
        assert.equal(s.featureNodes.at(-1).category, 'custom_text');
        assert.equal(s.featureNodes.at(-1).name, '自定义注释');
        assert.equal(await run(`document.querySelectorAll('#scene [data-id]').length`), 0);
        await input.key('Escape');
        await input.click(await at(450, 300), { count: 2 });
        await wait();
        assert.equal(await run(`document.getElementById('mapLabelEditor').value`), '自定义注释');
        await input.key('Enter');
        await click('[data-tab="properties"]');
        await click('#resetStyle');
        const tabs = await run(
          `Array.from(document.querySelectorAll('#objectStyle .form-tabs button')).map(e=>e.textContent)`,
        );
        assert.ok(!tabs.includes('图标'));
        const types = await run(`Array.from(document.querySelector('#appearanceCategory').options).map(e=>e.value)`);
        assert.ok(types.length && types.every((id) => id.startsWith('label_')));
        await shot('custom-text-style', '#objectStyle');
        await input.key('Escape');
      });
      await check('custom point style editor reflects its current inline text size', async () => {
        await load(`addFeature(p,'custom_point',[{x:450,y:300}],{name:'名字',label:{sizePx:30}});`);
        await input.click(await at(450, 300));
        await wait(350);
        await click('[data-tab="properties"]');
        await click('#resetStyle');
        assert.equal(await run(`document.getElementById('labelSize').value`), '30');
        await input.key('Escape');
      });
      for (const source of ['atm', 'rail_station', 'metro_station'])
        await check('copied custom point icon follows its editable color ' + source, async () => {
          await load(
            `const {objectAppearanceFromCategory}=await import('./src/editor/model/layer-style-edit.js');const appearance=objectAppearanceFromCategory(p,${JSON.stringify(source)});const f=addFeature(p,'custom_point',[{x:450,y:300}],{style:appearance.style,styleRanges:appearance.styleRanges});window.fixture.id=f.id;`,
          );
          for (
            let n = 0;
            n < 8 &&
            !(await run(`!!document.querySelector('#scene [data-id="'+window.fixture.id+'"] [data-style-icon]')`));
            n++
          ) {
            await input.wheel(await at(450, 300), -200);
            await wait(250);
          }
          await input.click(await at(450, 300));
          await wait(350);
          await click('[data-tab="properties"]');
          await click('#resetStyle');
          await click('.style-color-hex[data-color-for="color"]');
          await input.keyDown('Control');
          await input.key('a');
          await input.keyUp('Control');
          await wc.debugger.sendCommand('Input.insertText', { text: '#ff00ff' });
          await click('#objectStyleApply');
          await wait();
          const fills = await run(
            `Array.from(document.querySelector('#scene [data-id="'+window.fixture.id+'"]')?.querySelectorAll('path,rect,circle,polygon')||[]).map(e=>getComputedStyle(e).fill)`,
          );
          assert.ok(fills.includes('rgb(255, 0, 255)'), JSON.stringify(fills));
          await shot('custom-point-color', '#viewport');
        });
      await check('custom point property color updates copied zoom appearances', async () => {
        await load(
          `const {objectAppearanceFromCategory}=await import('./src/editor/model/layer-style-edit.js');const a=objectAppearanceFromCategory(p,'rail_station');const f=addFeature(p,'custom_point',[{x:450,y:300}],{style:a.style,styleRanges:a.styleRanges});window.fixture.id=f.id;p.extensions.display.recentColors=['#ff00ff'];`,
        );
        for (
          let n = 0;
          n < 8 &&
          !(await run(`!!document.querySelector('#scene [data-id="'+window.fixture.id+'"] [data-style-icon]')`));
          n++
        ) {
          await input.wheel(await at(450, 300), -200);
          await wait(250);
        }
        await input.click(await at(450, 300));
        await click('[data-tab="properties"]');
        await click('[data-recent-color="#ff00ff"]');
        const fills = await run(
          `Array.from(document.querySelector('#scene [data-id="'+window.fixture.id+'"]')?.querySelectorAll('path,rect,circle,polygon')||[]).map(e=>getComputedStyle(e).fill)`,
        );
        assert.ok(fills.includes('rgb(255, 0, 255)'), JSON.stringify(fills));
      });
      await check('orthogonal equal distance drag preview matches committed endpoint', async () => {
        await load(`addFeature(p,'custom_line',[{x:100,y:200},{x:260,y:200}],{style:{widthM:2}});`);
        await choose('custom_line');
        await input.key('Tab');
        if (!(await run(`document.getElementById('orthogonalTool').classList.contains('active')`)))
          await input.key('d');
        await input.click(await at(400, 400));
        await input.click(await at(500, 400));
        await input.keyDown('Shift');
        await input.move(await at(180, 200));
        await input.click(await at(180, 200));
        await input.keyUp('Shift');
        await input.down(await at(500, 400));
        await input.move(await at(657, 402), 1);
        await wait(250);
        const end = await run(
          `(()=>{const points=document.querySelector('[data-freehand-preview]').points,p=points.getItem(points.numberOfItems-1);return{x:p.x,y:p.y}})()`,
        );
        await input.up(await at(657, 402));
        await input.key('Enter');
        await wait(250);
        const actual = (await run('window.__ofmpInputDebug()')).featureNodes.at(-1).points.at(-1);
        assert.ok(Math.hypot(end.x - actual.x, end.y - actual.y) < 0.01, JSON.stringify({ preview: end, actual }));
      });
      for (const vertical of [false, true])
        for (const [direction, x, y, dx, dy] of [
          ['east', 657, 402, 160, 0],
          ['west', 343, 402, -160, 0],
          ['north', 502, 243, 0, -160],
          ['south', 502, 557, 0, 160],
        ])
          await check('orthogonal equal distance ' + vertical + ' ' + direction, async () => {
            await load(
              `addFeature(p,'custom_line',${vertical ? '[{x:800,y:100},{x:800,y:260}]' : '[{x:100,y:200},{x:260,y:200}]'},{style:{widthM:2}});`,
            );
            await choose('custom_line');
            await input.key('Tab');
            if (!(await run(`document.getElementById('orthogonalTool').classList.contains('active')`)))
              await input.key('d');
            await input.click(await at(400, 400));
            await input.click(await at(500, 400));
            await input.keyDown('Shift');
            await input.move(await at(vertical ? 800 : 180, vertical ? 180 : 200));
            await wait(200);
            assert.ok(await run(`document.querySelector('[data-orthogonal-guide]')`));
            await input.click(await at(vertical ? 800 : 180, vertical ? 180 : 200));
            await input.keyUp('Shift');
            await input.move(await at(x, y));
            await input.click(await at(x, y));
            await input.key('Enter');
            await wait(300);
            const s = await run('window.__ofmpInputDebug()'),
              f = s.featureNodes.at(-1),
              last = f.points.at(-1),
              prev = f.points.at(-2);
            assert.ok(
              Math.abs(last.x - prev.x - dx) < 0.01 && Math.abs(last.y - prev.y - dy) < 0.01,
              JSON.stringify(f),
            );
            await shot('orthogonal-equal-' + vertical + '-' + direction, '#viewport');
          });
      await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2));
      console.log(JSON.stringify({ output, results }));
      clearTimeout(timeout);
      app.exit(results.some((r) => !r.pass) ? 1 : 0);
    } catch (e) {
      console.error(e.stack);
      clearTimeout(timeout);
      app.exit(1);
    }
  }),
);
require('../../electron/main.cjs');
