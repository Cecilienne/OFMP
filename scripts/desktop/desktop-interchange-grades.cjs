const { app } = require('electron');
const path = require('node:path'),
  assert = require('node:assert/strict'),
  fs = require('node:fs/promises');
const root = require('../helpers/project-root.cjs');
const { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const output = path.join(root, '.desktop-test', 'interchange-grades');
app.setPath('userData', path.join(output, 'profile'));
setTimeout(() => app.exit(2), 60000);
app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents;
    if (!wc.getURL().endsWith('/index.html')) return;
    const run = (code) => wc.executeJavaScript(code);
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const input = await createNativeInput(wc);
    const shot = async (name) => {
      await wait(150);
      await fs.writeFile(path.join(output, name + '.png'), (await wc.capturePage()).toPNG());
    };
    const click = async (selector) => {
      await run(`document.querySelector('${selector}').scrollIntoView({block:'nearest'})`);
      await wait(120);
      await input.click(
        await run(
          `(()=>{const r=document.querySelector('${selector}').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
        ),
      );
      await wait(150);
    };
    const state = () => run('__ofmpInputDebug()');
    try {
      win.setSize(1420, 940);
      win.setIgnoreMouseEvents(true);
      wc.setBackgroundThrottling(false);
      wc.focus();
      await fs.mkdir(output, { recursive: true });
      while (!(await run("typeof __ofmpLoadProjectForTest==='function'"))) await wait(60);
      await run(`(async()=>{
      const {createProject,addFeature}=await import('./src/editor/model/model.js');
      const p=window.testInterchange=createProject();p.extent={width:1000,height:800};
      const line=(cat,...points)=>addFeature(p,cat,points.map(([x,y])=>({x,y})),{extensions:{}});
      line('primary_link',[100,520],[900,280]);
      for(const x of [100,375,485,600,900]) line('primary',[x,80],[x,720]);
      await __ofmpLoadProjectForTest(p);
    })()`);
      await wait(300);
      const at = (x, y) =>
        run(
          `(()=>{const a=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:a.x,y:a.y}})()`,
        );
      await input.click(await at(210, 487));
      await wait(150);
      assert.equal((await state()).selected.length, 1);
      await input.key('e');
      await wait(200);
      assert.equal((await state()).selected.length, 1);
      await click('#engineeringGradePreset');
      await input.key('ArrowDown');
      await input.key('Enter');
      await wait(150);
      assert.deepEqual(
        await run('[engineeringMaxSlope.valueAsNumber,engineeringClearance.valueAsNumber]'),
        [4, 5.5],
      );
      await click('#engineeringGrades');
      assert.equal((await state()).featureNodes[0].nodes, 4);
      assert.equal(await run('testInterchange.features[0].spans[0].kind'), 'bridge');
      await shot('assigned');
      const undo = async () => {
        await input.keyDown('Control');
        await input.key('z');
        await input.keyUp('Control');
        await wait(500);
      };
      await undo();
      assert.equal((await state()).featureNodes[0].nodes, 2);
      await input.keyDown('Control');
      await input.keyDown('Shift');
      await input.key('z');
      await input.keyUp('Shift');
      await input.keyUp('Control');
      await wait(500);
      assert.equal((await state()).featureNodes[0].nodes, 4);
      await undo();
      if (!(await state()).selected.length) await input.click(await at(210, 487));
      await wait(140);
      await input.key('/', { code: 'Slash', keyCode: 191 });
      await wait(250);
      assert.equal((await state()).featureNodes[0].nodes, 4);
      await run("import('./src/editor/ui/i18n.js').then(m=>m.setLocale('en'))");
      await click('#engineeringCancel');
      await input.key('e');
      await wait(300);
      await shot('english');
      const rect = await run(
        `(()=>{const e=document.querySelector('.engineering-editor');const r=e.getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height)}})()`,
      );
      await fs.writeFile(path.join(output, 'panel.png'), (await wc.capturePage(rect)).toPNG());
      assert.deepEqual(
        await run('[engineeringMaxSlope.valueAsNumber,engineeringClearance.valueAsNumber]'),
        [4, 5.5],
      );
      assert.equal(await run('engineeringGrades.scrollWidth <= engineeringGrades.clientWidth'), true);
      assert.equal(
        await run("document.querySelector('#engineeringGrades').innerText"),
        'Assign structures and levels',
      );
      await click('#engineeringCancel');
      await undo();
      assert.equal((await state()).featureNodes[0].nodes, 2);
      if (!(await state()).selected.length) await input.click(await at(210, 487));
      await input.key('/', { code: 'Slash', keyCode: 191 });
      await wait(250);
      assert.equal((await state()).featureNodes[0].nodes, 4);
      console.log('OK', output);
      app.exit(0);
    } catch (error) {
      console.error(error);
      console.log(await state());
      await shot('failure');
      app.exit(1);
    }
  }),
);
require(path.join(root, 'electron/main.cjs'));
