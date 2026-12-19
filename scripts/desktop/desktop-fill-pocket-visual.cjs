const { app } = require('electron'),
  fs = require('node:fs/promises'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const root = require('../helpers/project-root.cjs'),
  { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const output = path.join(root, '.desktop-test', 'fill-pocket-visual-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timer = setTimeout(() => app.exit(2), 600000);
app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents,
      input = await createNativeInput(wc),
      run = (s) => wc.executeJavaScript(s),
      wait = (ms) => new Promise((r) => setTimeout(r, ms)),
      results = [];
    wc.on('console-message', (e) => {
      if (e.level === 'error' || e.level >= 3) console.error('Renderer', e.message);
    });
    const at = (x, y) =>
      run(
        `(()=>{const p=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:p.x,y:p.y}})()`,
      );
    async function click(selector) {
      const q = await run(
        `(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Missing '+${JSON.stringify(selector)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
      );
      await input.click(q);
      await wait(100);
    }
    async function until(s) {
      for (let i = 0; i < 600; i++) {
        if (await run(s)) return;
        await wait(100);
      }
      throw Error('Timeout ' + s + ' ' + (await run('document.querySelector("[data-fill-status]")?.textContent')));
    }
    async function choose(id, text) {
      await click('#layerSearch');
      await input.keyDown('Control');
      await input.key('a');
      await input.keyUp('Control');
      await wc.debugger.sendCommand('Input.insertText', { text });
      await wait(100);
      await click('[data-category="' + id + '"] .layer-name');
    }
    async function shot(name, selector = '.inspector') {
      const r = await run(
        `(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:Math.ceil(r.x),y:Math.ceil(r.y),width:Math.floor(r.width),height:Math.floor(r.height)}})()`,
      );
      await fs.writeFile(path.join(output, name + '.png'), (await wc.capturePage(r)).toPNG());
    }
    async function check(name, fn) {
      console.log('START', name);
      try {
        await fn();
        results.push({ name, pass: true });
      } catch (error) {
        results.push({ name, pass: false, error: error.stack });
        await shot('failed-' + results.length).catch(() => {});
      }
      console.log(JSON.stringify(results.at(-1)));
      await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2));
    }
    try {
      await fs.mkdir(output, { recursive: true });
      win.setSize(1600, 1050);
      wc.focus();
      wc.setBackgroundThrottling(false);
      await until('typeof window.__ofmpLoadProjectForTest==="function"');
      const outline = [
        [248, 130],
        [267, 133],
        [278, 143],
        [284, 157],
        [264, 240],
        [265, 253],
        [278, 266],
        [281, 281],
        [278, 296],
        [267, 306],
        [257, 319],
        [228, 383],
        [223, 390],
        [226, 399],
        [292, 435],
        [298, 452],
        [292, 467],
        [138, 603],
        [123, 607],
        [111, 603],
        [101, 588],
        [111, 538],
        [162, 367],
        [198, 252],
        [234, 143],
      ];
      async function traced(mode) {
        await run(
          `(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:600,height:650};p.extensions.display.lodEnabled=false;p.extensions.smartFill={land:{seed:'image-pocket'},building:{seed:'image-pocket'}};const shell=addFeature(p,${JSON.stringify(mode === 'land' ? 'commercial' : 'building')},[{x:0,y:0},{x:600,y:0},{x:600,y:650},{x:0,y:650}],{id:'surrounding'});shell.holes=[${JSON.stringify(outline)}.map(([x,y])=>{const id=crypto.randomUUID();p.nodes[id]={x,y};return id;})];await window.__ofmpLoadProjectForTest(p)})()`,
        );
        await wait(300);
        await choose(mode === 'land' ? 'residential' : 'building', mode === 'land' ? '住宅用地' : '建筑');
        await input.key('y');
        const p = await at(190, 480);
        await input.drag(p, { x: p.x, y: p.y - 100 }, { button: 'middle', steps: 8 });
        await input.move(await at(190, 480));
        await until('!!document.querySelector("[data-fill-preview=' + mode + ']")');
      }
      async function pocketShot(name) {
        const a = await at(85, 110),
          b = await at(315, 625);
        await fs.writeFile(
          path.join(output, name + '.png'),
          (
            await wc.capturePage({
              x: Math.round(a.x),
              y: Math.round(a.y),
              width: Math.round(b.x - a.x),
              height: Math.round(b.y - a.y),
            })
          ).toPNG(),
        );
      }
      const ring = () =>
        run(
          '(()=>{const e=document.querySelector("[data-fill-preview]");const b=e.getBBox();return{x:b.x,y:b.y,width:b.width,height:b.height,d:e.getAttribute("d")}})()',
        );
      for (const mode of ['land', 'building'])
        await check('image outline: ' + mode + ' selects only the lower triangle and commits that target', async () => {
          await traced(mode);
          const target = await ring();
          assert.ok(target.y > 300, 'preview includes the distant upper arm');
          assert.ok(target.y + target.height > 550);
          await pocketShot(mode + '-lower-triangle');
          await shot(mode + '-tabs');
          const before = await run('window.__ofmpInputDebug().featureCount');
          await input.click(await at(190, 480));
          await until('window.__ofmpInputDebug().featureCount>' + before);
          await pocketShot(mode + '-committed');
          if (mode === 'building') {
            await input.move(await at(270, 460));
            await until('!!document.querySelector("[data-fill-preview=building]")');
            const remaining = await ring();
            assert.ok(remaining.y > 330, 'remaining pocket includes upper arm');
            assert.ok(
              remaining.width * remaining.height < target.width * target.height * 0.6,
              'remaining pocket reverted to the whole target',
            );
            await pocketShot('building-leftover-pocket');
            const first = await run('window.__ofmpInputDebug().featureCount');
            await input.click(await at(270, 460));
            await until('window.__ofmpInputDebug().featureCount>' + first);
            await pocketShot('building-leftover-filled');
          }
        });
    } catch (error) {
      results.push({ name: 'harness', pass: false, error: error.stack });
    }
    console.log(
      JSON.stringify({
        output,
        passed: results.filter((r) => r.pass).length,
        failed: results.filter((r) => !r.pass).length,
      }),
    );
    clearTimeout(timer);
    app.exit(results.every((r) => r.pass) ? 0 : 1);
  }),
);
require('../../electron/main.cjs');
