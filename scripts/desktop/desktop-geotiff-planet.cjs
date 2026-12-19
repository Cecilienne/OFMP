const { selectPlanetProjection } = require('../helpers/desktop-planet-controls.cjs');
const projectRoot = require("../helpers/project-root.cjs");
const { app, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const fixture = path.resolve(projectRoot, "test-fixtures/global-blue-marble-8km.tif");
const output = path.join(projectRoot, "scripts", '../.desktop-test/geotiff-planet-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const savedPath = path.join(output, 'saved.ofmp');
dialog.showSaveDialog = async () => ({ canceled: false, filePath: savedPath });
const timer = setTimeout(() => app.exit(1), 120000);
app.on('browser-window-created', (_, win) => {
  const errors = [];
    win.webContents.on('console-message', event => { if (event.level === 'error') errors.push(event.message); });
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents, js = code => wc.executeJavaScript(code);
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const click = async (x,y) => {
      for (const type of ['mouseMove','mouseDown','mouseUp'])
        wc.sendInputEvent({type,x:Math.round(x),y:Math.round(y),button:'left'});
      await wait(120);
    };
    try {
      await fs.mkdir(output, {recursive:true});
      await wait(300);
      await js("document.querySelector('[data-start=\"1\"]').click()");
      await js("document.getElementById('planetSettingsApply').click()");
      await wait(800);
      if (await js("document.querySelector('.planet-globe').hidden")) {
        await selectPlanetProjection(js, 'globe');
        await wait(500);
      }
      assert.equal(await js("document.querySelector('.planet-globe').hidden"), false);
      const bytes = await fs.readFile(fixture);
      const b64 = bytes.toString('base64');
      await js(`(()=>{const bytes=Uint8Array.from(atob(${JSON.stringify(b64)}),c=>c.charCodeAt(0));const dt=new DataTransfer();dt.items.add(new File([bytes],'global-blue-marble-8km.tif',{type:'image/tiff'}));const input=document.getElementById('fileImport');input.files=dt.files;input.dispatchEvent(new Event('change'));})()`);
      // GeoTIFFs on a planet are placed immediately from their georeference;
      // there is no scale/placement prompt to dismiss.
      for (let i=0;i<80 && (await js("document.getElementById('importDialog').open"));i++) await wait(150);
      assert.equal(await js("document.getElementById('importDialog').open"), false);
      await wait(700);
      // The overview rasterizes the full 17x17 geographic reference mesh;
      // allow the asynchronous SVG image to finish before inspecting pixels.
      await wait(5000);
      assert.equal(await js("document.body.classList.contains('planet-overview')"), true);
      // DOM state alone cannot detect the regression where the vector
      // background was painted over the composed GeoTIFF texture. Read a
      // small WebGL sample from the visible globe and reject a uniform blank
      // sphere. This is deliberately a visual-pixel assertion, not a texture
      // object/URL assertion.
      const globePixels = await js("document.querySelector('.planet-globe').__planetTextureProbe?.() || {ok:false,reason:'no-probe'}");
      assert.equal(globePixels.ok, true, JSON.stringify(globePixels));
      assert.ok(await js("document.querySelector('.layers').getBoundingClientRect().width") > 0);
      assert.equal(await js("document.querySelector('.inspector').getBoundingClientRect().width"), 0);
      // Planet overview reuses the regular plane-mode layer list.  The old
      // bespoke #planetLayerPanel was removed so visibility and selection use
      // the same DOM/event path in both modes.
      assert.equal(await js("!document.querySelector('#planetLayerPanel') && document.querySelectorAll('#layerList .layer-section').length === 2"), true);
      assert.ok(await js("document.querySelectorAll('#layerList [data-planet-reference]').length") >= 1);
      const alignment = await js(`(()=>{
        const group=[...document.querySelectorAll('#layerList .layer-section:nth-of-type(2) > .layer-group .layer-group-actions button')].map(b=>b.getBoundingClientRect().left);
        const row=[...document.querySelector('#layerList [data-planet-reference] .layer-group-actions').children].map(b=>b.getBoundingClientRect().left);
        return {group,row,ok:group.length===3&&row.length===5&&group.every((x,i)=>Math.abs(x-row[i+2])<1)};
      })()`);
      assert.equal(alignment.ok, true, `星球底图组控件应与子图层的同类控件对齐 ${JSON.stringify(alignment)}`);
      const toggleLatency = await js("(()=>{const b=document.querySelector('#layerList [data-planet-reference] [data-action=visible]');const t=performance.now();b?.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0}));return performance.now()-t})()");
      assert.ok(toggleLatency < 250, `底图显示/隐藏同步阻塞 ${toggleLatency.toFixed(1)} ms`);
      assert.equal(await js("document.querySelector('#layerList [data-planet-reference]')?.classList.contains('off')"), true);
      await js("document.querySelector('#layerList [data-planet-reference] [data-action=visible]')?.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0}))");
      assert.equal(await js("!document.querySelector('#layerList [data-planet-reference]')?.classList.contains('off')"), true);
      assert.equal(await js("document.querySelector('.active-layer-badge')?.getBoundingClientRect().height || 0"), 0);
      assert.match(await js("document.getElementById('position').textContent"), /^经度/);
      await fs.writeFile(path.join(output,'global-globe.png'),(await wc.capturePage()).toPNG());
      const projection = '.planet-toolbar select';
      await js(`(()=>{const s=document.querySelector(${JSON.stringify(projection)});s.value='north';s.dispatchEvent(new Event('change',{bubbles:true}))})()`);
      await wait(2500);
      await fs.writeFile(path.join(output,'north-overview.png'),(await wc.capturePage()).toPNG());
      await js(`(()=>{const s=document.querySelector(${JSON.stringify(projection)});s.value='south';s.dispatchEvent(new Event('change',{bubbles:true}))})()`);
      await wait(2500);
      await fs.writeFile(path.join(output,'south-overview.png'),(await wc.capturePage()).toPNG());
      // Projection changes switch the read-only map to a flat canvas.  Return
      // to the globe explicitly before exercising globe zoom; otherwise the
      // test would query a hidden canvas and stop before the flat-map checks.
      await selectPlanetProjection(js, 'globe');
      await wait(800);
      const globeCanvas = await js("document.querySelector('.planet-globe canvas').getBoundingClientRect().toJSON()");
      const gx = Math.round(globeCanvas.x + globeCanvas.width / 2), gy = Math.round(globeCanvas.y + globeCanvas.height / 2);
      await fs.writeFile(path.join(output,'globe-before-wheel.png'),(await wc.capturePage()).toPNG());
      await wait(3500);
      await fs.writeFile(path.join(output,'globe-after-wait.png'),(await wc.capturePage()).toPNG());
      wc.sendInputEvent({type:'mouseMove',x:gx,y:gy});
      for (let i=0;i<6;i++) {
        wc.sendInputEvent({type:'mouseWheel',x:gx,y:gy,deltaY:i % 2 ? 240 : -240,deltaX:0});
        await wait(80);
      }
      // Exercise the same path users hit during navigation: several middle
      // button drags interleaved with zooms must not leave an old triangular
      // detail patch over the new camera pose.
      for (let i=0;i<3;i++) {
        wc.sendInputEvent({type:'mouseDown',x:gx,y:gy,button:'middle'});
        wc.sendInputEvent({type:'mouseMove',x:gx + 40 + i * 15,y:gy - 25 + i * 8});
        wc.sendInputEvent({type:'mouseUp',x:gx + 40 + i * 15,y:gy - 25 + i * 8,button:'middle'});
        await wait(160);
      }
      await wait(1200);
      console.log('PATCH_LOG', await js('JSON.stringify(window.__planetPatchLog||[])'));
      const patchImage = await js('window.__planetPatchImages?.southCap || null');
      if (patchImage) await fs.writeFile(path.join(output,'south-cap-debug.png'), Buffer.from(patchImage.split(',')[1], 'base64'));
      await fs.writeFile(path.join(output,'globe-zoom.png'),(await wc.capturePage()).toPNG());
      await selectPlanetProjection(js, 'last-map');
      for (let i=0;i<60 && !(await js("(document.querySelector('.planet-vector-overlay[aria-label=\\\"星球只读地图预览\\\"]')?.getAttribute('src')||'').length > 20"));i++) await wait(150);
      await fs.writeFile(path.join(output,'flat-preview.png'),(await wc.capturePage()).toPNG());
      await js(`(()=>{const s=document.querySelector(${JSON.stringify(projection)});s.value='mercator';s.dispatchEvent(new Event('change',{bubbles:true}))})()`);
      for (let i=0;i<80 && (await js("document.querySelector('.planet-toolbar select')?.value !== 'mercator'"));i++) await wait(150);
      await wait(6000);
      await fs.writeFile(path.join(output,'mercator-preview.png'),(await wc.capturePage()).toPNG());
      assert.equal(await js("(()=>{const a=document.querySelector('.planet-coordinate-overlay')?.getBoundingClientRect(),b=document.querySelector('#viewport')?.getBoundingClientRect();return !!a&&!!b&&Math.abs(a.width-b.width)<1&&Math.abs(a.height-b.height)<1})()"), true);
      // Put the edit window over the equatorial world view.  The previous
      // globe zoom deliberately ends near Antarctica, which made the local
      // screenshot look empty even though the crop path itself was valid.
      await js("document.getElementById('fit')?.click()");
      await wait(1200);
      // Deliberately change the outer Mercator camera before entering local
      // edit. Saving must restore this camera instead of calling fit() on the
      // whole planet and silently changing the user's context.
      const cameraMap = await js("document.getElementById('map').getBoundingClientRect().toJSON()");
      const cameraX = Math.round(cameraMap.x + cameraMap.width / 2), cameraY = Math.round(cameraMap.y + cameraMap.height / 2);
      wc.sendInputEvent({type:'mouseMove',x:cameraX,y:cameraY});
      wc.sendInputEvent({type:'mouseWheel',x:cameraX,y:cameraY,deltaY:-240,deltaX:0});
      wc.sendInputEvent({type:'mouseWheel',x:cameraX,y:cameraY,deltaY:-240,deltaX:0});
      wc.sendInputEvent({type:'mouseDown',x:Math.round(cameraMap.x+cameraMap.width*.55),y:Math.round(cameraMap.y+cameraMap.height*.5),button:'middle'});
      wc.sendInputEvent({type:'mouseMove',x:Math.round(cameraMap.x+cameraMap.width*.62),y:Math.round(cameraMap.y+cameraMap.height*.46)});
      wc.sendInputEvent({type:'mouseUp',x:Math.round(cameraMap.x+cameraMap.width*.62),y:Math.round(cameraMap.y+cameraMap.height*.46),button:'middle'});
      wc.sendInputEvent({type:'mouseMove',x:Math.round(cameraMap.x+cameraMap.width/2),y:Math.round(cameraMap.y+cameraMap.height/2)});
      await wait(300);
      const mapCenter = await js("document.getElementById('map').getBoundingClientRect().toJSON()");
      wc.sendInputEvent({type:'mouseMove',x:Math.round(mapCenter.x+mapCenter.width/2),y:Math.round(mapCenter.y+mapCenter.height/2)});
      await wait(180);
      const count = await js("(()=>{const v=document.querySelector('[data-planet=view]');const im=document.querySelector('.planet-vector-overlay[aria-label=\"星球只读地图预览\"]');const w=document.querySelector('.workspace'),m=document.querySelector('.workspace > main');return {body:document.body.className,grid:getComputedStyle(w).gridTemplateColumns,main:m.getBoundingClientRect().width,mode:document.querySelector('.workspace-mode').textContent,toolbar:document.querySelector('.planet-toolbar').hidden,view:v?.outerHTML.slice(0,300),host:document.querySelector('.planet-globe').hidden,href:im?.getAttribute('src')?.length||0,im:im?.outerHTML.slice(0,180),hint:document.getElementById('hint').textContent,refs:document.querySelectorAll('[data-reference-layer]').length}})()");
      assert.ok(count.href > 20, JSON.stringify(count));
      assert.equal(await js("document.body.classList.contains('planet-overview')"), true);
      assert.match(await js("document.getElementById('position').textContent"), /^经度/);
      const r = await js("document.getElementById('map').getBoundingClientRect().toJSON()");
      await js("document.querySelector('[data-planet=edit]').click()");
      await click(r.x+r.width*.42,r.y+r.height*.35);
      await click(r.x+r.width*.58,r.y+r.height*.65);
      const cameraBefore = await js("document.querySelector('.planet-globe').__planetViewportProbe?.() || null");
      wc.sendInputEvent({type:'keyDown',keyCode:'Enter'}); wc.sendInputEvent({type:'keyUp',keyCode:'Enter'});
      for (let i=0;i<60 && !(await js("document.querySelector('[data-planet=save-edit]') && !document.querySelector('[data-planet=save-edit]').hidden"));i++) await wait(150);
      assert.equal(await js("!!document.querySelector('[data-planet=save-edit]') && !document.querySelector('[data-planet=save-edit]').hidden"), true);
      for (let i=0;i<40 && (await js("document.body.classList.contains('planet-overview')"));i++) await wait(150);
      assert.equal(await js("document.body.classList.contains('planet-overview')"), false);
      assert.ok(await js("document.querySelector('.layers').getBoundingClientRect().width") > 0);
      const local = await js("({origin:document.querySelector('.workspace-mode').textContent,refs:document.querySelectorAll('[data-reference-layer]').length})");
      assert.equal(local.refs > 0, true, JSON.stringify(local));
      const localHref = await js("document.querySelector('#referenceScene image')?.getAttribute('href') || ''");
      const localPixels = await js("(async()=>{const src=document.querySelector('#referenceScene image')?.getAttribute('href');if(!src)return null;const im=new Image();im.src=src;await im.decode();const c=document.createElement('canvas');c.width=im.width;c.height=im.height;const x=c.getContext('2d');x.drawImage(im,0,0);const d=x.getImageData(0,0,c.width,c.height).data;let nonzero=0;for(let i=3;i<d.length;i+=4)if(d[i])nonzero++;return {width:im.width,height:im.height,nonzero}})()");
      assert.ok(localPixels && localPixels.width > 0 && localPixels.height > 0 && localPixels.nonzero > 0, JSON.stringify(localPixels));
      if (localHref.startsWith('data:image/')) await fs.writeFile(path.join(output,'local-raster.png'), Buffer.from(localHref.split(',')[1], 'base64'));
      await fs.writeFile(path.join(output,'local-edit.png'),(await wc.capturePage()).toPNG());
      await js("document.querySelector('[data-planet=save-edit]').click()");
      for (let i=0;i<80 && (await js("document.querySelector('[data-planet=save-edit]') && !document.querySelector('[data-planet=save-edit]').hidden"));i++) await wait(150);
      const cameraAfter = await js("document.querySelector('.planet-globe').__planetViewportProbe?.() || null");
      assert.ok(cameraBefore && cameraAfter && cameraBefore.mode === cameraAfter.mode &&
        Math.abs(cameraBefore.x-cameraAfter.x) < 1e-6 && Math.abs(cameraBefore.y-cameraAfter.y) < 1e-6 &&
        Math.abs(cameraBefore.w-cameraAfter.w) < 1e-6 && Math.abs(cameraBefore.h-cameraAfter.h) < 1e-6,
        JSON.stringify({cameraBefore,cameraAfter}));
      await wait(6000);
      const afterSaveRaster = await js("(()=>{const image=document.querySelector('.planet-vector-overlay[aria-label=\\\"星球只读地图预览\\\"]');return {mode:document.querySelector('.planet-toolbar select')?.value,href:image?.getAttribute('src')?.length||0}})()");
      assert.ok(afterSaveRaster.href > 20, JSON.stringify(afterSaveRaster));
      await fs.writeFile(path.join(output,'after-save-view.png'),(await wc.capturePage()).toPNG());
      await js("document.getElementById('save').click()");
      await wait(500);
      const saved = JSON.parse(await fs.readFile(savedPath,'utf8'));
      assert.equal(saved.coordinateSystem.type,'planet');
      assert.ok(Object.keys(saved.extensions.planetAtlas.references).length >= 1);
      console.log('PASS: global GeoTIFF import, globe browse, crop, local edit and writeback');
      console.log(output);
      clearTimeout(timer); app.exit(0);
    } catch (error) { console.error(error.stack, errors, output); clearTimeout(timer); app.exit(1); }
  });
});
require("../../electron/main.cjs");

