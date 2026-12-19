const { app } = require('electron'),
  fs = require('node:fs/promises'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const root = require('../helpers/project-root.cjs'),
  { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const output = path.join(root, '.desktop-test/style-width-workflow-2026-11-02/native-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timer = setTimeout(() => app.exit(2), 480000);
app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents,
      input = await createNativeInput(wc),
      results = [],
      errors = [],
      wait = (ms) => new Promise((r) => setTimeout(r, ms));
    wc.setBackgroundThrottling(false);
    wc.on('console-message', (_, level, message) => {
      if (level === 3) errors.push(message);
    });
    const run = async (expression) => {
      const r = await wc.debugger.sendCommand('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    };
    const until = async (expression) => {
      for (let i = 0; i < 500; i++) {
        if (await run(expression)) return;
        await wait(50);
      }
      throw Error('timeout ' + expression);
    };
    const center = (selector, text) =>
      run(
        `(()=>{const es=[...document.querySelectorAll(${JSON.stringify(selector)})],e=${text ? `es.find(e=>(e.querySelector(':scope > span')?.textContent||e.textContent).trim()===${JSON.stringify(text)})` : 'es[0]'};if(!e)throw Error('missing '+${JSON.stringify(selector + ' ' + text)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();if(!r.width||!r.height)throw Error('hidden control '+${JSON.stringify(selector)});return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
      );
    const click = async (s, t) => {
      await input.click(await center(s, t));
      await wait(100);
    };
    const at = (x, y) =>
      run(
        `(()=>{const p=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:p.x,y:p.y}})()`,
      );
    const choose = async (s, value) => {
      const index = await run(
        `[...document.querySelector(${JSON.stringify(s)}).options].findIndex(o=>o.value===${JSON.stringify(value)})`,
      );
      assert.ok(index >= 0, s + ' ' + value);
      const modal = await run(`!!document.querySelector(${JSON.stringify(s)}).closest('dialog[open]')`);
      await click(s);
      if (!modal) {
        const count = await run(`document.querySelector(${JSON.stringify(s)}).options.length`);
        assert.ok(index === 0 || index === count - 1, 'outside-modal selection uses one native end-point key');
        await input.key(index === 0 ? 'Home' : 'End');
        const focused = await run(`document.activeElement===document.querySelector(${JSON.stringify(s)})`);
        if (focused) await input.key('Enter');
      } else {
        await input.key('Home');
        for (let i = 0; i < index; i++) await input.key('ArrowDown');
        await input.key('Tab');
      }
      await wait(200);

      assert.equal(
        await run(`document.querySelector(${JSON.stringify(s)}).value`),
        s.includes('添加') || s.includes('.style-range-add-property') ? '' : value,
        'native select must commit its selected option',
      );
    };
    const setNumber = async (s, value) => {
      await click(s);
      await input.keyDown('Control');
      await input.key('a');
      await input.keyUp('Control');
      await wc.debugger.sendCommand('Input.insertText', {
        text: String(value),
      });
      await input.key('Tab');
      await wait(120);
    };
    const shot = async (name, selector) => {
      await run('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r))))');
      wc.invalidate();
      await wait(100);
      let rect;
      if (selector)
        rect = await run(
          `(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:Math.floor(r.x),y:Math.floor(r.y),width:Math.ceil(r.width),height:Math.ceil(r.height)}})()`,
        );
      await fs.writeFile(path.join(output, name + '.png'), (await wc.capturePage(rect)).toPNG());
    };
    const load = async (body = '') => {
      for (let i = 0; i < 3 && (await run('!!document.querySelector("dialog[open]")')); i++) await input.key('Escape');
      await input.key('Escape');
      await run(
        `(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:1000,height:700};p.extensions.display.snap=false;p.extensions.display.lodEnabled=false;${body};window.fixture=p;await __ofmpLoadProjectForTest(p)})()`,
      );
      await run('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
      await wait(500);
    };
    const rect = (x, y, w, h) => `[{x:${x},y:${y}},{x:${x + w},y:${y}},{x:${x + w},y:${y + h}},{x:${x},y:${y + h}}]`;
    const context = `addFeature(p,'park',${rect(20, 300, 960, 380)},{id:'park'});for(const y of [350,450,550,625])addFeature(p,'footway',[{x:40,y},{x:960,y}],{extensions:{smartRoad:{enabled:false}}});addFeature(p,'building',${rect(450, 400, 100, 150)});addFeature(p,'water',${rect(700, 400, 100, 150)});`;
    const check = async (name, fn) => {
      if (process.env.OFMP_CURRENT_CASE && !name.startsWith(process.env.OFMP_CURRENT_CASE)) return;
      console.log('START ' + name);
      try {
        results.push({ name, pass: true, ...(await fn()) });
        assert.ok(
          await run(
            `(async()=>{const{retainedSceneMatches}=await import('./src/editor/render/retained-scene.js');return retainedSceneMatches(document.getElementById('scene'))})()`,
          ),
          'retained SVG differs from the full renderer output',
        );
      } catch (e) {
        results.push({ name, pass: false, error: e.stack });
        await shot('failure-' + results.length);
      }
      console.log(JSON.stringify(results.at(-1)));
      await fs.writeFile(path.join(output, 'results.json'), JSON.stringify({ results, errors }, null, 2));
    };
    const chord = async (binding) => {
      const parts = binding.split('+'),
        key = parts.pop(),
        modifiers = parts.map((k) => ({ ctrl: 'Control', shift: 'Shift', alt: 'Alt' })[k]);
      for (const modifier of modifiers) await input.keyDown(modifier);
      await input.key(key);
      for (const modifier of modifiers.reverse()) await input.keyUp(modifier);
      await wait(180);
    };
    const upload = async (selector, file) => {
      console.log('IMPORT', selector);
      await wc.debugger.sendCommand('Page.enable');
      await wc.debugger.sendCommand('Page.setInterceptFileChooserDialog', {
        enabled: true,
      });
      const chosen = new Promise((resolve, reject) => {
        const listener = async (_event, method, params) => {
          if (method === 'Page.fileChooserOpened') {
            wc.debugger.removeListener('message', listener);
            try {
              await wc.debugger.sendCommand('DOM.setFileInputFiles', {
                files: [file],
                backendNodeId: params.backendNodeId,
              });
              resolve();
            } catch (error) {
              reject(error);
            }
          }
        };
        wc.debugger.on('message', listener);
      });
      let timeout;
      try {
        await Promise.race([
          (async () => {
            await click(selector);
            await chosen;
          })(),
          new Promise((_, reject) => {
            timeout = setTimeout(() => reject(Error('File chooser did not finish: ' + selector)), 15000);
          }),
        ]);
      } finally {
        clearTimeout(timeout);
      }
      await wait(180);
      console.log('IMPORTED', selector);
    };
    const openStyle = async () => {
      await click('.property-tabs button', '图层');
      await click('.layer-style-button');
      await until('!!document.querySelector("#layerStyle[open]")');
    };
    const more = async (action) => {
      await click('#editActionsTool');
      await click('[data-touch-action="' + action + '"]');
    };
    try {
      await fs.mkdir(output, { recursive: true });
      win.setSize(1600, 1100);
      win.setPosition(-16000, 0);
      await until('typeof __ofmpLoadProjectForTest==="function"');
      await wait(500);

      await check('continue tool uses the original endpoint continuation on either end', async () => {
        const evidence = [];
        for (const first of [true, false])
          for (const method of ['mouse', 'tab']) {
            await load(
              "addFeature(p,'street',[{x:200,y:250},{x:700,y:250}],{id:'road',extensions:{smartRoad:{enabled:false}}});",
            );
            await input.click(await at(450, 250));
            if (method === 'mouse') {
              await click('#continueDrawingTool');
              assert.equal(await run('__ofmpSelectionSummary().tool'), 'continue-pick');
              assert.equal(await run('fixture.features[0].nodes.length'), 2);
              await input.click(await at(first ? 200 : 700, 250));
            } else {
              await input.move(await at(first ? 200 : 700, 250));
              await wait(100);
              await input.key('Tab');
            }
            await input.click(await at(first ? 100 : 800, 350));
            await input.key('Enter');
            await wait(250);
            const coords = await run(
              'fixture.features[0].nodes.map(id=>fixture.nodes[id]).map(n=>[Math.round(n.x),Math.round(n.y)])',
            );
            assert.equal(coords.length, 3);
            assert.deepEqual(coords[first ? 0 : 2], [first ? 100 : 800, 350]);
            evidence.push({ first, method, coords });
          }
        await shot('continue-endpoint');
        return { evidence };
      });
      await check('primary and residential appearances exchange through UI in all three themes', async () => {
        const evidence = [];
        for (const theme of ['1', '2', '4'])
          for (const [target, source] of [
            ['primary', 'street'],
            ['street', 'primary'],
          ]) {
            await load(
              "for(const [category,y]of [['primary',220],['street',480]])addFeature(p,category,[{x:100,y},{x:900,y}],{id:category,style:{widthM:18},extensions:{smartRoad:{enabled:false}}});",
            );
            await chord('ctrl+alt+' + theme);
            await input.click(await at(400, target === 'primary' ? 220 : 480));
            await openStyle();
            await choose('#appearanceCategory', source);
            await click('#copyLayerAppearance');
            await until('!!document.querySelector("#layerStyle[open]")');
            await click('#layerStyle .form-tabs button', '线条');
            assert.equal(await run('document.querySelector("#widthUnits").value'), 'm');
            assert.equal(
              await run('document.querySelector("#roadWidthPreset").value'),
              'road',
            );
            assert.equal(await run('!!document.querySelector("#renderMode")'), false);
            await shot('copy-' + theme + '-' + source + '-to-' + target + '-settings');
            await click('#layerStyle button', '应用');
            await wait(200);
            const checks = await run(
              '(async()=>{const{resolvedStyle}=await import("./src/editor/model/style-resolver.js"),{lineWidth,drawing}=await import("./src/editor/render/render.js");const [a,b]=["' +
                target +
                '","' +
                source +
                '"].map(id=>fixture.features.find(f=>f.id===id));const out=[];for(const z of [8,9,10,12,13,15,18,20])for(const structure of ["ground","bridge","tunnel"]){const scale=2**z/156543.033928,af={...a,structure},bf={...b,structure},sa=resolvedStyle(fixture,af,z),sb=resolvedStyle(fixture,bf,z);out.push({z,structure,widthA:lineWidth(fixture,af,scale)*scale,widthB:lineWidth(fixture,bf,scale)*scale,pa:JSON.stringify([sa.color,sa.pattern,sa.casingPattern,sa.edgeColor,sa.edgeWidthPx,sa.casingWidthPx,sa.dashArray,sa.casingDashArray,sa.roadWidthPreset]),pb:JSON.stringify([sb.color,sb.pattern,sb.casingPattern,sb.edgeColor,sb.edgeWidthPx,sb.casingWidthPx,sb.dashArray,sb.casingDashArray,sb.roadWidthPreset])});}return out})()',
            );
            for (const item of checks) {
              assert.ok(Math.abs(item.widthA - item.widthB) < 1e-8, JSON.stringify(item));
              assert.equal(item.pa, item.pb, JSON.stringify(item));
            }
            await shot('copy-' + theme + '-' + source + '-to-' + target + '-map');
            evidence.push({ theme, target, source, checks });
          }
        return { evidence };
      });
      await check('three pixel sleeper line can be drawn through custom object style', async () => {
        await load("addFeature(p,'custom_line',[{x:100,y:350},{x:900,y:350}],{id:'custom'});");
        await input.click(await at(400, 350));
        await click('.property-tabs button', '对象');
        await click('#resetStyle');
        await until('!!document.querySelector("#objectStyle[open]")');
        await click('#objectStyle .form-tabs button', '线条');
        await choose('#widthUnits', 'px');
        await setNumber('#widthPx', 3);
        await choose('#pattern', 'sleepers');
        await setNumber('#dashArray', '4 2');
        await setNumber('#color', '#666666');
        await shot('custom-sleepers-settings');
        await click('#objectStyle button', '应用');
        await wait(200);
        const state = await run(
          '(async()=>{const{lineWidth}=await import("./src/editor/render/render.js");const f=fixture.features[0],scale=document.getElementById("map").getScreenCTM().a;return{style:f.style,width:lineWidth(fixture,f,scale)*scale,strokes:[...document.querySelectorAll("#map [data-id=custom] path")].map(p=>({width:Number(p.getAttribute("stroke-width"))*scale,dash:p.getAttribute("stroke-dasharray")}))}})()',
        );
        assert.equal(state.style.widthUnits, 'px');
        assert.equal(state.width, 3);
        assert.equal(state.style.pattern, 'sleepers');
        assert.deepEqual(state.style.dashArray, [4, 2]);
        assert.ok(state.strokes.some((s) => s.dash));
        await shot('custom-sleepers-map');
        return { state };
      });
      await check('three width conversion modes have the expected controls and pixel widths', async () => {
        await load("addFeature(p,'custom_line',[{x:100,y:350},{x:900,y:350}],{id:'custom'});");
        await input.click(await at(400, 350));
        await click('.property-tabs button', '对象');
        const options = await run(
            '(async()=>{const{ROAD_WIDTH_PRESETS}=await import("./src/editor/render/road-width-presets.js");return ROAD_WIDTH_PRESETS})()',
          ),
          evidence = [];
        for (const [preset] of options) {
          await click('#resetStyle');
          await until('!!document.querySelector("#objectStyle[open]")');
          await click('#objectStyle .form-tabs button', '线条');
          await choose('#widthUnits', 'm');
          await choose('#roadWidthPreset', preset);
          await setNumber('#widthM', 10);
          assert.equal(await run('document.querySelector("#widthPx").closest("label").hidden'), true);
          for (const id of ['widthFactor', 'screenFloorPx'])
            assert.equal(await run(`document.getElementById('${id}').closest('label').hidden`), preset !== 'road');
          if (preset === 'road') {
            await setNumber('#widthFactor', 2);
            await setNumber('#screenFloorPx', 1.25);
          }
          await click('#objectStyle button', '应用');
          await wait(100);
          const values = await run(
            `(async()=>{const{lineWidth}=await import('./src/editor/render/render.js'),{displayedRoadPixels,metricWidthFloor}=await import('./src/editor/render/road-width-presets.js');const f=fixture.features[0],result=[];const preset=${JSON.stringify(preset)},settings=preset==='road'?{roadWidthPreset:preset,screenFloorPx:1.25,widthFactor:2}:{roadWidthPreset:preset};for(const z of [6,10,14,14.5,15,19]){const scale=2**z/156543.033928;result.push({z,actual:lineWidth(fixture,f,scale)*scale,expected:displayedRoadPixels(10,scale,metricWidthFloor(settings,z),preset,3,settings.widthFactor)})}return result})()`,
          );
          for (const v of values) assert.ok(Math.abs(v.actual - v.expected) < 1e-8, JSON.stringify({ preset, ...v }));
          evidence.push({ preset, values });
        }
        await shot('width-profiles-map');
        return { evidence };
      });
      await check('retired scatter kinds are absent from the actual picker', async () => {
        await load("p.extensions.smartFill={mode:'scatter',facilities:{category:'tree',range:'draw',rangeVersion:2}};");
        await click('#fillTool');
        await click('[data-fill-type="scatter"]');
        const options = await run('[...document.querySelector("[data-scatter-category]").options].map(o=>o.value)');
        assert.ok(!options.includes('tree'));
        assert.ok(!options.includes('fountain'));
        assert.ok(options.includes('restaurant'));
        assert.ok(options.includes('traffic_signals'));
        assert.equal(await run('document.querySelector("[data-scatter-category]").value'), 'bench');
        await shot('scatter-kinds');
        return { options };
      });
      await check('rail range controls describe active line and casing in every theme', async () => {
        const evidence = [];
        for (const theme of ['1', '2', '4']) {
          await load("addFeature(p,'rail',[{x:100,y:350},{x:900,y:350}],{id:'rail'});");
          await chord('ctrl+alt+' + theme);
          await input.click(await at(400, 350));
          await openStyle();
          await click('#layerStyle .form-tabs button', '显示级别');
          const index = await run(
            '[...document.querySelectorAll(".style-range-row")].findIndex(row=>Number(row.querySelector("[data-range-field=minZoom]").value)===10)',
          );
          assert.ok(index >= 0);
          const row = '.style-range-row[data-range-index="' + index + '"]';
          await click(row + ' .style-range-toggle');
          const fields = await run(
            '[...document.querySelectorAll(' +
              JSON.stringify(row + ' [data-range-scope=bridge] [data-range-field]') +
              ')].map(e=>({key:e.dataset.rangeField,value:e.value}))',
          );
          assert.ok(!fields.some((f) => f.key === 'structureStyles.bridge.casingWidthPx' && Number(f.value) === 6.5));
          await choose(row + ' [data-range-scope=bridge] .style-range-add-property', 'pattern');
          await choose(row + ' [data-range-field="structureStyles.bridge.pattern"]', 'dashed');
          await click(row + ' [data-range-field="structureStyles.bridge.pattern"] ~ .style-range-reset');
          const reset = await run(
            'JSON.parse(document.querySelector("[name=rangesJSON]").value)[' +
              index +
              '].style.structureStyles?.bridge',
          );
          assert.ok(!reset || !Object.keys(reset).length, 'removing the pattern left an orphaned automatic dash array');
          await shot('rail-low-zoom-' + theme);
          await click('#layerStyle .dialog-close');
          await until('!document.querySelector("dialog[open]")');
          evidence.push({ theme, fields });
        }
        return { evidence };
      });
      await check('px road widths are directly editable without changing object permissions', async () => {
        const evidence = [];
        for (const theme of ['1', '2', '4']) {
          await load(
            "addFeature(p,'primary',[{x:100,y:350},{x:900,y:350}],{id:'road',style:{widthM:18},extensions:{smartRoad:{enabled:false}}});",
          );
          await chord('ctrl+alt+' + theme);
          await input.click(await at(400, 350));
          await openStyle();
          await click('#layerStyle .form-tabs button', '线条');
          await choose('#widthUnits', 'px');
          assert.equal(await run('document.querySelector("#widthPx").closest("label").hidden'), false);
          assert.equal(await run('document.querySelector("#roadWidthPreset").closest("label").hidden'), true);
          await setNumber('#widthPx', 3);
          await choose('#pattern', 'sleepers');
          await choose('#casingPattern', 'none');
          await setNumber('#dashArray', '4 2');
          await shot('road-px-' + theme + '-settings');
          await click('#layerStyle button', '应用');
          const state = await run(
            '(async()=>{const{lineWidth}=await import("./src/editor/render/render.js");const f=fixture.features[0],s=document.getElementById("map").getScreenCTM().a;return{unit:fixture.styles.primary.widthUnits,width:lineWidth(fixture,f,s)*s,allow:fixture.extensions.stylePolicies.primary.allowWidth}})()',
          );
          assert.equal(state.unit, 'px');
          assert.equal(state.width, 3);
          assert.equal(state.allow, true);
          await shot('road-px-' + theme + '-map');
          evidence.push({ theme, state });
        }
        return { evidence };
      });
      await check('legacy custom minimum widths survive opening the editor and can be replaced globally',async()=>{
        await load("p.styles.primary.screenFloorPx=3.25;delete p.styles.primary.widthUnits;p.extensions.display.styleRanges.primary=[{minZoom:8,maxZoom:11,style:{screenFloorPx:4}},{minZoom:12,maxZoom:14,style:{color:'#ffaa00',roadRef:{enabled:false}}}];addFeature(p,'primary',[{x:100,y:350},{x:900,y:350}],{id:'road',style:{widthM:18},extensions:{smartRoad:{enabled:false}}});");
        await input.click(await at(400,350));await openStyle();await click('#layerStyle .form-tabs button','线条');
        assert.equal(await run('Number(document.querySelector("#screenFloorPx").value)'),3.25);
        assert.equal(await run('!!document.querySelector(".width-rule-preview")'),false);
        await click('#layerStyle .form-tabs button','显示级别');
        assert.equal(await run('document.querySelectorAll(".style-range-row").length'),1);
        await click('.style-range-toggle');
        assert.ok(await run(`(()=>{const options=[...document.querySelectorAll('.style-range-add-property option')].map(o=>o.value);return options.includes('widthM')&&options.every(v=>!(/^(widthUnits|roadWidthPreset|widthFactor|screenFloorPx|roadRef)/.test(v)))})()`));
        assert.doesNotMatch(await run(`document.querySelector('[name="rangesJSON"]').value`),/screenFloorPx|roadRef/);
        await click('#layerStyle button','应用');
        assert.ok(await run(`fixture.extensions.display.styleRanges.primary.some(r=>r.style.screenFloorPx===4)`));
        assert.ok(await run(`fixture.extensions.display.styleRanges.primary.some(r=>r.style.roadRef?.enabled===false)`));
        await openStyle();await click('#layerStyle .form-tabs button','线条');
        await choose('#roadWidthPreset','metric');
        assert.equal(await run('document.querySelector("#screenFloorPx").closest("label").hidden'),true);
        await click('#layerStyle button','应用');assert.equal(await run('fixture.styles.primary.screenFloorPx'),undefined);
        assert.equal(await run(`fixture.extensions.display.styleRanges.primary.some(r=>r.style.screenFloorPx!==undefined)`),false);
        await shot('legacy-custom-floor');return{preset:await run('fixture.styles.primary.roadWidthPreset')};
      });
      console.log(JSON.stringify({ output, results, errors }));
      clearTimeout(timer);
      app.exit(results.every((r) => r.pass) && !errors.length ? 0 : 1);
    } catch (e) {
      console.error(e);
      await shot('fatal').catch(() => {});
      clearTimeout(timer);
      app.exit(1);
    }
  }),
);
require(
  process.env.OFMP_FACILITIES_PACKAGED
    ? path.join(root, 'release/1.0.0/OFMP-win32-x64/resources/app/electron/main.cjs')
    : '../../electron/main.cjs',
);
