const { selectPlanetProjection } = require('../helpers/desktop-planet-controls.cjs');
const { app } = require('electron');
const fs = require('node:fs/promises'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const root = require('../helpers/project-root.cjs');
const { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const sourcePath = process.env.OFMP_COMPLEX_PROJECT || 'C:/Users/18169/Downloads/玭城.ofmp';
const importOnly = process.argv.includes('--import-only') || process.env.OFMP_IMPORT_ONLY === '1';
const output = path.join(root, '.desktop-test', 'planet-complex-map-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timeout = setTimeout(() => app.exit(2), 360000);
app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents,
      input = await createNativeInput(wc),
      run = (code) => wc.executeJavaScript(code),
      wait = (ms = 200) => new Promise((resolve) => setTimeout(resolve, ms));
    const results = [],
      errors = [];
    wc.setBackgroundThrottling(false);
    wc.on('console-message', (event) => {
      if (event.level === 'error') errors.push(event.message);
    });
    const until = async (expression, limit = 180) => {
      for (let i = 0; i < limit; i++) {
        const failure = await run("document.querySelector('#toast.show')?.textContent || ''");
        if (/导入失败|Import failed|地图预览图片无法读取/i.test(failure)) throw Error(failure);
        if (await run(expression)) return;
        await wait(200);
      }
      throw Error('Timed out: ' + expression);
    };
    const button = async (selector) => {
      const q = await run(
        `(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
      );
      await input.click(q);
    };
    const fill = async (selector, value) => {
      await button(selector);
      await input.keyDown('Control');
      await input.key('a');
      await input.keyUp('Control');
      await wc.debugger.sendCommand('Input.insertText', { text: String(value) });
    };
    const snapshot = async (name) => {
      await until(
        `(()=>{const h=document.querySelector('.planet-globe');if(!h.hidden){const g=complexGlobe,b=g.testDetailBox;return !!g.detail?.material?.map && b && Math.abs(b.zoom-g.zoom)<1e-8}const map=document.getElementById('map'),image=document.querySelector('.planet-vector-overlay');if(!image?.complete||!image?.naturalWidth)return false;const a=map.getBoundingClientRect(),b=image.getBoundingClientRect();return Math.abs(a.x-b.x)<.1&&Math.abs(a.y-b.y)<.1&&Math.abs(a.width-b.width)<.1&&Math.abs(a.height-b.height)<.1})()`,
        240,
      );
      await wait(900);
      await fs.writeFile(
        path.join(output, name + '-state.json'),
        JSON.stringify(
          await run(
            `(()=>{const g=window.complexGlobe,r=g.renderer.domElement.getBoundingClientRect();return{longitude:g.longitude,latitude:g.latitude,zoom:g.zoom,hidden:g.host.hidden,contextLost:g.renderer.getContext().isContextLost(),camera:g.camera.position.toArray(),near:g.camera.near,canvas:r.toJSON(),mesh:g.mesh.visible,detail:!!g.detail,detailImage:g.detail?.material.map?.image?{width:g.detail.material.map.image.width,height:g.detail.material.map.image.height}:null,probe:document.querySelector('.planet-globe').__planetViewportProbe()}})()`,
          ),
          null,
          2,
        ),
      );
      const rect = await run(
        `(()=>{const r=document.getElementById('viewport').getBoundingClientRect();return{x:Math.ceil(r.x+40),y:Math.ceil(r.y+80),width:Math.floor(r.width-80),height:Math.floor(r.height-130)}})()`,
      );
      const image = await wc.capturePage(rect);
      await fs.writeFile(path.join(output, name + '.png'), image.toPNG());
      const pixels = image.toBitmap(),
        colors = new Set();
      let varied = 0;
      for (let i = 0; i < pixels.length; i += 64) {
        const b = pixels[i] >> 3,
          g = pixels[i + 1] >> 3,
          r = pixels[i + 2] >> 3;
        colors.add((r << 10) | (g << 5) | b);
        if (Math.max(r, g, b) - Math.min(r, g, b) > 3) varied++;
      }
      if (colors.size <= 80 || varied <= 500) {
        const detail = await run(
          `(async()=>{const el=document.querySelector('.planet-vector-overlay[aria-label="星球只读地图预览"]'),url=el?.getAttribute('src'),svg=url?await(await fetch(url)).text():'';const{planetWindow}=await import('./src/planet/atlas.js'),{featureStyle}=await import('./src/editor/render/render.js');const box=document.querySelector('.planet-globe').__planetViewportProbe(),p=window.complexFixture,w=planetWindow(p,box,{local:true}),road=w.features.find(f=>f.category==='primary');return{image:el?.outerHTML,svg,features:w.features.length,display:w.extensions.display,theme:w.extensions.styleTheme,road,style:road?featureStyle(w,road,2048/box.w):null}})()`,
        );
        await fs.writeFile(path.join(output, name + '-diagnostic.json'), JSON.stringify(detail, null, 2));
      }
      assert.ok(
        colors.size > 80 && varied > 500,
        'complex map is blank: ' + JSON.stringify({ colors: colors.size, varied }),
      );
      results.push({ name, colors: colors.size, coloredSamples: varied });
    };
    try {
      await fs.mkdir(output, { recursive: true });
      win.setSize(1600, 1050);
      wc.focus();
      await wait(600);
      const source = JSON.parse(await fs.readFile(sourcePath, 'utf8'));
      for (const latitude of process.env.OFMP_COMPLEX_SOUTH_ONLY ? [-70] : [70, -70]) {
        await run(
          `(async()=>{const {createPlanet}=await import('./src/planet/project.js');const p=createPlanet();p.name='复杂地图投影检查';p.extensions.planet.view='globe';p.extensions.planet.longitude=30;p.extensions.planet.latitude=${latitude};p.extensions.planet.graticule=false;const{GlobeView}=await import('./src/planet/globe.js');if(!window.complexOriginalRender){window.complexOriginalRender=GlobeView.prototype.render;const setPatch=GlobeView.prototype.setPatch;GlobeView.prototype.setPatch=function(box,image,detail,...rest){const result=setPatch.call(this,box,image,detail,...rest);if(detail&&box&&image&&!rest[1])this.testDetailBox={...box,zoom:this.zoom};return result};GlobeView.prototype.render=function(...args){window.complexGlobe=this;return window.complexOriginalRender.apply(this,args)}}window.complexFixture=p;await window.__ofmpLoadProjectForTest(p);})()`,
        );
        const document = await wc.debugger.sendCommand('DOM.getDocument');
        const { nodeId } = await wc.debugger.sendCommand('DOM.querySelector', {
          nodeId: document.root.nodeId,
          selector: '#viewport input[type="file"][accept=".ofmp"]',
        });
        assert.ok(nodeId);
        await wc.debugger.sendCommand('DOM.setFileInputFiles', { nodeId, files: [sourcePath] });
        await until(`!!document.getElementById('planetPlacement')?.open`);
        await fill('#longitude', 30);
        await fill('#latitude', latitude);
        await button('#planetPlacementApply');
        await until(
          `!document.getElementById('planetPlacement')?.open && !document.querySelector('dialog.progress-dialog[open]')`,
        );
        await until(`Object.keys(window.complexFixture.extensions.planetAtlas?.features || {}).length > 0`);
        const count = await run(`Object.keys(window.complexFixture.extensions.planetAtlas.features).length`);
        assert.equal(count, source.features.length, 'the real import must archive all source features');
        if (importOnly) {
          console.log(JSON.stringify({ sourcePath, latitude, archivedFeatures: count }));
          continue;
        }
        await until(`window.complexGlobe?.zoom>100 && !!window.complexGlobe?.detail?.material?.map`, 240);
        await wait(2000);
        await snapshot((latitude > 0 ? 'north' : 'south') + '-globe-city');
        const canvas = await run(
          `(()=>{const r=complexGlobe.renderer.domElement.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
        );
        for (let i = 0; i < 6; i++) {
          await input.wheel(canvas, -100);
          await wait(5);
        }
        await wait(300);
        await snapshot((latitude > 0 ? 'north' : 'south') + '-globe-detail');
        for (let i = 0; i < 10; i++) {
          await input.wheel(canvas, -100);
          await wait(5);
        }
        await wait(300);
        await snapshot((latitude > 0 ? 'north' : 'south') + '-globe-urban');
        for (let i = 0; i < 12; i++) {
          await input.wheel(canvas, -100);
          await wait(5);
        }
        await wait(300);
        await snapshot((latitude > 0 ? 'north' : 'south') + '-globe-dense');
        await selectPlanetProjection(run, 'last-map');
        await wait(1800);
        await snapshot((latitude > 0 ? 'north' : 'south') + '-mercator');
        await button('#planetProjection');
        await input.key('Home');
        await input.key('ArrowDown');
        if (latitude < 0) await input.key('ArrowDown');
        await input.key('Enter');
        await wait(1800);
        // Projection switching fits the whole hemisphere. Fit the actual imported
        // content through the existing layer action before judging map detail.
        const view = await run(`document.querySelector('.planet-globe').__planetViewportProbe()`);
        const anchor = () => run(
          `(async()=>{const{projectCoordinate}=await import('./src/planet/coordinates.js');const p={radius:6378137,flattening:1/298.257223563,crs:'EPSG:3857',editorProjection:${JSON.stringify(latitude > 0 ? 'north' : 'south')}};const q=projectCoordinate(30,${latitude},p),v=document.querySelector('.planet-globe').__planetViewportProbe(),r=document.getElementById('map').getBoundingClientRect();return{x:r.x+(q.x-v.x)/v.w*r.width,y:r.y+(q.y-v.y)/v.h*r.height}})()`,
        );
        for (let i = 0; i < 24; i++) {
          await input.wheel(await anchor(), -100);
          await wait(5);
        }
        await wait(300);
        await snapshot((latitude > 0 ? 'north' : 'south') + '-polar-detail');
        await input.drag(await anchor(), { x: 880, y: 507 }, { button: 'middle', steps: 12 });
        await wait(500);
        for (let i = 0; i < 6; i++) {
          await input.wheel({ x: 880, y: 507 }, -100);
          await wait(5);
        }
        await wait(300);
        await snapshot((latitude > 0 ? 'north' : 'south') + '-polar-urban');
        results.push({
          latitude,
          sourceFeatures: source.features.length,
          sourceNodes: Object.keys(source.nodes).length,
          view,
        });
      }
      assert.deepEqual(errors, []);
      await fs.writeFile(path.join(output, 'results.json'), JSON.stringify({ sourcePath, results, errors }, null, 2));
      console.log(JSON.stringify({ output, results, errors }));
      clearTimeout(timeout);
      app.exit(0);
    } catch (error) {
      console.error(error.stack);
      await fs.writeFile(
        path.join(output, 'failure-state.json'),
        JSON.stringify(
          await run(
            `(()=>{const h=document.querySelector('.planet-globe'),el=document.querySelector('.planet-vector-overlay');return{hidden:h.hidden,view:h.__planetViewportProbe(),image:el?.outerHTML,rect:el?.getBoundingClientRect().toJSON()}})()`,
          ),
          null,
          2,
        ),
      );
      await fs.writeFile(path.join(output, 'failure.png'), (await wc.capturePage()).toPNG());
      await fs.writeFile(
        path.join(output, 'results.json'),
        JSON.stringify({ results, errors, error: error.stack }, null, 2),
      );
      clearTimeout(timeout);
      app.exit(1);
    }
  }),
);
require('../../electron/main.cjs');
