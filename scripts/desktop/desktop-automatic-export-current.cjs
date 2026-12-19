const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const output = path.resolve('.desktop-test/automatic-alignment/interface');
app.setPath('userData', path.join(output, 'profile'));
const timeout = setTimeout(() => app.exit(2), 120000);
app.once('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents;
  const run = (js) => wc.executeJavaScript(js, true);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (js) => {
    for (let i = 0; i < 600; i++) { if (await run(js)) return; await wait(50); }
    throw Error('Timeout: ' + js);
  };
  try {
    await fs.mkdir(output, { recursive: true });
    await until('typeof __ofmpLoadProjectForTest === "function"');
    win.setSize(1400, 900);
    await wait(300);
    const input = await createNativeInput(wc);
    await run(`(async()=>{const {createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();
      p.extent={width:4000,height:3000};p.extensions.display.snap=false;
      const ps=[{x:200,y:300},{x:1000,y:300},...Array.from({length:9},(_,i)=>({x:1000+1000*Math.sin(i*.14),y:1300-1000*Math.cos(i*.14)})),{x:2200,y:2200}];
      addFeature(p,'rail',ps,{id:'sketch'});await __ofmpLoadProjectForTest(p);})()`);
    await wait(400);
    for (const [x, y] of [[600, 300], [800, 300], [1200, 320], [1500, 440]]) {
      const point = await run(`(()=>{const p=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return {x:p.x,y:p.y}})()`);
      await input.click(point);
      if (await run('__ofmpSelectionSummary().selected.includes("sketch")')) break;
    }
    assert.ok(await run('__ofmpSelectionSummary().selected.includes("sketch")'));
    await input.key('h');
    await until('!!document.querySelector("#smoothRealRailway")');
    if (!await run('document.querySelector("#smoothRealRailway").checked')) {
      const toggle = await run(`(()=>{const r=document.querySelector('#smoothRealRailway').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);
      await input.click(toggle);
    }
    await until('!!document.querySelector("#railwayPreset")');
    await until('!!document.querySelector("#smoothDialogApply")&&!document.querySelector("#smoothDialogApply").disabled');
    assert.equal(await run('!!document.getElementById("railwayOverview")'), false);
    for (const language of ['zh-CN', 'en']) {
      await run(`import('./src/editor/ui/i18n.js').then(m=>m.setLocale(${JSON.stringify(language)}))`);
      for (const width of [1400, 1000]) {
        win.setSize(width, 900);
        await wait(300);
        await fs.writeFile(path.join(output, `automatic-${language}-${width}.png`), (await wc.capturePage()).toPNG());
        const overflow = await run(`(()=>{const p=document.querySelector('#railwayPreset').closest('.railway-editor');const b=p.getBoundingClientRect();return [...p.querySelectorAll('input,select')].filter(e=>{const r=e.getBoundingClientRect();return r.width&&r.right>b.right+2}).map(e=>e.id)})()`);
        assert.deepEqual(overflow, []);
        if (language === 'en') assert.equal(await run(`/[\\u3400-\\u9fff]/.test(document.querySelector('#railwayPreset').closest('.railway-editor').innerText)`), false);
      }
    }
    const exports = await run(`(async()=>{const {createProject,addFeature}=await import('./src/editor/model/model.js');
      const {renderExportMap}=await import('./src/editor/render/export-map.js');const {exportPreferences}=await import('./src/editor/render/export-options.js');
      const p=createProject();p.extent={width:1000,height:700};
      addFeature(p,'street',[{x:50,y:200},{x:900,y:200}],{id:'road-a'});
      addFeature(p,'building',[{x:300,y:100},{x:500,y:100},{x:500,y:400},{x:300,y:400}],{id:'building'});
      addFeature(p,'street',[{x:100,y:500},{x:900,y:500}],{id:'road-b'});
      const o=exportPreferences(p);o.line.layers.building=true;
      const line=renderExportMap(p,1000,'line',o.line), normal=renderExportMap(p,1000,'normal',o.normal);
      for(const svg of [line,normal]){const doc=new DOMParser().parseFromString(svg,'image/svg+xml');if(doc.querySelector('parsererror'))throw Error(doc.documentElement.textContent);
        const ids=[...doc.querySelectorAll('[id]')].map(e=>e.id);if(new Set(ids).size!==ids.length)throw Error('Duplicate SVG ids');}
      const doc=new DOMParser().parseFromString(line,'image/svg+xml');
      if(doc.querySelectorAll('[data-export-layer="street"]').length!==1||doc.querySelectorAll('[data-export-layer="building"]').length!==1)throw Error('Non-unique line-map layer');
      if(doc.querySelector('[data-export-layer="street"]').querySelectorAll('path[data-id]').length!==2)throw Error('Roads not grouped together');
      if(normal!==renderExportMap(p,1000,'normal',o.normal,{editableLayers:false}))throw Error('Normal painter order changed');
      return {line,normal};})()`);
    for (const [mode, svg] of Object.entries(exports)) await fs.writeFile(path.join(output, mode + '.svg'), svg);
    const preview = new BrowserWindow({ width: 1600, height: 650, show: false, webPreferences: { offscreen: true } });
    await preview.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(`<style>body{margin:0;background:white;display:flex}section{width:50%}svg{width:100%;height:auto}</style><section>${exports.normal}</section><section>${exports.line}</section>`));
    await wait(200);
    const previewImage = (await preview.webContents.capturePage()).toPNG();
    assert.ok(previewImage.length > 1000);
    await fs.writeFile(path.join(output, 'export-comparison.png'), previewImage);
    console.log('Automatic alignment interface: Chinese/English, wide/narrow, no overview slider.');
    console.log('SVG parsed in Chromium: valid XML, unique ids, one semantic layer per line-map layer; normal painter order retained.');
    clearTimeout(timeout); app.exit(0);
  } catch (error) { console.error(error); clearTimeout(timeout); app.exit(1); }
}));
require('../../electron/main.cjs');
