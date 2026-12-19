const { app } = require('electron');
const fs = require('node:fs/promises'), path = require('node:path'), assert = require('node:assert/strict');
const root = require('../helpers/project-root.cjs');
const appRoot = process.env.OFMP_RADIUS_APP_ROOT || root;
const { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const output = path.join(root, '.desktop-test/radius-step-interface');
app.setPath('userData', path.join(output, 'profile'));
const timeout = setTimeout(() => app.exit(2), 180000);
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', async () => {
  const wc = win.webContents;
  if (!wc.getURL().endsWith('/index.html')) return;
  const run = code => wc.executeJavaScript(code).catch(error=>{console.error('Renderer expression:',code);throw error;}), wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const until = async code => { for (let i = 0; i < 800; i++) { if (await run(code)) return; await wait(30); } throw Error('Timeout: ' + code); };
  const input = await createNativeInput(wc);
  const click = async selector => {
    await run(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'nearest'})`);
    await input.click(await run(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`));
  };
  const type = async (selector, text, commit = true) => {
    await click(selector); await input.keyDown('Control'); await input.key('a'); await input.keyUp('Control');
    await input.key('Backspace');
    if (text) await wc.debugger.sendCommand('Input.insertText', { text });
    if (commit) await input.key('Tab'); await wait(120);
  };
  const at = (x, y) => run(`(()=>{const p=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:p.x,y:p.y}})()`);
  const shot = async name => fs.writeFile(path.join(output, name + '.png'), (await wc.capturePage()).toPNG());
  const layout = async selector => {
    const result = await run(`(()=>{const root=document.querySelector(${JSON.stringify(selector)});const b=root.getBoundingClientRect();return {chinese:/[\\u3400-\\u9fff]/.test(root.innerText),overflow:[...root.querySelectorAll('input,select')].filter(e=>{const r=e.getBoundingClientRect();return r.width&&(r.right>b.right+2||r.left<b.left-2)}).map(e=>e.id)}})()`);
    assert.deepEqual(result.overflow, []); return result;
  };
  try {
    await fs.mkdir(output, { recursive: true }); win.setSize(1400, 950); win.setIgnoreMouseEvents(true); wc.setBackgroundThrottling(false); wc.focus();
    await until("typeof __ofmpLoadProjectForTest==='function'");
    const loadQuick = async () => {
      await run(`(async()=>{const{createProject}=await import('./src/editor/model/model.js');
        window.radiusFixture=createProject();radiusFixture.extent={width:1000,height:800};radiusFixture.extensions.display.snap=false;
        await __ofmpLoadProjectForTest(radiusFixture);})()`);
      await input.key('q'); await until("!!document.getElementById('engineeringQuick-radiusStep')");
    };
    await loadQuick();
    await type('#engineeringQuick-radiusStep', '10');
    assert.equal(await run(`(async()=> (await import('./src/editor/model/engineering-constraints.js')).engineeringConstraints(radiusFixture,'road').quick.radiusStep)()`), 10);
    for (const language of ['zh-CN', 'en']) {
      await run(`import('./src/editor/ui/i18n.js').then(m=>m.setLocale('${language}'))`);
      win.setSize(1050, 950); await wait(160);
      const result = await layout('.engineering-editor'); if (language === 'en') assert.equal(result.chinese, false);
      await shot('quick-' + language);
    }
    win.setSize(1400, 950); await wait(150);
    if (await run("document.getElementById('snap').checked")) await click('#snapToolbar');
    assert.equal(await run("document.getElementById('snap').checked"), false);
    await input.click(await at(150, 580)); await input.click(await at(235, 580));
    await input.move(await at(355, 624)); await wait(220); await shot('quick-discrete-preview');
    await input.click(await at(355, 624)); await input.key('Enter');
    const automatic = await run(`radiusFixture.extensions.engineeringGuides.road.filter(g=>g.type==='arc').map(g=>g.radius)`);
    assert.ok(automatic.length); automatic.forEach(r => assert.ok(Math.abs(r / 10 - Math.round(r / 10)) < 1e-8));
    await click('#engineeringCancel'); await input.key('q');
    assert.equal(await run("document.querySelector('#engineeringQuick-radiusStep').value"), '10');
    await type('#engineeringQuick-radiusStep', '');
    assert.equal(await run(`(async()=> (await import('./src/editor/model/engineering-constraints.js')).engineeringConstraints(radiusFixture,'road').quick.radiusStep)()`), null);
    await type('#engineeringQuick-radiusStep', '10');
    await click('.engineering-editor h3');
    await input.click(await at(150, 200)); await input.click(await at(235, 200));
    await input.move(await at(365, 250)); await wait(150);
    // The radius prompt is a text input. Entering an explicit radius must
    // override the increment even when it is not an allowed multiple.
    assert.equal(await run("document.activeElement.matches('.engineering-radius-prompt input')"), true);
    for (const key of '317') await input.key(key, {text:key});
    assert.equal(await run("document.querySelector('.engineering-radius-prompt input').value"), '317');
    await input.move(await at(365, 250)); await input.click(await at(365, 250)); await input.key('Enter');
    const manual = await run(`radiusFixture.extensions.engineeringGuides.road.filter(g=>g.type==='arc').map(g=>g.radius)`);
    assert.ok(manual.some(r => Math.abs(r - 317) < 1e-7), JSON.stringify(manual));
    await click('#engineeringCancel');
    await run(`(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');
      const{buildAlignment,sampleAlignment}=await import('./src/editor/geometry/alignment/alignment.js');
      const p=createProject();p.extent={width:1800,height:1200};p.extensions.display.snap=false;
      const a=buildAlignment({x:200,y:300},0,[{k:0,length:300},{k:1/317,length:220},{k:0,length:250}],{curvatureRate:1/36000,minimumRadius:200,minimumTangent:20});
      addFeature(p,'rail',sampleAlignment(a,.08),{id:'radius-rail'});window.radiusFixture=p;await __ofmpLoadProjectForTest(p);})()`);
    await input.click(await at(350, 300));
    assert.ok(await run(`__ofmpSelectionSummary().selected.includes('radius-rail')`));
    await input.key('h'); await until("!!document.querySelector('#smoothRealRailway')");
    if (!await run("document.querySelector('#smoothRealRailway').checked")) await click('#smoothRealRailway');
    await until("!!document.getElementById('railwayRadiusStep')");
    await type('#railwayRadius', '200'); await type('#railwayRadiusStep', '10');
    await until("!document.querySelector('#smoothDialogApply').disabled");
    for (const language of ['zh-CN', 'en']) {
      await run(`import('./src/editor/ui/i18n.js').then(m=>m.setLocale('${language}'))`);
      win.setSize(1050, 950); await wait(200);
      const result = await layout('.railway-editor'); if (language === 'en') assert.equal(result.chinese, false);
      await shot('railway-' + language);
    }
    await click('#smoothDialogApply'); await wait(250);
    const geometry = await run(`radiusFixture.features.find(f=>f.id==='radius-rail').extensions`);
    await fs.writeFile(path.join(output, 'applied-geometry.json'), JSON.stringify(geometry, null, 2));
    const alignment = geometry.railwayAlignment;
    assert.ok(alignment?.pieces?.length, Object.keys(geometry).join(','));
    const fitted = alignment.pieces.filter(p=>p.type==='arc').map(p=>1/Math.abs(p.k0));
    assert.ok(fitted.length); fitted.forEach(r=>assert.ok(Math.abs(r/10-Math.round(r/10))<1e-8));
    await shot('railway-applied');
    console.log(JSON.stringify({ automatic, manual, fitted, output })); clearTimeout(timeout); app.exit(0);
  } catch (error) {
    console.error(error); await shot('failure').catch(()=>{}); clearTimeout(timeout); app.exit(1);
  }
}));
require(path.join(appRoot, 'electron/main.cjs'));
