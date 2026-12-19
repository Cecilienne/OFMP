const { app } = require('electron'),
  fs = require('node:fs/promises'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const root = require('../helpers/project-root.cjs'),
  { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const output = path.join(root, '.desktop-test/editor-performance-style-2026-11-01/fill-native-' + Date.now());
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
    const profiledWorkers=new Set();
    if(process.env.OFMP_WORKER_PROFILE_FILL){
      wc.debugger.on('message',async(_event,method,params)=>{
        if(method==='Target.attachedToTarget'&&params.targetInfo.type==='worker'){
          try{await wc.debugger.sendCommand('Profiler.enable',{},params.sessionId);await wc.debugger.sendCommand('Profiler.start',{},params.sessionId);profiledWorkers.add(params.sessionId);}catch{}
        }
      });
      if(!wc.debugger.isAttached())wc.debugger.attach('1.3');
      await wc.debugger.sendCommand('Target.setAutoAttach',{autoAttach:true,waitForDebuggerOnStart:false,flatten:true});
    }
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
      await check('ordinary block hover and click generation after loading a style',async()=>{
        await load(`p.extensions.smartFill={mode:'building',building:{style:'japan',buildingMode:'block',ignoreLowRoads:false}};for(const [id,pts]of [['n',[{x:200,y:170},{x:400,y:170}]],['e',[{x:400,y:170},{x:400,y:330}]],['s',[{x:400,y:330},{x:200,y:330}]],['w',[{x:200,y:330},{x:200,y:170}]]])addFeature(p,'street',pts,{id,style:{widthM:8},extensions:{smartRoad:{enabled:false}}});`);
        await run('window.__ofmpFillPerformanceProbe=true');await click('#fillTool');await wait(1800);
        const point=await at(300,250),start=performance.now();await input.move(point);
        await until('!!document.querySelector("[data-fill-preview=building]")');const hover=performance.now()-start;
        await shot('block-preview');const before=await run('fixture.features.length'),go=performance.now();await input.click(point,{settle:0});
        await until(`fixture.features.length>${before}`);const generate=performance.now()-go;
        await shot('block-generated');return {hover,generate,count:await run(`fixture.features.length-${before}`),status:await run('document.querySelector("[data-fill-status]")?.textContent')};
      });
      await check('moving away cancels the old range and the next hover still previews',async()=>{
        await input.move(await at(650,450));await wait(30);await input.move(await center('#fillTool'));await wait(120);
        const stale=await run('document.querySelectorAll("[data-fill-preview]").length');
        assert.equal(stale,0,'the range stayed visible after leaving the map');
        await input.move(await at(500,200));await until('!!document.querySelector("[data-fill-preview]")');await shot('after-cancel-preview');return {stale,status:await run('document.querySelector("[data-fill-status]")?.textContent')};
      });
      await check('real saved map: inspect and generate several normal blocks through map clicks',async()=>{
        const p=JSON.parse(await fs.readFile(path.join(root,'.desktop-test/editor-round-2026-10-31/source.ofmp'),'utf8'));
        p.extensions.smartFill={mode:'building',building:{style:'china',buildingMode:'block',ignoreLowRoads:false,excludeLand:false}};
        await run(`(async()=>{window.fixture=${JSON.stringify(p)};await __ofmpLoadProjectForTest(fixture)})()`);
        await run('window.__ofmpFillPerformanceProbe=true');await click('#fillTool');await wait(1800);
        const candidates=JSON.parse(await fs.readFile(path.join(root,'.desktop-test/editor-performance-style-2026-11-01/real-valid-blocks.json'),'utf8'));
        const samples=[];
        for(const i of (process.env.OFMP_PROFILE_FILL_INDICES?process.env.OFMP_PROFILE_FILL_INDICES.split(',').map(Number):process.env.OFMP_PROFILE_FILL||process.env.OFMP_WORKER_PROFILE_FILL?[0,2]:[0,2,4,8,12,15])) {
          const c=candidates[i];if(!c)continue;
          await click('#fillTool');await click('#fit');await wait(150);
          const point=await at(c.point.x,c.point.y);
          for(let n=0;n<6;n++)await input.wheel(point,-300);
          await wait(150);await click('#fillTool');
          const atPoint=await at(c.point.x,c.point.y),start=performance.now();await input.move(atPoint);
          await until('!!document.querySelector("[data-fill-preview=building]")||document.querySelector("[data-fill-status]")?.textContent.includes("占用")');
          const hover=performance.now()-start;
          await shot('real-block-'+i+'-preview');
          const before=await run('fixture.features.length');
          if(process.env.OFMP_PROFILE_FILL){await wc.debugger.sendCommand('Profiler.enable');await wc.debugger.sendCommand('Profiler.start');}
          const go=performance.now();await input.click(atPoint,{settle:0});
          for(let n=0;n<160;n++){if(await run(`fixture.features.length>${before}`))break;await wait(50);}
          const elapsed=performance.now()-go,count=await run(`fixture.features.length-${before}`);
          if(process.env.OFMP_PROFILE_FILL){const profile=await wc.debugger.sendCommand('Profiler.stop');await fs.writeFile(path.join(output,'click-'+i+'.cpuprofile'),JSON.stringify(profile.profile));}
          samples.push({i,point:c.point,area:c.area,hover,generate:elapsed,count,status:await run('document.querySelector("[data-fill-status]")?.textContent')});
          await shot('real-block-'+i+'-generated');await wait(250);console.log('REAL_BLOCK',JSON.stringify(samples.at(-1)));
          assert.ok(await run(`(async()=>{const{retainedSceneMatches}=await import('./src/editor/render/retained-scene.js');return retainedSceneMatches(document.getElementById('scene'))})()`));
        }
        if(process.env.OFMP_WORKER_PROFILE_FILL)for(const id of profiledWorkers)try{const {profile}=await wc.debugger.sendCommand('Profiler.stop',{},id);await fs.writeFile(path.join(output,'worker-'+id+'.cpuprofile'),JSON.stringify(profile));}catch{}
        await run('window.fillUndoBefore=JSON.stringify(__ofmpInputDebug().featureNodes)');
        await click('#undo');await until(`__ofmpPerformanceSummary().features<${p.features.length+samples.reduce((n,s)=>n+s.count,0)}`);
        await click('#redo');await until(`__ofmpPerformanceSummary().features===${p.features.length+samples.reduce((n,s)=>n+s.count,0)}`);
        assert.ok(await run('JSON.stringify(__ofmpInputDebug().featureNodes)===window.fillUndoBefore'),'redo changed saved geometry');await run('delete window.fillUndoBefore');
        assert.ok(samples.some(s=>s.count>0));return {samples,timings:await run('window.__ofmpFillTimings'),edits:await run('window.__ofmpEditTimings')};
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
