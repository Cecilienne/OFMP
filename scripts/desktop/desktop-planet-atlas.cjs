const { selectPlanetProjection, promptPlanetWriteBack } = require('../helpers/desktop-planet-controls.cjs');
const projectRoot = require("../helpers/project-root.cjs");
const { app, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const output = path.join(projectRoot, "scripts", '../.desktop-test/planet-atlas-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
let savePath = path.join(output, 'saved.ofmp');
dialog.showSaveDialog = async () => ({ canceled: false, filePath: savePath });
const timer = setTimeout(() => app.exit(1), 90000);
app.on('browser-window-created', (_, win) => {
  const errors = [];
  win.webContents.on('console-message', event => {
    if (event.level === 'error') errors.push(event.message);
  });
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents, js = code => wc.executeJavaScript(code),
      wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const click = async (x, y) => {
      for (const type of ['mouseMove', 'mouseDown', 'mouseUp'])
        wc.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), button: 'left' });
      await wait(120);
    };
    wc.setBackgroundThrottling(false);
    try {
      await fs.mkdir(output, { recursive: true });
      await wait(300);
      await js("document.querySelector('[data-start=\"1\"]').click()");
      await js("document.getElementById('planetSettingsApply').click()");
      await wait(900);
      assert.equal(await js("document.querySelector('.planet-globe').hidden"), false);
      assert.ok(await js("document.querySelector('.planet-globe canvas')?.width > 0"));
      await fs.writeFile(path.join(output, 'globe.png'), (await wc.capturePage()).toPNG());
      await selectPlanetProjection(js, 'last-map');
      await wait(250);
      const state = await js(`(async () => {
        const {createProject,addFeature}=await import('./src/editor/model/model.js');
        const source=createProject();source.extent={width:10000,height:8000};
        addFeature(source,'primary',[{x:0,y:4000},{x:10000,y:4000}]);
        const file=new File([JSON.stringify(source)],'flat.ofmp');
        const dt=new DataTransfer();dt.items.add(file);
        const input=document.querySelector('#viewport input[type=file]');
        input.files=dt.files;input.dispatchEvent(new Event('change'));
        return true;
      })()`);
      assert.ok(state);
      for (let i = 0; i < 30 && !(await js("!!document.querySelector('#planetPlacement[open]')")); i++) await wait(100);
      assert.ok(await js("!!document.querySelector('#planetPlacement[open]')"));
      await js("document.getElementById('longitude').value=50;document.getElementById('latitude').value=30;document.getElementById('planetPlacementApply').click()");
      await wait(900);
      await js("document.getElementById('save').click()");
      await wait(400);
      const saved = JSON.parse(await fs.readFile(savePath, 'utf8'));
      assert.equal(saved.coordinateSystem.type, 'planet');
      assert.equal(saved.features.length, 0);
      assert.equal(Object.keys(saved.nodes).length, 0);
      assert.equal(Object.keys(saved.extensions.planetAtlas.features).length, 1);
      assert.ok(Object.keys(saved.extensions.planetAtlas.tiles).length > 0);
      const flatState = () => js("document.querySelector('.planet-globe').__planetRenderProbe().flatTileState");
      let display = await flatState();
      for (let i = 0; i < 30 && display.ready === 0; i++) {
        await wait(100);
        display = await flatState();
      }
      assert.ok(display.ready > 0 && !display.errors.length, JSON.stringify(display));
      await fs.writeFile(path.join(output, 'map.png'), (await wc.capturePage()).toPNG());
      const corners = await js(`(async () => {
        const {projectCoordinate,planetParameters}=await import('./src/planet/coordinates.js');
        const v=document.querySelector('.planet-globe').__planetViewportProbe();
        const r=document.getElementById('map').getBoundingClientRect();
        return [[46,34],[54,26]].flatMap(([lon,lat])=>{
          const p=projectCoordinate(lon,lat,planetParameters());
          return [r.x+(p.x-v.x)/v.w*r.width,r.y+(p.y-v.y)/v.h*r.height];
        });
      })()`);
      savePath = path.join(output, 'crop.ofmp');
      await js("document.querySelector('[data-planet=crop]').click()");
      await click(corners[0], corners[1]);
      await click(corners[2], corners[3]);
      wc.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
      wc.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
      await wait(600);
      const crop = JSON.parse(await fs.readFile(savePath, 'utf8'));
      assert.equal(crop.extensions.planetOrigin.atlasProjectId, saved.id);
      assert.ok(crop.features.length > 0);
      for (const point of Object.values(crop.nodes)) point.y += 5;
      await promptPlanetWriteBack(js);
      const content = JSON.stringify(crop);
      await js(`(() => {
        const file=new File([${JSON.stringify(content)}],'edited.ofmp');
        const dt=new DataTransfer();dt.items.add(file);
        const input=document.querySelector('#viewport input[type=file]');
        input.files=dt.files;input.dispatchEvent(new Event('change'));
      })()`);
      await wait(700);
      await js("document.getElementById('save').click()");
      await wait(350);
      const replaced = JSON.parse(await fs.readFile(path.join(output, 'saved.ofmp'), 'utf8'));
      assert.ok(Object.keys(replaced.extensions.planetAtlas.features).length >= 1);
      assert.notDeepEqual(replaced.extensions.planetAtlas.nodes,
        saved.extensions.planetAtlas.nodes, 'writeback changes geographic nodes');
      await selectPlanetProjection(js, 'globe');
      await wait(1000);
      await fs.writeFile(path.join(output, 'globe-road.png'), (await wc.capturePage()).toPNG());
      await selectPlanetProjection(js, 'last-map');
      await js("(() => { const select=document.querySelector('#planetProjection');select.value='north';select.dispatchEvent(new Event('change')); })()");
      await wait(300);
      savePath = path.join(output, 'polar-crop.ofmp');
      await js("document.querySelector('[data-planet=crop]').click()");
      const polarCorners = await js(`(() => {
        const r=document.getElementById('map').getBoundingClientRect();
        return [r.x+r.width*.48,r.y+r.height*.48,r.x+r.width*.52,r.y+r.height*.52];
      })()`);
      await click(polarCorners[0], polarCorners[1]);
      await click(polarCorners[2], polarCorners[3]);
      wc.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
      wc.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
      await wait(500);
      const polarCrop = JSON.parse(await fs.readFile(savePath, 'utf8'));
      assert.equal(polarCrop.extensions.planetOrigin.planet.editorProjection, 'mercator');
      assert.ok(polarCrop.extent.width > 0 && polarCrop.extent.height > 0);
      const polarEdited = await js(`(async () => {
        const {addFeature}=await import('./src/editor/model/model.js');
        const map=${JSON.stringify(polarCrop)};
        addFeature(map,'street',[
          {x:map.extent.width*.4,y:map.extent.height*.5},
          {x:map.extent.width*.6,y:map.extent.height*.5}]);
        return JSON.stringify(map);
      })()`);
      await promptPlanetWriteBack(js);
      await js(`(() => {
        const file=new File([${JSON.stringify(polarEdited)}],'polar-edited.ofmp');
        const dt=new DataTransfer();dt.items.add(file);
        const input=document.querySelector('#viewport input[type=file]');
        input.files=dt.files;input.dispatchEvent(new Event('change'));
      })()`);
      await wait(500);
      await js("document.getElementById('save').click()");
      await wait(300);
      const polarSaved = JSON.parse(await fs.readFile(path.join(output, 'saved.ofmp'), 'utf8'));
      assert.ok(Object.keys(polarSaved.extensions.planetAtlas.features).length >
        Object.keys(replaced.extensions.planetAtlas.features).length);
      await selectPlanetProjection(js, 'globe');
      await wait(700);
      await fs.writeFile(path.join(output, 'polar-globe.png'),
        (await wc.capturePage()).toPNG());
      const globeCenter = await js(`(() => {
        const r=document.querySelector('.planet-globe canvas').getBoundingClientRect();
        return {x:r.x+r.width/2,y:r.y+r.height/2};
      })()`);
      for (let i = 0; i < 30; i++)
        wc.sendInputEvent({ type: 'mouseWheel', x: Math.round(globeCenter.x),
          y: Math.round(globeCenter.y), deltaY: 100, deltaX: 0 });
      await wait(900);
      await fs.writeFile(path.join(output, 'polar-globe-detail.png'),
        (await wc.capturePage()).toPNG());
      assert.equal(errors.length, 0, errors.join('\n'));
      console.log('PASS: planet atlas persistence, read-only viewport, crop writeback, globe and polar crop');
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
