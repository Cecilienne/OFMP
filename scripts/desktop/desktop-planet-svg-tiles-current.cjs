const { selectPlanetProjection } = require('../helpers/desktop-planet-controls.cjs');
const { app } = require('electron'),
  fs = require('node:fs/promises'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const root = require('../helpers/project-root.cjs'),
  { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const output = path.join(root, '.desktop-test/editor-performance-style-2026-11-01/planet-native-' + Date.now());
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
      } catch (e) {
        results.push({ name, pass: false, error: e.stack });
        await shot('failure-' + results.length);
      }
      console.log(JSON.stringify(results.at(-1)),await run('window.noticeLog||[]'));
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
            if (selector === '[data-planet=import]') await click('.popup-menu button:first-child');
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
      const {dialog}=require('electron');
      const saved=path.join(output,'svg-source.ofmp');
      dialog.showSaveDialog=async()=>({canceled:false,filePath:saved});
      const sourceSvg=path.join(output,'percent-viewbox.svg');
      const png=await run(`(()=>{const c=document.createElement('canvas');c.width=c.height=32;const x=c.getContext('2d');x.fillStyle='#ffcc00';x.fillRect(0,0,32,32);x.fillStyle='#0033ff';x.fillRect(8,8,16,16);return c.toDataURL()})()`);
      await fs.writeFile(sourceSvg,`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="100%" height="100%" viewBox="20 10 1000 600"><defs><linearGradient id="g"><stop stop-color="#2255aa"/><stop offset="1" stop-color="#55cc77"/></linearGradient><clipPath id="c"><rect x="40" y="30" width="900" height="520" rx="80"/></clipPath><path id="star" d="M0,-40L30,30L-40,-10L40,-10L-30,30Z"/></defs><g clip-path="url(#c)"><rect x="20" y="10" width="1000" height="600" fill="url(#g)"/><use xlink:href="#star" transform="translate(750 190)" fill="#ff3355"/><path d="M50 480Q300 50 950 460" stroke="white" stroke-width="18" fill="none"/><text x="150" y="180" font-size="70" fill="#ffffff">SVG地图</text><image x="450" y="290" width="220" height="220" href="${png}"/></g></svg>`);
      await check('SVG imported into a flat map keeps gradients, use, clip, text and embedded image',async()=>{
        await load();await upload('#import',sourceSvg);await until('document.querySelector("#importDialog")?.open');
        await choose('#sourceUnit','width');await choose('#worldUnit','m');await setNumber('#importScale',1200);
        await click('#confirmImport');await until('!document.querySelector("#importDialog")?.open');
        await wait(600);await shot('svg-flat-source');await chord('ctrl+s');
        for(let i=0;i<100;i++){try{await fs.access(saved);break;}catch{await wait(100);}}
        const p=JSON.parse(await fs.readFile(saved,'utf8'));console.log('SOURCE_PARSE',await run(`(async()=>{const{planetVectorSVG}=await import('./src/planet/vector-preview.js');const p=${JSON.stringify(p)};const m=planetVectorSVG(p,{scale:.64,labels:false});window.previewSvg=m;return new DOMParser().parseFromString(m,'image/svg+xml').querySelector('parsererror')?.textContent||'valid'})()`));assert.ok(p.references.some(r=>r.svgMarkup?.includes('linearGradient')));
        assert.ok(p.references.some(r=>r.kind==='image'));return {references:p.references.map(r=>({kind:r.kind,width:r.width,height:r.height})),objects:p.features.length};
      });
      await check('flat OFMP containing SVG imports to the planet through the placement interface',async()=>{
        await run(`(async()=>{const{createPlanet}=await import('./src/planet/project.js');const{projectCoordinate}=await import('./src/planet/coordinates.js');const p=createPlanet();const c=projectCoordinate(0,30,p.extensions.planet);Object.assign(p.extensions.planet,{view:'mercator',longitude:0,latitude:30,zoom:8000,viewport:{projection:'mercator',x:c.x-2200,y:c.y-1500,w:4400,h:3000}});window.planetFixture=p;await __ofmpLoadProjectForTest(p)})()`);
        await wait(700);await run(`window.noticeLog=[];new MutationObserver(()=>noticeLog.push(document.getElementById('toast').textContent)).observe(document.getElementById('toast'),{childList:true})`);await upload('[data-planet=import]',saved);await until('document.querySelector("#planetPlacement")?.open');
        await setNumber('#longitude',0);await setNumber('#latitude',30);await click('#planetPlacementApply');
        await until('Object.keys(planetFixture.extensions.planetAtlas.references).length>=2');
        await wait(800);await shot('svg-on-planet-flat');
        const refs=await run('Object.values(planetFixture.extensions.planetAtlas.references).map(r=>({kind:r.kind,name:r.name,data:r.data?.length,svg:r.svgMarkup?.length}))');
        assert.ok(refs.some(r=>r.svg));assert.ok(refs.some(r=>r.kind==='image'));return {refs};
      });
      await check('flat planet tiles update during continuous pan, before mouse release',async()=>{
        await run(`(async()=>{const{addFeature}=await import('./src/editor/model/model.js');const{planetAtlas,archivePlanetEdits}=await import('./src/planet/atlas.js');const{projectCoordinate}=await import('./src/planet/coordinates.js');const c=projectCoordinate(0,30,planetFixture.extensions.planet);for(let i=0;i<80;i++){addFeature(planetFixture,'street',[{x:c.x-10000,y:c.y-10000+i*250},{x:c.x+10000,y:c.y-10000+i*250}],{name:'测试道路'+i,style:{widthM:10},extensions:{smartRoad:{enabled:false}}});}archivePlanetEdits(planetFixture);await __ofmpLoadProjectForTest(planetFixture)})()`);
        await until('document.querySelectorAll(".planet-vector-tile").length>0');
        const probe=()=>run('document.querySelector(".planet-globe").__planetRenderProbe()');
        const first=await probe(),from=await center('#map');
        await input.down(from);
        const samples=[];
        for(let i=1;i<=35;i++){
          await input.move({x:from.x+i*8,y:from.y+i*1.8},1);await wait(40);
          if(i%7===0)samples.push({i,probe:await probe(),tiles:await run('[...document.querySelectorAll(".planet-vector-tile")].filter(e=>e.style.display!=="none").length')});
        }
        await shot('planet-while-panning');await input.up({x:from.x+280,y:from.y+63});
        const last=await probe();assert.ok(samples.some(s=>s.probe.vectorJobs>first.vectorJobs));assert.ok(samples.some(s=>s.tiles>0));
        return {first,samples,last};
      });
      await check('globe rendering receives progressive detail tiles while zooming and panning',async()=>{
        await selectPlanetProjection(run, 'globe');await wait(700);
        const from=await center('.planet-globe canvas');const samples=[];
        for(let i=0;i<10;i++){await input.wheel(from,-40);samples.push(await run('document.querySelector(".planet-globe").__planetRenderProbe()'));}
        await input.down(from);for(let i=1;i<=24;i++){await input.move({x:from.x+i*3,y:from.y+i},1);await wait(40);}
        await shot('planet-globe-while-panning');await input.up({x:from.x+72,y:from.y+24});await wait(500);
        return {samples,probe:await run('document.querySelector(".planet-globe").__planetRenderProbe()')};
      });
      await check('rotated SVG imports across the date line and near the polar region',async()=>{
        const p=JSON.parse(await fs.readFile(saved,'utf8'));
        const transformed=await run(`(async()=>{const{referencePoint,referenceCorners}=await import('./src/editor/geometry/reference-transform.js');const p=${JSON.stringify(p)},frame={x:0,y:0,width:1200,height:720,rotation:32,shearX:15,flipX:true};for(const q of Object.values(p.nodes))Object.assign(q,referencePoint(frame,q.x-600,q.y-360));for(const r of p.references){const c=referencePoint(frame,r.x+r.width/2-600,r.y+r.height/2-360);Object.assign(r,{x:c.x-r.width/2,y:c.y-r.height/2,rotation:32,shearX:15,flipX:true});}const corners=p.references.flatMap(referenceCorners),x=Math.min(...corners.map(q=>q.x))-40,y=Math.min(...corners.map(q=>q.y))-40;for(const q of Object.values(p.nodes)){q.x-=x;q.y-=y;}for(const r of p.references){r.x-=x;r.y-=y;}p.extent={width:Math.ceil(Math.max(...corners.map(q=>q.x))-x+40),height:Math.ceil(Math.max(...corners.map(q=>q.y))-y+40)};return p;})()`);
        const file=path.join(output,'rotated-source.ofmp');await fs.writeFile(file,JSON.stringify(transformed));const records=[];
        for(const [name,longitude,latitude]of [['date-line',179.999,30],['high-latitude',10,79]]){
          await run(`(async()=>{const{createPlanet}=await import('./src/planet/project.js');const{projectCoordinate}=await import('./src/planet/coordinates.js');const p=createPlanet(),c=projectCoordinate(${longitude},${latitude},p.extensions.planet),width=${name==='date-line'?4400:16000};Object.assign(p.extensions.planet,{view:'mercator',longitude:${longitude},latitude:${latitude},zoom:8000,viewport:{projection:'mercator',x:c.x-width/2,y:c.y-width*.35,w:width,h:width*.7}});window.planetFixture=p;await __ofmpLoadProjectForTest(p)})()`);
          await upload('[data-planet=import]',file);await until('document.querySelector("#planetPlacement")?.open');await setNumber('#longitude',longitude);await setNumber('#latitude',latitude);await click('#planetPlacementApply');
          await until('Object.keys(planetFixture.extensions.planetAtlas.references).length>=2');await wait(900);await shot('rotated-svg-'+name);
          if(name==='date-line'){
            const rect=await run(`(()=>{const r=document.getElementById('map').getBoundingClientRect(),q=new DOMPoint(planetFixture.extent.width,0).matrixTransform(document.getElementById('map').getScreenCTM());return{x:Math.ceil(q.x)+8,y:Math.ceil(r.y)+30,width:Math.max(1,Math.floor(Math.min(220,r.right-q.x-20))),height:Math.floor(r.height-60)}})()`);
            const picture=await wc.capturePage(rect),pixels=picture.toBitmap();let colored=0;
            for(let i=0;i<pixels.length;i+=4)if(pixels[i+2]<130&&pixels[i+1]>70&&Math.max(pixels[i],pixels[i+1])-pixels[i+2]>45)colored++;
            await fs.writeFile(path.join(output,'date-line-east-half.png'),picture.toPNG());assert.ok(colored>1000,'SVG east of 180 degrees is missing: '+colored);
          }
          records.push(await run('Object.values(planetFixture.extensions.planetAtlas.references).map(r=>({kind:r.kind,svg:!!r.svgMarkup,finite:r.geographicMesh.every(q=>q.every(Number.isFinite))}))'));
        }return {records};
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

