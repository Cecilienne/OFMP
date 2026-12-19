const { selectPlanetProjection } = require('../helpers/desktop-planet-controls.cjs');
const { app, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
const root = require('../helpers/project-root.cjs');
const { createNativeInput } = require('../helpers/desktop-native-input.cjs');

const archivePath = 'C:/Users/18169/Downloads/玭城.ofmp';
const out = path.join(root, '.desktop-test', 'planet-interleaved-archive-' + Date.now());
const targetPath = path.join(out, 'planet-working-copy.ofmp');
const savePath = path.join(out, 'planet-saved.ofmp');
const flatPath = path.join(out, 'flat-region.ofmp');
let source, target, flat, sourceBox, planetBox;

async function prepare() {
  globalThis.crypto ||= crypto.webcrypto;
  source = JSON.parse(await fs.readFile(archivePath, 'utf8'));
  const base = pathToFileURL(root + path.sep).href;
  const [{ createPlanet }, { importMap, cropMap }, atlas, { planetExtent }] = await Promise.all([
    import(new URL('src/planet/project.js', base)),
    import(new URL('src/planet/transfer.js', base)),
    import(new URL('src/planet/atlas.js', base)),
    import(new URL('src/planet/coordinates.js', base)),
  ]);
  target = createPlanet({ name: source.name });
  const world = planetExtent(target.extensions.planet);
  const offset = { x: (world.width - source.extent.width) / 2, y: (world.height - source.extent.height) / 2 };
  importMap(target, source, { ...offset, w: source.extent.width, h: source.extent.height, scale: 1 }, false);
  atlas.archivePlanetEdits(target);

  const density = new Map();
  for (const feature of source.features) {
    const points = feature.nodes.map(id => source.nodes[id]).filter(Boolean);
    if (!points.length) continue;
    const x = points.reduce((sum, p) => sum + p.x, 0) / points.length;
    const y = points.reduce((sum, p) => sum + p.y, 0) / points.length;
    const cell = `${Math.floor(x / 2000)},${Math.floor(y / 2000)}`;
    density.set(cell, (density.get(cell) || 0) + 1);
  }
  const [cx, cy] = [...density].sort((a, b) => b[1] - a[1])[0][0].split(',').map(Number);
  const x = (cx + 0.5) * 2000, y = (cy + 0.5) * 2000;
  sourceBox = { x: x - 600, y: y - 600, w: 1200, h: 1200 };
  planetBox = { x: offset.x + sourceBox.x, y: offset.y + sourceBox.y, w: sourceBox.w, h: sourceBox.h };
  flat = cropMap(source, sourceBox);
  const planetRegion = atlas.planetWindow(target, planetBox, { local: true, projection: target.extensions.planet, detached: true });
  await fs.mkdir(out, { recursive: true });
  await fs.writeFile(targetPath, JSON.stringify(target));
  await fs.writeFile(flatPath, JSON.stringify(flat));
  await fs.writeFile(path.join(out, 'planet-region-before.ofmp'), JSON.stringify(planetRegion));
  return { source, flat, target, sourceBox, planetBox, targetPath, flatPath, savePath, out };
}

const fixture = prepare();
app.setPath('userData', path.join(out, 'profile'));
dialog.showSaveDialog = async () => ({ canceled: false, filePath: savePath });
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [targetPath] });
dialog.showMessageBoxSync = () => 0;
const timer = setTimeout(() => { console.error('Archive audit timeout'); app.exit(2); }, 900000);

app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  try {
    const setup = await fixture;
    const progress = async mark => fs.appendFile(path.join(out, 'progress.log'), `${new Date().toISOString()} ${mark}\n`);
    await progress('window-loaded');
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    wc.on('console-message', (...args) => console.error('renderer:', args[0]?.message || args[2]));
    const run = code => wc.executeJavaScript(code);
    const wait = (ms = 200) => new Promise(resolve => setTimeout(resolve, ms));
    const input = await createNativeInput(wc);
    const until = async (code, limit = 500) => {
      for (let i = 0; i < limit; i++) { if (await run(code)) return; await wait(100); }
      throw Error('Timeout: ' + code);
    };
    const shot = async name => {
      await progress('shot-start ' + name);
      await wait(700);
      const rect = await run(`(()=>{const r=document.getElementById('viewport').getBoundingClientRect();return{x:Math.round(r.x+20),y:Math.round(r.y+60),width:Math.round(r.width-40),height:Math.round(r.height-100)}})()`);
      await fs.writeFile(path.join(out, name + '.png'), (await wc.capturePage(rect)).toPNG());
      await progress('shot-done ' + name);
    };
    const loadDisk = async file => {
      await progress('open-start ' + path.basename(file));
      const quoted = JSON.stringify(file);
      await run(`(async()=>{window.auditOpenResult=await window.desktop.openProject(${quoted})})()`);
      await progress('open-returned');
      const state = await run(`(async()=>{try{const r=window.auditOpenResult;if(!r)throw Error('open cancelled');window.archiveAuditProject=JSON.parse(r.data);await window.__ofmpLoadProjectForTest(window.archiveAuditProject);if(r.token)await window.desktop.projectOpened(r.token);return{features:window.archiveAuditProject.features.length,planet:!!window.archiveAuditProject.extensions.planet,toast:document.getElementById('toast')?.textContent,save:document.getElementById('saveState')?.textContent}}catch(e){return{error:e.stack||String(e)}}})()`);
      await progress('load-result ' + JSON.stringify(state));
      await until('!!document.getElementById("map")');
      await wait(1800);
      await progress('open-done ' + path.basename(file));
    };
    const saveAndReload = async pass => {
      const expectedFeatures = await run('Object.keys(window.archiveAuditProject.extensions.planetAtlas.features).length');
      let prior = null;
      try { prior = (await fs.stat(savePath)).mtimeMs; } catch {}
      await run('document.getElementById("saveAs").click()');
      let data;
      for (let i = 0; i < 100; i++) {
        try {
          const stat = await fs.stat(savePath);
          if (prior == null || stat.mtimeMs !== prior) { data = await fs.readFile(savePath, 'utf8'); break; }
        } catch {}
        await wait(100);
      }
      assert.ok(data, `save pass ${pass + 1} did not create output`);
      const parsed = JSON.parse(data);
      assert.equal(Object.keys(parsed.extensions.planetAtlas.features).length, expectedFeatures);
      await loadDisk(savePath);
      return parsed;
    };
    const chooseProjection = async projection => {
      await selectPlanetProjection(run, projection);
      await wait(900);
      assert.equal(await run('document.querySelector(".planet-globe").__planetViewportProbe().projection'), projection);
    };

    win.setSize(1500, 1000); wc.focus(); await wait(500);
    await progress('begin-flat');
    await loadDisk(flatPath);
    await shot('flat-region-before');
    const flatBefore = await fs.readFile(flatPath, 'utf8');
    await run(`(async()=>{const p=window.archiveAuditProject;const{addFeature}=await import('./src/editor/model/model.js');const id=addFeature(p,'custom_point',[{x:${setup.sourceBox.w / 2},y:${setup.sourceBox.h / 2}}],{name:'audit-added-point'}).id;window.auditAddedId=id;await window.__ofmpLoadProjectForTest(p)})()`);
    await wait(500);
    await shot('flat-region-edited');
    await run(`window.flatEdited=JSON.stringify(window.archiveAuditProject)`);

    await loadDisk(path.join(out, 'planet-region-before.ofmp'));
    await shot('planet-region-before');

    await loadDisk(targetPath);
    await progress('begin-target');
    await run(`(async()=>{Object.assign(window.archiveAuditProject.extensions.planet,{longitude:0,latitude:0,zoom:11,view:'globe'});await window.__ofmpLoadProjectForTest(window.archiveAuditProject)})()`);
    await wait(900);
    await shot('archive-globe-initial');
    for (const projection of ['mercator', 'north', 'south', 'mercator']) {
      await chooseProjection(projection);
      await shot('archive-' + projection + '-cycle-' + (await run('window.projectionAuditIndex=(window.projectionAuditIndex||0)+1')));
      await saveAndReload(projection === 'mercator' ? 0 : 1);
    }

    const { sourceBox: sb, planetBox: pb } = setup;
    const writeRegion = async (box, property) => run(`(async()=>{const{planetWindow,replacePlanetArea}=await import('./src/planet/atlas.js');const{addFeature}=await import('./src/editor/model/model.js');const p=window.archiveAuditProject;const box=${JSON.stringify(box)};const local=planetWindow(p,box,{local:true,projection:p.extensions.planet,detached:true});local.extensions.planetOrigin={planet:structuredClone(p.extensions.planet),box,editMode:'full-geometry',materializedReferenceIds:local.references.map(r=>r.id),referenceMaterializations:{}};const f=local.features.find(q=>q.geometry==='line'&&q.nodes.length>2);if(f){const id=f.nodes[Math.floor(f.nodes.length/2)],q=local.nodes[id];q.x+=0.25;q.y-=0.25}addFeature(local,'custom_point',[{x:box.w/2,y:box.h/2}],{name:${JSON.stringify(property)}});const result=replacePlanetArea(p,local,box);return{features:local.features.length,result,addCount:local.features.filter(q=>q.name===${JSON.stringify(property)}).length}})()`);
    const firstWrite = await writeRegion(pb, 'archive-audit-region-one');
    assert.ok(firstWrite.result.replaced > 0 && firstWrite.addCount === 1);
    await chooseProjection('mercator'); await saveAndReload(2); await shot('archive-after-first-writeback');

    const secondBox = { ...pb, x: pb.x + 1400, y: pb.y + 900 };
    const secondWrite = await writeRegion(secondBox, 'archive-audit-region-two');
    assert.ok(secondWrite.result.replaced > 0 && secondWrite.addCount === 1);
    await chooseProjection('north'); await saveAndReload(3);
    await chooseProjection('mercator'); await saveAndReload(4);

    const finalState = await run(`(()=>{const p=window.archiveAuditProject,a=p.extensions.planetAtlas,features=Object.values(a.features);return{features:features.length,nodes:Object.keys(a.nodes).length,smartSources:features.filter(f=>f.extensions?.smartRoad).length,derived:features.filter(f=>f.extensions?.smartPart).length,missingParents:features.filter(f=>f.extensions?.smartPart?.parent&&!a.features[f.extensions.smartPart.parent]).length,added:features.filter(f=>String(f.name||'').startsWith('archive-audit-region')).length,viewport:document.querySelector('.planet-globe').__planetViewportProbe()}})()`);
    assert.equal(finalState.features, setup.source.features.length + 2);
    assert.equal(finalState.missingParents, 0);
    await shot('archive-final-mercator');

    const localFlatScreenshot = path.join(out, 'flat-region-edited.png');
    const localPlanet = await run(`(async()=>{const{planetWindow}=await import('./src/planet/atlas.js');return planetWindow(window.archiveAuditProject,${JSON.stringify(pb)},{local:true,projection:window.archiveAuditProject.extensions.planet,detached:true})})()`);
    // Keep the in-memory project and the loaded project in sync.  Previously the
    // local project was loaded without updating archiveAuditProject, so the
    // screenshot was local while the saved JSON still belonged to the full
    // planet.  That made the pixel/data comparison meaningless.
    await run(`(async()=>{window.archiveAuditProject=${JSON.stringify(localPlanet)};await window.__ofmpLoadProjectForTest(window.archiveAuditProject)})()`);
    await wait(1000); await shot('planet-region-edited');
    const planetLocalData = await run('JSON.stringify(window.archiveAuditProject)');
    await fs.writeFile(path.join(out, 'planet-region-edited.ofmp'), planetLocalData);
    await fs.writeFile(path.join(out, 'flat-region-before.ofmp'), flatBefore);
    await fs.writeFile(path.join(out, 'audit-summary.json'), JSON.stringify({
      archive: archivePath, sourceFeatures: setup.source.features.length,
      sourceNodes: Object.keys(setup.source.nodes).length, flatCropFeatures: setup.flat.features.length,
      firstWrite, secondWrite, finalState, screenshots: ['flat-region-before.png','flat-region-edited.png','archive-globe-initial.png','archive-final-mercator.png','planet-region-edited.png'],
      note: 'Raw PNG pixel diff is computed by the companion Python comparison after this Electron run.'
    }, null, 2));
    console.log(JSON.stringify({ output: out, firstWrite, secondWrite, finalState }));
    clearTimeout(timer); app.exit(0);
  } catch (error) { console.error(error.stack || error); clearTimeout(timer); app.exit(1); }
}));
require('../../electron/main.cjs');
