const { selectPlanetProjection, promptPlanetWriteBack } = require('../helpers/desktop-planet-controls.cjs');
const projectRoot = require('../helpers/project-root.cjs');
const { app, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

const output = path.join(projectRoot, '.desktop-test', 'planet-import-matrix-' + Date.now());
const savedPath = path.join(output, 'saved.ofmp');
let currentSavePath = savedPath;
app.setPath('userData', path.join(output, 'profile'));
dialog.showSaveDialog = async () => ({ canceled: false, filePath: currentSavePath });
const timeout = setTimeout(() => app.exit(1), 180000);

app.on('browser-window-created', (_, win) => {
  const errors = [];
  win.webContents.on('console-message', (_, level, message) => { if (level >= 3) errors.push(message); });
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    const js = (code) => wc.executeJavaScript(code);
    const wait = (ms = 120) => new Promise(resolve => setTimeout(resolve, ms));
    const key = async (keyCode) => {
      wc.sendInputEvent({ type: 'keyDown', keyCode });
      wc.sendInputEvent({ type: 'keyUp', keyCode });
      await wait();
    };
    const click = async (x, y) => {
      for (const type of ['mouseMove', 'mouseDown', 'mouseUp'])
        wc.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), button: 'left' });
      await wait();
    };
    const mapBox = () => js('document.getElementById("map").getBoundingClientRect().toJSON()');
    const mapPoint = async (fx, fy) => {
      const r = await mapBox();
      return { x: r.x + r.width * fx, y: r.y + r.height * fy };
    };
    const waitFlat = async () => {
      for (let i = 0; i < 100; i++) {
        if (await js('(()=>{const a=document.querySelector(".planet-vector-overlay[aria-label=\\"星球只读地图预览\\"]")?.getAttribute("src")||"";const b=document.querySelector(".planet-raster-overlay")?.getAttribute("src")||"";return a.length>20||b.length>20})()')) return;
        await wait(120);
      }
      throw Error('flat preview timeout');
    };
    const importFile = async (name, body, type, expected = 'reference') => {
      const before = await js('document.querySelectorAll("[data-planet-reference]").length');
      const objectsBefore = await js('document.querySelectorAll("#layerList [data-category]").length');
      const encoded = body === 'canvas' ? null : Buffer.from(body).toString('base64');
      await js(`(async()=>{let f;if(${JSON.stringify(body === 'canvas')}){const c=document.createElement('canvas');c.width=64;c.height=64;const x=c.getContext('2d');x.fillStyle='#3f91a6';x.fillRect(0,0,64,64);x.fillStyle='#f4d27c';x.beginPath();x.arc(32,32,22,0,Math.PI*2);x.fill();x.strokeStyle='#fff';x.lineWidth=6;x.beginPath();x.moveTo(0,60);x.lineTo(64,4);x.stroke();const b=await new Promise(r=>c.toBlob(r,'image/png'));f=new File([b],${JSON.stringify(name)},{type:${JSON.stringify(type)}})}else{const b=Uint8Array.from(atob(${JSON.stringify(encoded)}),c=>c.charCodeAt(0));f=new File([b],${JSON.stringify(name)},{type:${JSON.stringify(type)}})}const d=new DataTransfer();d.items.add(f);const i=document.getElementById('fileImport');i.files=d.files;i.dispatchEvent(new Event('change',{bubbles:true}))})()`);
      for (let i = 0; i < 80 && !(await js('document.getElementById("importDialog")?.open')); i++) await wait(100);
      assert.equal(await js('!!document.getElementById("importDialog")?.open'), true, `${name} import dialog`);
      await js(`(()=>{const p=document.getElementById("importPlacement");if(p)p.value="view";const s=document.getElementById("importScale");if(s){s.value=${type === 'image/png' ? 5000000 : 200000};s.dispatchEvent(new Event("input",{bubbles:true}))}document.getElementById("confirmImport").click()})()`);
      for (let i = 0; i < 100 && (await js('document.getElementById("importDialog")?.open')); i++) await wait(120);
      assert.equal(await js('!!document.getElementById("importDialog")?.open'), false, `${name} import completion`);
      await wait(600);
      const after = await js('document.querySelectorAll("[data-planet-reference]").length');
      if (expected === 'reference') assert.equal(after, before + 1, `${name} creates one atlas reference`);
      else {
        const materialized = await js('({rows:document.querySelectorAll("#layerList .layer").length,count:document.getElementById("count")?.textContent,html:document.getElementById("layerList")?.innerHTML.slice(0,800)})');
        assert.ok(Number(String(materialized.count || '').match(/\d+/)?.[0] || 0) > 0,
          `${name} materializes editable SVG objects`);
      }
    };
    const layerState = async () => {
      const ids = await js('[...document.querySelectorAll("[data-planet-reference]")].map(e=>e.dataset.planetReference)');
      assert.ok(ids.length >= 2, 'both direct image formats are present');
      for (const id of ids) {
        const row = JSON.stringify(`[data-planet-reference="${id}"]`);
        await js(`document.querySelector(${row}+' [data-action="opacity"]').click()`);
        assert.equal(await js('!!document.querySelector(".layer-opacity-popup")'), true, 'opacity popup opens');
        await js('(()=>{const p=document.querySelector(".layer-opacity-popup input[type=range]");p.value=57;p.dispatchEvent(new Event("input",{bubbles:true}));p.dispatchEvent(new Event("change",{bubbles:true}));document.body.click()})()');
        await wait(100);
      }
      const first = JSON.stringify(`[data-planet-reference="${ids[0]}"]`), second = JSON.stringify(`[data-planet-reference="${ids[1]}"]`);
      await js(`document.querySelector(${first}+' [data-action="visible"]').click()`);
      assert.equal(await js(`document.querySelector(${first})?.classList.contains('off')`), true, 'hidden state applies');
      await js(`document.querySelector(${first}+' [data-action="visible"]').click()`);
      await js(`document.querySelector(${second}+' [data-action="view"]').click()`);
      assert.equal(await js(`document.querySelector(${second}+' [data-action="view"]').classList.contains('on')`), true, 'view-only state applies');
      await js(`document.querySelector(${second}+' [data-action="view"]').click()`);
    };
    const importOFMP = async () => {
      await js(`(async()=>{const {createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:12000000,height:9000000};addFeature(p,'primary',[{x:4500000,y:4500000},{x:7500000,y:4500000}],{name:'OFMP导入道路'});const f=new File([JSON.stringify(p)],'road.ofmp');const d=new DataTransfer();d.items.add(f);const i=document.querySelector('#viewport input[type=file]');i.files=d.files;i.dispatchEvent(new Event('change',{bubbles:true}))})()`);
      for (let i = 0; i < 80 && !(await js('document.getElementById("planetPlacement")?.open')); i++) await wait(100);
      assert.equal(await js('!!document.getElementById("planetPlacement")?.open'), true, 'OFMP placement');
      await js('document.getElementById("longitude").value=0;document.getElementById("latitude").value=0;document.getElementById("planetPlacementApply").click()');
      await wait(900);
      assert.ok(await js('document.getElementById("count")?.textContent.includes("1")'), 'OFMP geometry imported');
    };
    const save = async () => {
      await js('document.getElementById("save").click()');
      for (let i = 0; i < 100; i++) {
        try { return JSON.parse(await fs.readFile(currentSavePath, 'utf8')); } catch { await wait(40); }
      }
      throw Error('save timeout');
    };
    try {
      await fs.mkdir(output, { recursive: true });
      await wait(500);
      await js('document.querySelector("[data-start=\\"1\\"]").click()');
      await js('document.getElementById("planetSettingsApply").click()');
      await wait(900);
      await selectPlanetProjection(js, 'last-map');
      await wait(400);

      await importOFMP();
      const png = 'canvas';
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="64"><rect width="96" height="64" fill="#3f91a6"/><circle cx="48" cy="32" r="22" fill="#f4d27c"/><path d="M0 60L96 4" stroke="#ffffff" stroke-width="6"/></svg>';
      await importFile('direct.png', png, 'image/png');
      await importFile('direct-2.png', png, 'image/png');
      await importFile('direct.svg', Buffer.from(svg), 'image/svg+xml', 'svg');
      await layerState();
      await fs.writeFile(path.join(output, 'mercator.png'), (await wc.capturePage()).toPNG());

      for (const projection of ['mercator', 'north', 'south']) {
        await js(`(()=>{const e=document.querySelector('#planetProjection');e.value=${JSON.stringify(projection)};e.dispatchEvent(new Event('change',{bubbles:true}))})()`);
        await wait(projection === 'mercator' ? 700 : 1200);
        await waitFlat();
        await layerState();
        await fs.writeFile(path.join(output, `${projection}-map.png`), (await wc.capturePage()).toPNG());
        await selectPlanetProjection(js, 'globe');
        await wait(1200);
        await fs.writeFile(path.join(output, `${projection}-globe.png`), (await wc.capturePage()).toPNG());
        await selectPlanetProjection(js, 'last-map');
        await waitFlat();
      }

      // Crop through the real UI, edit the OFMP result, and import it back to
      // the planet. This exercises the same writeback path as user editing.
      await js('(()=>{const e=document.querySelector("#planetProjection");e.value="mercator";e.dispatchEvent(new Event("change",{bubbles:true}))})()');
      await wait(700); await waitFlat();
      const a = await mapPoint(.33, .33), b = await mapPoint(.67, .67);
      const cropPath = path.join(output, 'crop.ofmp');
      currentSavePath = cropPath;
      await js('document.querySelector("[data-planet=crop]").click()');
      await click(a.x, a.y); await click(b.x, b.y); await key('Enter'); await wait(700);
      const crop = JSON.parse(await fs.readFile(cropPath, 'utf8'));
      assert.equal(crop.coordinateSystem.type, 'local', 'crop creates local OFMP');
      crop.name = 'direct-import-crop';
      const editedCrop = await js(`(async()=>{const {addFeature}=await import('./src/editor/model/model.js');const p=${JSON.stringify(crop)};addFeature(p,'street',[{x:p.extent.width*.35,y:p.extent.height*.5},{x:p.extent.width*.65,y:p.extent.height*.5}],{name:'编辑后的 OFMP 道路'});return JSON.stringify(p)})()`);
      await fs.writeFile(cropPath, JSON.stringify(crop));
      await promptPlanetWriteBack(js);
      await wait(450);
      currentSavePath = savedPath;
      await js(`(()=>{const f=new File([${JSON.stringify(editedCrop)}],"edited.ofmp");const d=new DataTransfer();d.items.add(f);const i=document.querySelector("#viewport input[type=file]");i.files=d.files;i.dispatchEvent(new Event("change"))})()`);
      for (let i = 0; i < 100 && !(await js('document.body.classList.contains("planet-overview")')); i++) await wait(150);
      assert.equal(await js('document.body.classList.contains("planet-overview")'), true, 'edited OFMP returns to planet overview');
      await wait(300);
      const saved = await save();
      assert.equal(saved.coordinateSystem.type, 'planet');
      assert.ok(Object.keys(saved.extensions.planetAtlas.references).length >= 2, 'image references survive writeback');
      assert.ok(Object.keys(saved.extensions.planetAtlas.features).length >= 1, 'edited OFMP geometry writes back');
      await selectPlanetProjection(js, 'globe');
      await wait(1000);
      await fs.writeFile(path.join(output, 'writeback-globe.png'), (await wc.capturePage()).toPNG());
      assert.equal(errors.length, 0, errors.join('\n'));
      console.log('PLANET_IMPORT_MATRIX_PASS', output);
      clearTimeout(timeout); app.exit(0);
    } catch (error) {
      try { await fs.writeFile(path.join(output, 'failure.png'), (await wc.capturePage()).toPNG()); } catch {}
      console.error(error.stack || error, errors, output);
      clearTimeout(timeout); app.exit(1);
    }
  });
});
require('../../electron/main.cjs');
