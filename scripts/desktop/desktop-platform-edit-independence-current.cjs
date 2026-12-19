const { app } = require('electron');
const fs = require('node:fs/promises'), path = require('node:path'), assert = require('node:assert/strict');
const root = require('../helpers/project-root.cjs');
const appRoot = process.env.OFMP_TEST_APP_ROOT || root;
const { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const output = path.join(root, '.desktop-test', 'platform-edit-independence-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timer = setTimeout(() => app.exit(2), 150000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents;
  if (!wc.getURL().endsWith('/index.html')) return;
  const run = code => wc.executeJavaScript(code), input = await createNativeInput(wc);
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const until = async code => { for (let i = 0; i < 300; i++) { if (await run(code)) return; await wait(30); } throw Error(code); };
  const at = (x, y) => run(`(()=>{const q=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:q.x,y:q.y}})()`);
  const shot = async name => { await wait(150); await fs.writeFile(path.join(output, name + '.png'), (await wc.capturePage()).toPNG()); };
  const ctrl = async key => { await input.keyDown('Control'); await input.key(key); await input.keyUp('Control'); };
  try {
    await fs.mkdir(output, { recursive: true }); win.setSize(1500, 950); win.setIgnoreMouseEvents(true); wc.focus(); wc.setBackgroundThrottling(false);
    await until("typeof __ofmpLoadProjectForTest === 'function'");
    await run(`(async()=>{
      const {createProject,addFeature}=await import('./src/editor/model/model.js');
      const {platformRails,previewPlatformPlan,applyPlatformPlan}=await import('./src/editor/model/platforms.js');
      const {PLATFORM_DEFAULTS,platformPick}=await import('./src/editor/geometry/alignment/platform.js');
      const p=createProject();p.extent={width:900,height:400};p.extensions.display.snap=false;p.extensions.display.lodEnabled=false;
      const rails=[160,176].map(y=>addFeature(p,'rail',[{x:50,y},{x:850,y}]));
      for(const f of rails)f.extensions.platformLocked=true;
      const rs=platformRails(p),plan=previewPlatformPlan(p,platformPick(rs,{x:400,y:168}),{...PLATFORM_DEFAULTS.island,length:200});
      const station=applyPlatformPlan(p,plan);
      for(const f of rails)delete f.extensions.platformLocked;
      window.editPolicyIds={rail:rails[0].id,station:station.id};window.editPolicyFixture=p;
    })()`);
    const results = [];
    for (const subject of ['rail', 'station']) {
      const pair = [];
      for (const bound of [true, false]) {
        await run(`(async()=>{const p=structuredClone(editPolicyFixture);if(!${bound}){
          delete p.extensions.platformLayout;for(const f of p.features)delete f.extensions.railwayPlatform;
        }window.activeEditPolicyFixture=p;await __ofmpLoadProjectForTest(p);})()`);
        await wait(400);
        const before = await run('__ofmpInputDebug().featureNodes');
        await shot(`${subject}-${bound ? 'bound' : 'plain'}-before`);
        const origin = subject === 'rail' ? {x:150,y:160} : {x:400,y:168};
        const target = subject === 'rail' ? {x:150,y:165} : {x:410,y:196};
        await input.click(await at(origin.x, origin.y));
        await wait(150);
        const diagnostic = await run(`({state:__ofmpInputDebug(),selection:__ofmpSelectionSummary(),hit:__ofmpHitDebug(${JSON.stringify(origin)}),camera:__ofmpPerformanceDebug()})`);
        await fs.writeFile(path.join(output,`${subject}-${bound}-selection.json`),JSON.stringify(diagnostic,null,2));
        assert.ok(diagnostic.state.selected.includes((await run('editPolicyIds'))[subject]), 'gesture must target the intended object');
        // Selection can resize the properties panel. Resolve both screen
        // coordinates after it has settled, not before the selection click.
        await input.drag(await at(origin.x, origin.y), await at(target.x, target.y), { steps: 12, settle: 300 });
        const after = await run('__ofmpInputDebug().featureNodes');
        const ids = await run('editPolicyIds');
        assert.notDeepEqual(after.find(f => f.id === ids[subject]).points, before.find(f => f.id === ids[subject]).points);
        if (subject === 'station') {
          for (const rail of before.filter(f => f.category === 'rail')) assert.deepEqual(after.find(f => f.id === rail.id).points, rail.points);
          assert.notEqual(await run(`activeEditPolicyFixture.features.find(f=>f.id===editPolicyIds.station).extensions.platformLocked`), true);
        }
        await shot(`${subject}-${bound ? 'bound' : 'plain'}-after`);
        await ctrl('z'); await wait(150);
        assert.deepEqual(await run('__ofmpInputDebug().featureNodes'), before);
        await input.keyDown('Control'); await input.keyDown('Shift'); await input.key('z'); await input.keyUp('Shift'); await input.keyUp('Control'); await wait(150);
        assert.deepEqual(await run('__ofmpInputDebug().featureNodes'), after);
        pair.push(after);
      }
      const ids = await run('editPolicyIds');
      assert.deepEqual(pair[0].find(f => f.id === ids[subject]).points, pair[1].find(f => f.id === ids[subject]).points);
      results.push({ subject, passed: true });
    }
    await fs.writeFile(path.join(output, 'results.json'), JSON.stringify({ passed: true, results }, null, 2));
    console.log('PLATFORM_EDIT_INDEPENDENCE_PASS', output); clearTimeout(timer); app.exit(0);
  } catch (error) { console.error(error); await shot('failure').catch(() => {}); clearTimeout(timer); app.exit(1); }
}));
require(path.join(appRoot, 'electron/main.cjs'));
