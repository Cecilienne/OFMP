const { app } = require('electron'),
  fs = require('node:fs/promises'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const root = require('../helpers/project-root.cjs'),
  { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const output = path.join(root, '.desktop-test/editor-performance-style-2026-11-01/native-' + Date.now());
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
        s.includes('添加') ? '' : value,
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
        assert.ok(await run(`(async()=>{const{retainedSceneMatches}=await import('./src/editor/render/retained-scene.js');return retainedSceneMatches(document.getElementById('scene'))})()`),'retained SVG differs from the full renderer output');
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
      await check('toolbar order, mutual modes and continue drawing', async () => {
        await load(`addFeature(p,'street',[{x:100,y:180},{x:500,y:180}],{id:'road',extensions:{smartRoad:{enabled:false}}});`);
        const order=await run(`[...document.querySelector('[data-tool=draw]').parentElement.children].map(e=>e.id||e.dataset.tool).filter(Boolean)`);
        console.log('TOOLBAR',order);
        assert.ok(order.indexOf('panTool')<order.indexOf('draw'));
        assert.ok(order.indexOf('continueDrawingTool')===order.indexOf('draw')+1);
        assert.equal(await run('!!document.querySelector("#finishDrawingTool")'),false);
        await click('#panTool');
        assert.equal(await run('document.querySelector("#panTool").getAttribute("aria-pressed")'),'true');
        await click('[data-tool=draw]');
        assert.equal(await run('document.querySelector("#panTool").getAttribute("aria-pressed")'),'false');
        await click('[data-tool=select]');
        await input.click(await at(300,180));
        await input.click(await at(500,180));
        await click('#continueDrawingTool');
        assert.equal(await run('document.querySelector("#continueDrawingTool").getAttribute("aria-pressed")'),'true');
        await input.click(await at(700,280));await input.key('Enter');
        assert.ok(await run('fixture.features.find(f=>f.id==="road").nodes.length>2'));
        await shot('toolbar');return {order};
      });
      await check('three styles have explicit casing controls, no ground branch and preserve scroll', async () => {
        const evidence=[];
        for(const preset of ['1','2','3']) {
          await load(`for(const [id,y,structure]of [['ground',150,'ground'],['bridge',350,'bridge'],['tunnel',550,'tunnel']])addFeature(p,'primary',[{x:80,y},{x:900,y}],{id,structure,style:{widthM:18},extensions:{smartRoad:{enabled:false}}});`);
          await chord('ctrl+alt+'+preset);await input.click(await at(400,150));await openStyle();
          assert.equal(await run('document.querySelector("#paintClass").value'),'road');
          assert.equal(await run('[...document.querySelector("#paintClass").options].some(o=>o.value==="default")'),false);
          await click('#layerStyle .form-tabs button','显示级别');
          const i=await run('document.querySelectorAll(".style-range-row").length-1'),row='.style-range-row[data-range-index="'+i+'"]';
          await run(`document.querySelector(${JSON.stringify(row)}).scrollIntoView({block:'start'})`);
          await center(row+' .style-range-toggle');const before=await run('document.querySelector("#layerStyle .form-scroll").scrollTop');
          await click(row+' .style-range-toggle');
          const after=await run('document.querySelector("#layerStyle .form-scroll").scrollTop');
          assert.ok(Math.abs(before-after)<8,`scroll jumped ${before} -> ${after}`);
          assert.equal(await run('document.querySelectorAll("[data-range-scope=ground]").length'),0);
          const controls=await run(`[...document.querySelectorAll(${JSON.stringify(row+' [data-range-scope=tunnel] [data-range-field]')})].map(e=>({key:e.dataset.rangeField,value:e.value}))`);
          assert.ok(controls.some(e=>e.key==='structureStyles.tunnel.casingPattern'));
          await shot('style-casing-'+preset);
          await choose(row+' [data-range-field="structureStyles.tunnel.casingPattern"]','solid');
          const minZoom=await run(`Number(document.querySelector(${JSON.stringify(row+' [data-range-field="minZoom"]')}).value)`);
          await click('#layerStyle button','应用');
          for(let n=0;n<24&&(await run('Math.log2(document.getElementById("map").getScreenCTM().a*156543.033928)'))<minZoom;n++)await input.wheel(await at(400,550),-100);
          await wait(200);
          const effective=await run(`(async()=>{const{resolvedStyle}=await import('./src/editor/model/style-resolver.js');return resolvedStyle(fixture,fixture.features.find(f=>f.id==='tunnel'),${minZoom+.1}).casingPattern})()`);
          assert.equal(effective,'solid');
          const dashed=await run(`[...document.querySelectorAll('#map path[data-id="tunnel"][stroke-dasharray]')].filter(p=>p.getAttribute('stroke-dasharray')!=='none').length`);
          assert.equal(dashed,0,'solid tunnel casing still rendered dashes');await shot('style-casing-changed-'+preset);
          evidence.push({preset,before,after,controls,effective});
        }return {evidence};
      });
      await check('road converted to a fixed 3px sleeper railway using appearance controls',async()=>{
        await load(`addFeature(p,'primary',[{x:80,y:200},{x:900,y:200}],{id:'road',style:{widthM:18},extensions:{smartRoad:{enabled:false}}});addFeature(p,'rail',[{x:80,y:450},{x:900,y:450}],{id:'rail',extensions:{smartRoad:{enabled:false}}});`);
        await input.click(await at(400,200));await openStyle();
        for(const key of ['allowWidth','allowStyle','allowColor'])if(await run(`document.querySelector('#${key}').checked`))await click('#'+key);
        await click('#layerStyle .form-tabs button','线条');
        assert.equal(await run('[...document.querySelector("#pattern").options].some(o=>o.value==="composite")'),false);
        await choose('#lineFamily','rail');assert.equal(await run('document.querySelector("#widthPx").closest("label").hidden'),false);
        await choose('#lineFamily','road');assert.equal(await run('document.querySelector("#widthPx").closest("label").hidden'),true);
        await choose('#lineFamily','rail');assert.equal(await run('document.querySelector("#widthPx").closest("label").hidden'),false);
        await choose('#pattern','sleepers');await choose('#casingPattern','none');
        await setNumber('#widthPx',3);await click('#layerStyle .form-tabs button','基础');await setNumber('#color','#666666');
        await click('#layerStyle button','应用');await wait(250);
        const state=await run(`(async()=>{const{resolvedStyle}=await import('./src/editor/model/style-resolver.js');const f=fixture.features.find(f=>f.id==='road');return {style:resolvedStyle(fixture,f,18),paths:[...document.querySelectorAll('#map [data-id="road"]')].map(e=>e.outerHTML)}})()`);
        console.log('RAIL_STATE',JSON.stringify(state),await run('JSON.stringify(fixture.styles.primary)'));assert.equal(state.style.lineFamily,'rail');assert.equal(state.style.pattern,'sleepers');assert.equal(state.style.widthPx,3);
        await shot('road-as-rail-3px');return state;
      });
      await check('custom line becomes a road through object style and width presets',async()=>{
        await load(`addFeature(p,'custom_line',[{x:80,y:180},{x:450,y:180},{x:900,y:350}],{id:'custom'});`);
        await input.click(await at(280,180));await click('.property-tabs button','对象');
        console.log('CUSTOM_BUTTONS',await run('[...document.querySelectorAll("#properties button")].map(e=>({id:e.id,text:e.textContent.trim()}))'));
        const selector=await run(`[...document.querySelectorAll('button')].find(e=>e.textContent.trim()==='自定义样式'||e.textContent.trim()==='编辑样式')?.id`);
        if(selector)await click('#'+selector);else await click('#resetStyle');
        await until('!!document.querySelector("#objectStyle[open]")');
        await click('#objectStyle .form-tabs button','线条');await choose('#lineFamily','road');
        await choose('#roadWidthPreset','fixed');await setNumber('#widthPx',12);await choose('#casingPattern','solid');
        await setNumber('#edgeWidthPx',1);await setNumber('#edgeColor','#555555');
        await click('#objectStyle .form-tabs button','基础');await setNumber('#color','#ffffff');await choose('#paintClass','road');
        await click('#objectStyle button','应用');await wait(200);await shot('custom-as-road');
        const style=await run('fixture.features[0].style');assert.equal(style.lineFamily,'road');assert.equal(style.widthPx,12);return {style};
      });
      await check('water labels survive an active drag',async()=>{
        await load(`p.extensions.display.lodEnabled=false;addFeature(p,'river',[{x:80,y:150},{x:300,y:180},{x:600,y:140},{x:900,y:180}],{id:'river',name:'测试河流',style:{widthM:30}});addFeature(p,'water',${rect(200,300,500,280)},{id:'lake',name:'测试湖泊'});`);
        await input.click(await at(450,150));const from=await at(450,150),to={x:from.x+50,y:from.y+20};
        await input.keyDown('Shift');await input.down(from);await input.move(to,1);await wait(100);
        await shot('water-during-drag');const text=await run('document.getElementById("map").textContent');
        await input.up(to);await input.keyUp('Shift');
        assert.ok(text.includes('测试河流'));assert.ok(text.includes('测试湖泊'));return {labelsVisible:true};
      });
      await check('all seven road width profiles can be chosen in the style interface',async()=>{
        await load(`p.extent={width:10000,height:7000};addFeature(p,'custom_line',[{x:800,y:3500},{x:9200,y:3500}],{id:'profiles'});`);
        await input.click(await at(4000,3500));await click('.property-tabs button','对象');
        const evidence=[];
        for(const preset of ['cartographic','metric','fine','bold','compact','overview','fixed']){
          const selector=await run(`[...document.querySelectorAll('#properties button')].find(e=>e.textContent.trim()==='自定义样式'||e.textContent.trim()==='编辑样式')?.id`);
          await click(selector?'#'+selector:'#resetStyle');await until('!!document.querySelector("#objectStyle[open]")');
          await click('#objectStyle .form-tabs button','线条');await choose('#lineFamily','road');await choose('#casingPattern','none');
          await choose('#roadWidthPreset',preset);await setNumber('#widthM',10);await setNumber('#screenFloorPx',1.8);
          if(preset==='fixed')await setNumber('#widthPx',3);
          await click('#objectStyle button','应用');await wait(120);
          const actual=await run(`(async()=>{const{roadWidth}=await import('./src/editor/render/road-width.js'),{displayedRoadPixels}=await import('./src/editor/render/road-width-presets.js');const scale=document.getElementById('map').getScreenCTM().a,f=fixture.features[0],path=document.querySelector('#map path[data-id="profiles"]')||document.querySelector('#map [data-id="profiles"] path');return{preset:f.style.roadWidthPreset,scale,width:roadWidth(fixture,f,scale)*scale,expected:displayedRoadPixels(10,scale,1.8,${JSON.stringify(preset)},3),rendered:path?Number(path.getAttribute('stroke-width'))*scale:null}})()`);
          assert.equal(actual.preset||'cartographic',preset);assert.ok(Math.abs(actual.width-actual.expected)<1e-7,JSON.stringify(actual));
          assert.ok(Math.abs(actual.rendered-actual.expected)<1e-7,'rendered width '+JSON.stringify(actual));
          evidence.push(actual);await shot('road-width-'+preset);
        }
        return {evidence};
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
