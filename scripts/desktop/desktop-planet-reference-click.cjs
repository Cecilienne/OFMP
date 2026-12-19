const { app, dialog } = require('electron');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = require('../helpers/project-root.cjs');
const { createNativeInput } = require('../helpers/desktop-native-input.cjs');

const output = path.join(root, '.desktop-test', 'planet-reference-click-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
dialog.showMessageBoxSync = () => 0;
const timeout = setTimeout(() => { console.error('Planet reference click audit timeout'); app.exit(2); }, 120000);

app.on('browser-window-created', (_, win) => {
  win.webContents.once('did-finish-load', async () => {
    try {
      const wc = win.webContents;
      wc.setBackgroundThrottling(false);
      const input = await createNativeInput(wc);
      const run = code => wc.executeJavaScript(code);
      await run(`(async()=>{
        const {createPlanet}=await import('./src/planet/project.js');
        const {projectCoordinate}=await import('./src/planet/coordinates.js');
        const {archivePlanetEdits}=await import('./src/planet/atlas.js');
        const p=createPlanet();
        Object.assign(p.extensions.planet,{view:'globe',longitude:0,latitude:0,zoom:1});
        const c=document.createElement('canvas'); c.width=4; c.height=4;
        const x=c.getContext('2d'); x.fillStyle='#335577'; x.fillRect(0,0,4,4);
        const data=c.toDataURL();
        const a=projectCoordinate(-60,50,p.extensions.planet),b=projectCoordinate(60,-50,p.extensions.planet);
        p.references.push({id:'world',kind:'image',name:'World',data,x:a.x,y:a.y,width:b.x-a.x,height:b.y-a.y,opacity:1,visible:true});
        archivePlanetEdits(p);
        window.testPlanet=p;
        await window.__ofmpLoadProjectForTest(p);
      })()`);
      await new Promise(resolve => setTimeout(resolve, 900));
      const canvas = await run(`(()=>{const c=document.querySelector('.planet-globe canvas');const r=c.getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2}})()`);
      await input.click(canvas);
      await new Promise(resolve => setTimeout(resolve, 250));
      const state = await run(`(()=>({transform:!!document.querySelector('#referenceTransform'),planarTabs:[...document.querySelectorAll('.property-tabs [data-tab]')].map(x=>x.dataset.tab).filter(x=>['properties','style','layer'].includes(x)),selection:window.__ofmpSelectionSummary().referenceSelection}))()`);
      assert.equal(state.transform, true, JSON.stringify(state));
      assert.deepEqual(state.planarTabs, [], JSON.stringify(state));
      console.log('PLANET_REFERENCE_CLICK_PASS', JSON.stringify(state));
      input.close();
      clearTimeout(timeout);
      app.exit(0);
    } catch (error) {
      console.error(error.stack || error);
      clearTimeout(timeout);
      app.exit(1);
    }
  });
});

app.whenReady();
require('../../electron/main.cjs');
