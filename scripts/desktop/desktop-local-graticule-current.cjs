const { app } = require('electron');
const fs = require('node:fs/promises'), path = require('node:path'), assert = require('node:assert/strict');
const root = require('../helpers/project-root.cjs');
const { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const output = path.join(root, '.desktop-test/local-graticule');
app.setPath('userData', path.join(output, 'profile'));
const timer = setTimeout(() => app.exit(2), 180000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents;
  if (!wc.getURL().endsWith('/index.html')) return;
  console.log('LOADED', wc.getURL());
  wc.on('console-message', details => { if (details.level === 'error' || details.level >= 3) console.error(details.message); });
  const run = expression => wc.executeJavaScript(expression), wait = ms => new Promise(r => setTimeout(r, ms));
  const input = await createNativeInput(wc);
  const until = async expression => {
    for (let i = 0; i < 300; i++) { if (await run(expression)) return; await wait(50); }
    throw Error('Timeout: ' + expression);
  };
  const click = async selector => input.click(await run(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`));
  try {
    await fs.mkdir(output, { recursive: true }); win.setSize(1500, 950); win.setIgnoreMouseEvents(true); wc.focus();
    await until("typeof __ofmpLoadProjectForTest==='function'");
    await run('window.confirm=()=>true;true');
    const results = [];
    for (const projection of ['mercator', 'north', 'south']) {
      console.log('PROJECTION', projection);
      await run(`(async()=>{
        const{createPlanet}=await import('./src/planet/project.js');
        const{projectCoordinate}=await import('./src/planet/coordinates.js');
        const{archivePlanetEdits}=await import('./src/planet/atlas.js');
        const{reprojectProject}=await import('./src/planet/reproject.js');
        const p=createPlanet(),planet=p.extensions.planet;
        reprojectProject(p,{...planet,view:${JSON.stringify(projection)},editorProjection:${JSON.stringify(projection)},graticule:true});
        const current=p.extensions.planet,q=projectCoordinate(30,${projection === 'south' ? -70 : 70},current);
        current.viewport={x:q.x-18000,y:q.y-12000,w:36000,h:24000,projection:current.editorProjection};
        archivePlanetEdits(p);await __ofmpLoadProjectForTest(p);
      })()`);
      assert.equal(await run("document.getElementById('planetProjection').value"), projection, 'start from the actual requested overview projection');
      console.log('PROJECT_READY');
      await wait(300); await click('[data-planet="edit"]');
      const points = await run("(()=>{const r=document.getElementById('map').getBoundingClientRect();return[.25,.75].map(t=>({x:r.x+r.width*t,y:r.y+r.height*t}))})()");
      for (const point of points) await input.click(point);
      await input.key('Enter');
      console.log('SELECTED');
      await until("!document.querySelector('[data-planet=save-edit]').hidden");
      await until("document.getElementById('operationProgress')?.hidden!==false");
      // All local workspaces are deliberately Mercator, including selections
      // made from a polar overview. Check that frame instead of pretending the
      // local editor retains the overview projection.
      assert.equal(await run("document.querySelector('.planet-globe').__planetEditProbe().origin.planet.editorProjection"), 'mercator');
      if (!await run("document.getElementById('grid').checked")) await run("document.getElementById('grid').click()");
      await wait(200);
      const check = async () => {
        const state = await run(`(()=>{const c=document.querySelector('.planet-coordinate-overlay'),d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
          let painted=0;for(let i=3;i<d.length;i+=4)if(d[i])painted++;
          return{visible:c.style.display,lines:+c.dataset.gridLines,labels:+c.dataset.gridLabels,painted,metricGrid:!!document.querySelector('#scene [data-grid]')};})()`);
        assert.equal(state.visible, 'block'); assert.ok(state.lines > 0 && state.labels > 0 && state.painted > 100);
        assert.equal(state.metricGrid, false, 'local planet edit must never draw the metre grid');
        return state;
      };
      const before = await check();
      await fs.writeFile(path.join(output, projection + '.png'), (await wc.capturePage()).toPNG());
      await input.wheel(points[0], -300); await wait(200); const zoomed = await check();
      await run("document.getElementById('grid').click()"); await wait(80);
      assert.equal(await run("document.querySelector('.planet-coordinate-overlay').style.display"), 'none');
      await run("document.getElementById('grid').click()"); await wait(80); await check();
      results.push({ projection, before, zoomed });
      await click('[data-planet="cancel-edit"]');
      await until("document.querySelector('[data-planet=save-edit]').hidden");
    }
    await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2));
    console.log(JSON.stringify(results)); clearTimeout(timer); app.exit(0);
  } catch (error) {
    console.error(error); await fs.writeFile(path.join(output, 'failure.png'), (await wc.capturePage()).toPNG()).catch(() => {});
    clearTimeout(timer); app.exit(1);
  }
}));
require('../../electron/main.cjs');
