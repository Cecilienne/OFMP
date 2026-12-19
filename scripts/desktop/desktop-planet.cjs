const { selectPlanetProjection } = require('../helpers/desktop-planet-controls.cjs');
const projectRoot = require("../helpers/project-root.cjs");
const { app, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const output = path.join(projectRoot, "scripts", '../.desktop-test/planet-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
let savePath = path.join(output, 'saved.ofmp');
dialog.showSaveDialog = async () => ({ canceled: false, filePath: savePath });
const timer = setTimeout(() => app.exit(1), 90000);
app.on('browser-window-created', (_, win) => {
  const errors = [];
  win.webContents.on('console-message', (event) => {
    if (event.level === 'error') errors.push(event.message);
  });
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents,
      js = (code) => wc.executeJavaScript(code).catch((error) => {
        throw new Error(`Renderer JS failed: ${code}\n${error.message}`);
      }),
      wait = (ms = 150) => new Promise((r) => setTimeout(r, ms));
    wc.setBackgroundThrottling(false);
    const key = async (keyCode) => {
      wc.sendInputEvent({ type: 'keyDown', keyCode });
      wc.sendInputEvent({ type: 'keyUp', keyCode });
      await wait();
    };
    const click = async (x, y, count = 1) => {
      for (const type of ['mouseMove', 'mouseDown', 'mouseUp'])
        wc.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), button: 'left', clickCount: count });
      await wait();
    };
    const save = async () => {
      await js("document.getElementById('save').click()");
      await wait(350);
      return JSON.parse(await fs.readFile(savePath, 'utf8'));
    };
    try {
      await fs.mkdir(output, { recursive: true });
      await wait(400);
      const worldPixel = await js(`(async () => {
        const {createPlanet} = await import('./src/planet/project.js');
        const {drawing} = await import('./src/editor/render/render.js');
        const p = createPlanet();
        const image = new Image();
        const ready = new Promise((resolve,reject) => {image.onload=resolve;image.onerror=reject;});
        image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 '+p.extent.width+' '+p.extent.height+'">'+drawing(p,{labels:false,scale:100/p.extent.width})+'</svg>');
        await ready;
        const canvas = document.createElement('canvas');canvas.width=canvas.height=100;
        const context=canvas.getContext('2d');context.drawImage(image,0,0);
        return [...context.getImageData(95,95,1,1).data];
      })()`);
      assert.deepEqual(worldPixel, [242, 240, 231, 255], 'Earth-size background reaches southeast corner');
      const bridgePixel = await js(`(async () => {
        const {createProject,addFeature}=await import('./src/editor/model/model.js');
        const {setLineOverlap}=await import('./src/editor/model/line-overlaps.js');
        const {drawing}=await import('./src/editor/render/render.js');
        const p=createProject();p.extent={width:100,height:100};p.extensions.display={lodEnabled:false};
        const lower=addFeature(p,'primary',[{x:0,y:50},{x:100,y:50}]);lower.style.widthM=30;
        const upper=addFeature(p,'trunk',[{x:10,y:10},{x:50,y:50}]);upper.structure='bridge';upper.style.widthM=20;
        setLineOverlap(p,upper.id,lower.id);
        const image=new Image();const ready=new Promise((r,j)=>{image.onload=r;image.onerror=j;});
        image.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100">'+drawing(p,{scale:1,labels:false})+'</svg>');await ready;
        const canvas=document.createElement('canvas');canvas.width=canvas.height=100;const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);
        return [...ctx.getImageData(55,55,1,1).data];
      })()`);
      assert.deepEqual(
        bridgePixel,
        [244, 205, 131, 255],
        'butt bridge mask does not punch a round hole in the road below',
      );

      assert.equal(await js("document.querySelectorAll('.start-choices button').length"), 3);
      assert.ok(win.getBounds().width <= 700, 'compact welcome window');
      await fs.writeFile(path.join(output, 'welcome.png'), (await wc.capturePage()).toPNG());
      await fs.writeFile(path.join(output, 'welcome.png'), (await wc.capturePage()).toPNG());
      await js("document.querySelector('[data-start=" + '"0"' + "]').click()");
      assert.equal(await js("document.querySelector('#projectSettings details').open"), false);
      await key('Escape');
      await js("document.querySelector('[data-start=" + '"1"' + "]').click()");
      await js(
        "(()=>{const e=document.getElementById('planetRadius');e.value=2000000;e.dispatchEvent(new Event('input',{bubbles:true}));})()",
      );
      assert.ok(Math.abs((await js("+document.getElementById('planetCircumference').value")) - 4e6 * Math.PI) < 1e-6);
      await js("document.getElementById('planetSettingsApply').click()");
      await wait(800);
      assert.equal(await js("!!document.querySelector('.start-screen')"), false);
      assert.equal(await js("document.querySelector('.planet-globe').hidden"), false);
      assert.ok(await js("!!document.querySelector('.planet-globe canvas')"));
      assert.equal(
        await js("document.querySelector('#planetProjection').value"),
        'globe',
      );
      assert.ok(win.getBounds().width >= 1000, 'full editor window restored');
      await js(
        "document.getElementById('grid').checked=true;document.getElementById('grid').dispatchEvent(new Event('change'))",
      );
      await wait();
      await fs.writeFile(path.join(output, 'globe.png'), (await wc.capturePage()).toPNG());
      let saved = await save();
      assert.equal(saved.coordinateSystem.type, 'planet');
      assert.equal(saved.extensions.planet.radius, 2000000);
      await selectPlanetProjection(js, 'last-map');
      await wait();
      assert.equal(await js("document.querySelector('.planet-globe').hidden"), true);
      assert.ok(await js("document.querySelector('.planet-coordinate-overlay')?.style.display === 'block'"));
      await key('Tab');
      assert.equal(await js("!!document.querySelector('.layer-picker')"), false);
      assert.equal(await js("document.getElementById('map').style.cursor"), 'default');
      await key('Escape');
      await key('Space');
      assert.equal(await js("!!document.querySelector('.layer-picker')"), false);
      await key('Escape');
      await key('M');
      assert.equal(await js("document.getElementById('map').dataset.tool"), 'measure');
      const at = await js(
        "(()=>{const r=document.getElementById('map').getBoundingClientRect();return {x:r.x+r.width*.45,y:r.y+r.height*.6};})()",
      );
      await click(at.x, at.y);
      assert.ok(await js("!!document.querySelector('#overlay [data-measurement]')"), 'measurement overlay appears');
      await key('Escape');
      assert.equal(await js("document.getElementById('map').dataset.tool"), 'select');
      await js("[...document.querySelectorAll('.menu-bar button')].find(e=>e.textContent==='文件').click()");
      assert.equal(await js('document.activeElement.className'), 'popup-menu');
      await key('Escape');
      await js(
        `(async()=>{const m=await import('./src/editor/model/model.js');const p=m.createProject();p.extent={width:10000,height:8000};m.addFeature(p,'primary',[{x:0,y:4000},{x:10000,y:4000}]);const file=new File([JSON.stringify(p)],'flat.ofmp');const dt=new DataTransfer();dt.items.add(file);const input=document.querySelector('#viewport input[type=file]');input.files=dt.files;input.dispatchEvent(new Event('change'));})()`,
      );
      for (let i = 0; i < 30 && !(await js("!!document.querySelector('#planetPlacement[open]')")); i++) await wait(100);
      await fs.writeFile(path.join(output, 'import-state.png'), (await wc.capturePage()).toPNG());
      assert.ok(await js("!!document.querySelector('#planetPlacement[open]')"));
      await js(
        "document.getElementById('longitude').value=50;document.getElementById('latitude').value=30;document.getElementById('planetPlacementApply').click()",
      );
      await wait(500);
      saved = await save();
      assert.equal(saved.features.length, 0, 'planet overview archives imported geometry');
      assert.ok(Object.values(saved.extensions.planetAtlas.features).some((f) => f.category === 'primary'));
      await fs.writeFile(path.join(output, 'mercator.png'), (await wc.capturePage()).toPNG());
      savePath = path.join(output, 'crop.ofmp');
      const corners = await js(
        `(()=>{const r=document.getElementById('map').getBoundingClientRect();return [r.x+r.width*.35,r.y+r.height*.35,r.x+r.width*.65,r.y+r.height*.65]})()`,
      );
      await js("document.querySelector('[data-planet=crop]').click()");
      await click(corners[0], corners[1]);
      await click(corners[2], corners[3]);
      await key('Enter');
      await wait(500);
      const cropped = JSON.parse(await fs.readFile(savePath, 'utf8'));
      assert.equal(cropped.coordinateSystem.type, 'local');
      assert.ok(cropped.features.some((f) => f.category === 'primary'));
      assert.ok(
        Object.values(cropped.nodes).every(
          (q) =>
            q.x >= -1e-6 && q.y >= -1e-6 && q.x <= cropped.extent.width + 1e-6 && q.y <= cropped.extent.height + 1e-6,
        ),
      );
      const raster = await js(`(async()=>{
        const {placeGeoTIFF}=await import('./src/planet/geotiff.js');
        const {geographicCoordinate}=await import('./src/planet/coordinates.js');
        const canvas=document.createElement('canvas');canvas.width=32;canvas.height=32;
        const ctx=canvas.getContext('2d');ctx.fillStyle='red';ctx.fillRect(0,0,32,32);
        const planet={radius:2000000,flattening:1/298.257223563,crs:'EPSG:3857'};
        let notices=0,progress=0;
        const result=await placeGeoTIFF({data:canvas.toDataURL(),size:{width:32,height:32},geo:{keys:{GeographicTypeGeoKey:4326},origin:[49,31],resolution:[2/32,-2/32],size:[32,32]}},planet,()=>notices++,async()=>progress++);
        const nw=geographicCoordinate(result.planetPosition,planet);
        const se=geographicCoordinate({x:result.planetPosition.x+result.widthM,y:result.planetPosition.y+result.heightM},planet);
        const image=new Image();image.src=result.data;await image.decode();ctx.clearRect(0,0,32,32);ctx.drawImage(image,0,0);
        return {nw,se,notices,progress,pixel:[...ctx.getImageData(16,16,1,1).data]};
      })()`);
      assert.ok(Math.abs(raster.nw.longitude - 49) < 1e-6 && Math.abs(raster.nw.latitude - 31) < 1e-6);
      assert.ok(Math.abs(raster.se.longitude - 51) < 1e-6 && Math.abs(raster.se.latitude - 29) < 1e-6);
      assert.deepEqual(raster.pixel, [255, 0, 0, 255]);
      assert.equal(raster.notices, 0, 'georeferenced placement does not show a warning prompt');
      assert.ok(raster.progress, 'GeoTIFF reprojection reports progress');
      const resources = await js(`(async()=>{
        const {GlobeView}=await import('./src/planet/globe.js');
        const {projectCoordinate}=await import('./src/planet/coordinates.js');
        const host=document.createElement('div');host.style.cssText='position:fixed;left:0;top:0;width:400px;height:300px';document.body.append(host);
        const body={radius:2000000,flattening:1/298.257223563,crs:'EPSG:3857',longitude:50,latitude:30,zoom:50000};
        const globe=new GlobeView(host,body,{});globe.render();
        const rect=globe.renderer.domElement.getBoundingClientRect();
        const center=globe.pick({clientX:rect.x+rect.width/2,clientY:rect.y+rect.height/2});
        const canvas=document.createElement('canvas');canvas.width=32;canvas.height=16;canvas.getContext('2d').fillRect(0,0,32,16);
        const q=projectCoordinate(50,30,body),box={x:q.x-50,y:q.y-50,w:100,h:100};
        const counts=[];
        for(let i=0;i<12;i++){await globe.setOverview(canvas,body);globe.setPatch(box,canvas,true);counts.push({...globe.renderer.info.memory});}
        globe.dispose();host.remove();return {center,counts};
      })()`);
      assert.ok(
        Math.abs(resources.center.longitude - 50) < 1e-5 && Math.abs(resources.center.latitude - 30) < 1e-5,
        JSON.stringify(resources),
      );
      assert.equal(new Set(resources.counts.map((v) => v.textures)).size, 1, 'preview textures remain bounded');
      assert.equal(new Set(resources.counts.map((v) => v.geometries)).size, 1, 'preview geometries remain bounded');
      await selectPlanetProjection(js, 'globe');
      await wait(600);
      await fs.writeFile(path.join(output, 'globe-detail.png'), (await wc.capturePage()).toPNG());
      await js(`(async()=>{const{GlobeView}=await import('./src/planet/globe.js'),set=GlobeView.prototype.setSelection;GlobeView.prototype.setSelection=function(box){set.call(this,box);this.host.dataset.selectionVisible=String(this.selectionGroup.visible);this.host.dataset.selectionOutlinePoints=String(this.selectionData?.outline.length||0)}})()`);
      savePath = path.join(output, 'globe-crop.ofmp');
      const globeCorners = await js(
        `(()=>{const r=document.querySelector('.planet-globe canvas').getBoundingClientRect();return [r.x+r.width*.4,r.y+r.height*.4,r.x+r.width*.6,r.y+r.height*.6]})()`,
      );
      await js("document.querySelector('[data-planet=crop]').click()");
      await click(globeCorners[0], globeCorners[1]);
      await click(globeCorners[2], globeCorners[3]);
      assert.equal(await js("document.querySelector('.planet-globe').dataset.selectionVisible"), 'true', 'globe crop draws a surface selection after the second point');
      assert.ok(Number(await js("document.querySelector('.planet-globe').dataset.selectionOutlinePoints")) > 12, 'globe crop selection has a curved outline');
      await wait(100);
      await fs.writeFile(path.join(output, 'globe-selection.png'), (await wc.capturePage()).toPNG());
      await key('Enter');
      await wait(500);
      const globeCrop = JSON.parse(await fs.readFile(savePath, 'utf8'));
      assert.equal(globeCrop.coordinateSystem.type, 'local');
      assert.ok(
        globeCrop.features.some((f) => f.category === 'primary'),
        'globe crop retains the road under its centre',
      );
      await js(
        `(()=>{const select=document.querySelector('#planetProjection');select.value='north';select.dispatchEvent(new Event('change'));})()`,
      );
      await wait(250);
      await key('Tab');
      const pole = await js(
        `(()=>{const r=document.getElementById('map').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`,
      );
      await click(pole.x, pole.y);
      await click(pole.x + 18, pole.y + 20);
      await click(pole.x - 18, pole.y + 20);
      await key('Enter');
      // Force a real project revision before checking the polar save path;
      // an unchanged local crop is intentionally handled as a no-op by Save.
      await js("document.getElementById('grid').click()");
      savePath = path.join(output, 'polar.ofmp');
      await js("document.getElementById('saveAs').click()");
      await wait(350);
      const polar = JSON.parse(await fs.readFile(savePath, 'utf8'));
      assert.equal(polar.extensions.planet.editorProjection, 'north');
      await js(
        `(()=>{const select=document.querySelector('#planetProjection');select.value='mercator';select.dispatchEvent(new Event('change'));})()`,
      );
      const returned = await save();
      const land = returned.features.find((f) => f.category === 'island');
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path.join(output, 'globe-crop.ofmp')] });
      await js("document.getElementById('open').click()");
      await wait(350);
      assert.equal(await js("document.getElementById('grid').checked"), false, 'flat grid preference is independent');
      await js(
        `(()=>{const file=new File(['<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><text x="40" y="80" font-size="20">测试地名</text><path d="M0 100H200" stroke="black"/></svg>'],'text.svg',{type:'image/svg+xml'});const dt=new DataTransfer();dt.items.add(file);const input=document.getElementById('fileImport');input.files=dt.files;input.dispatchEvent(new Event('change'));})()`,
      );
      await wait(300);
      await js("document.getElementById('confirmImport').click()");
      await wait(350);
      savePath = path.join(output, 'svg-text.ofmp');
      await js("document.getElementById('saveAs').click()");
      await wait(350);
      const textProject = JSON.parse(await fs.readFile(savePath, 'utf8'));
      assert.ok(textProject.features.some((f) => f.category === 'svg_text' && f.name === '测试地名'));
      assert.ok(await js("document.querySelector('[data-category=svg_text]') !== null"));
      await js("document.querySelector('[data-category=svg_text] [data-action=view]').click()");
      assert.ok(
        await js("document.querySelector('[data-category=svg_text] [data-action=view]').classList.contains('on')"),
      );
      assert.equal(
        await js("document.querySelector('[data-category=svg_text] [data-action=view]').title"),
        '仅查看此图层',
      );
      assert.equal(errors.length, 0, errors.join('\n'));
      console.log(
        'PASS: welcome, collapsed new-map settings, linked planet parameters, WebGL globe, graticules, Tab/Space split, point clicks, menu focus, planar import and saved planet',
      );
      console.log(output);
      clearTimeout(timer);
      app.exit(0);
    } catch (error) {
      console.error(error.stack, errors, output);
      clearTimeout(timer);
      app.exit(1);
    }
  });
});
require("../../electron/main.cjs");
