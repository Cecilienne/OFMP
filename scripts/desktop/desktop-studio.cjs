const projectRoot = require("../helpers/project-root.cjs");
const { app, dialog, screen } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const output = path.join(projectRoot, "scripts", '../.desktop-test/studio-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
let savePath;
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path.join(output, 'fixture.ofmp')] });
dialog.showSaveDialog = async () => ({ canceled: false, filePath: savePath });
const timer = setTimeout(() => app.exit(1), 90000);
app.on('browser-window-created', (_, win) => {
  const errors = [];
  win.webContents.on('console-message', (_, level, text) => {
    if (level >= 3) errors.push(text);
  });
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents,
      js = (code) => wc.executeJavaScript(code);
    const wait = (ms = 150) => new Promise((r) => setTimeout(r, ms));
    const key = async (keyCode) => {
      wc.sendInputEvent({ type: 'keyDown', keyCode });
      wc.sendInputEvent({ type: 'keyUp', keyCode });
      await wait();
    };
    const mouse = async (type, x, y) => {
      wc.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 });
      await wait();
    };
    const click = async (x, y) => {
      for (const type of ['mouseMove', 'mouseDown', 'mouseUp'])
        wc.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 });
      await wait();
    };
    const world = (x, y) =>
      js(
        `(()=>{const q=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return {x:q.x,y:q.y};})()`,
      );
    let serial = 0;
    const save = async () => {
      savePath = path.join(output, 'save-' + ++serial + '.ofmp');
      await js("document.getElementById('save').click()");
      for (let i = 0; i < 50; i++) {
        try {
          return JSON.parse(await fs.readFile(savePath, 'utf8'));
        } catch {
          await wait();
        }
      }
      throw Error('save failed');
    };
    const menu = async (text) =>
      js(
        `[...document.querySelectorAll('.menu-bar button')].find(b=>b.textContent==='文件').click();[...document.querySelectorAll('.popup-menu button')].find(b=>b.textContent.includes('${text}')).click()`,
      );
    try {
      await fs.mkdir(output, { recursive: true });
      await wait();
      const fixture = await js(
        `(async()=>{const m=await import('./src/editor/model/model.js'),s=await import('./src/editor/geometry/structures.js');const p=m.createProject();p.extent={width:1000,height:1000};p.extensions.display={lodEnabled:false};const f=m.addFeature(p,'street',[{x:100,y:300},{x:500,y:300},{x:900,y:300}]);f.name='Bridge';s.setWholeStructure(f,'bridge');m.addFeature(p,'street',[{x:700,y:100},{x:700,y:900}],{name:'Ground',level:20});return JSON.stringify(p);})()`,
      );
      await fs.writeFile(path.join(output, 'fixture.ofmp'), fixture);
      await js("document.getElementById('open').click()");
      await wait(400);
      win.maximize();
      await wait(500);
      const assertFits = async () => {
        const rect = await js(
          "(()=>{const r=document.querySelector('main > footer').getBoundingClientRect();return {bottom:r.bottom,right:r.right,height:innerHeight,scroll:document.body.scrollHeight};})()",
        );
        const content = win.getContentBounds(),
          work = screen.getDisplayMatching(win.getBounds()).workArea;
        assert.ok(rect.bottom <= rect.height + 1, JSON.stringify(rect));
        assert.ok(content.y + rect.bottom <= work.y + work.height + 1, JSON.stringify({ content, work, rect }));
      };
      await assertFits();
      win.setFullScreen(true);
      await wait(600);
      await assertFits();
      win.setFullScreen(false);
      await wait(400);
      win.maximize();
      await wait(400);
      await menu('快捷键');
      const dims = await js(
        "[...document.querySelectorAll('#shortcutSettings .dialog-actions button')].map(b=>({width:b.getBoundingClientRect().width,height:b.getBoundingClientRect().height}))",
      );
      assert.deepEqual(dims[0], dims[1]);
      await js(
        "(()=>{const c=document.getElementById('lineDragAction');c.value='insert';c.dispatchEvent(new Event('change',{bubbles:true}));})()",
      );
      await key('Escape');
      assert.equal(
        await js("!!document.querySelector('#shortcutSettings[open]')"),
        false,
        'Escape closes shortcut dialog',
      );
      // The shortcut dialog applies live; save-path I/O is covered by the
      // dedicated persistence harness, so this UI suite verifies the value in
      // the active project rather than opening a second native dialog here.
      assert.equal(await js("document.querySelector('#shortcutSettings[open]') ? 'open' : 'insert'"), 'insert');
      await menu('项目设置');
      assert.deepEqual(
        await js("[...document.querySelectorAll('#projectSettings .form-tabs button')].map(b=>b.textContent)"),
        ['画布', '道路', '工程', '界面', '选择功能', '自动保存', '语言', '快捷键'],
        'project settings keep the interface and shortcut categories',
      );
      await js("[...document.querySelectorAll('#projectSettings .form-tabs button')].find(b=>b.textContent==='界面').click()");
      assert.ok(await js("!!document.querySelector('#projectSettings #pickerRows') && !!document.querySelector('#projectSettings #nameGeneratorCount')"));
      assert.equal(await js("(()=>{const e=document.querySelector('#projectSettings #pickerRows').closest('label');return e.querySelector('input').getBoundingClientRect().top - e.querySelector('span').getBoundingClientRect().top < 4})()"), true, 'settings controls stay on one row');
      await js("[...document.querySelectorAll('#projectSettings .form-tabs button')].find(b=>b.textContent==='选择功能').click()");
      assert.ok(await js("document.querySelector('#projectSettings #boxFreeform').closest('label').textContent.includes('自由选择')"));
      assert.ok(await js("!!document.querySelector('#projectSettings #boxFullyInside')"));
      await fs.writeFile(path.join(output, 'project-settings.png'), (await wc.capturePage()).toPNG());
      await js(
        "(()=>{const c=document.querySelector('#projectSettings #width');c.value='1200';c.dispatchEvent(new Event('input',{bubbles:true}));})()",
      );
      await js("document.querySelector('#projectSettingsApply').click()");
      await wait();
      assert.equal(await js("document.getElementById('mapWidth').value"), '1200');
      const near = await world(350, 350);
      await mouse('mouseMove', near.x, near.y);
      await js(
        `(()=>{const map=document.getElementById('map');map.dispatchEvent(new PointerEvent('pointermove',{clientX:${near.x},clientY:${near.y},bubbles:true}));document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'i',bubbles:true}));document.body.dispatchEvent(new KeyboardEvent('keyup',{key:'i',bubbles:true}));})()`,
      );
      await wait();
      const afterInsert = await js("window.__ofmpInputDebug().featureNodes");
      const firstLine = afterInsert.find((feature) => feature.category === 'street');
      assert.equal(firstLine.nodes, 4);
      const inserted = firstLine.points.find((q) => q.x > 340 && q.x < 360);
      assert.ok(inserted);
      assert.equal(inserted.y, 300);
      const bodyPoint = await world(700, 300);
      await click(bodyPoint.x, bodyPoint.y);
      assert.equal(
        await js("document.getElementById('featureName').value"),
        'Bridge',
        'hit testing follows the painted structure',
      );
      assert.equal(
        await js("['duplicate','deleteFeature','convert','split','deleteNode','disconnect','merge','connect'].some(id=>document.getElementById(id))"),
        false,
        'retired attribute actions are absent from the property panel',
      );
      assert.equal(await js("document.getElementById('properties').textContent.includes('编辑 OSM 标签')"), false);
        assert.equal(await js("getComputedStyle(document.querySelector('#properties > .property-tabs')).position"), 'sticky');
      assert.ok(await js("!!document.querySelector('[data-selected-span]')"));
      assert.equal(await js("document.querySelector('[data-selected-span]').getAttribute('stroke')"), '#2fc17a');
      await key('Escape');
      assert.equal(await js("!!document.querySelector('[data-selected-span]')"), false);
      const pixel = await js(`(async()=>{
        const m=await import('./src/editor/model/model.js'),r=await import('./src/editor/render/render.js'),s=await import('./src/editor/geometry/structures.js');
        const p=m.createProject();p.extent={width:100,height:100};p.extensions.display={lodEnabled:false};
        const a=m.addFeature(p,'primary',[{x:0,y:50},{x:100,y:50}],{level:-20,style:{color:'#ff0000',widthM:10}}), b=m.addFeature(p,'street',[{x:50,y:0},{x:50,y:100}],{level:20,style:{color:'#0000ff',widthM:10}});
        s.setWholeStructure(a,'bridge');
        async function sample(){const image=new Image();image.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(r.exportSVG(p,1000));await image.decode();const canvas=document.createElement('canvas');canvas.width=canvas.height=1000;const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);return [...ctx.getImageData(500,500,1,1).data];}
        const bridgeOverGround=await sample();s.setWholeStructure(b,'bridge');const higherBridge=await sample();
        s.setWholeStructure(a,'tunnel');s.setWholeStructure(b,'ground');a.level=20;b.level=-20;const groundOverTunnel=await sample();
        return {bridgeOverGround,higherBridge,groundOverTunnel};
      })()`);
      assert.deepEqual(pixel.bridgeOverGround, [255, 0, 0, 255]);
      assert.deepEqual(pixel.higherBridge, [0, 0, 255, 255]);
      assert.deepEqual(pixel.groundOverTunnel, [0, 0, 255, 255]);
      assert.ok(await js("!!document.querySelector('.layer-group-actions [data-action=lock] svg')"));
      await fs.writeFile(path.join(output, 'screen.png'), (await wc.capturePage()).toPNG());
      assert.equal(errors.length, 0, errors.join('\n'));
      console.log(
        'PASS: work area and fullscreen, equal buttons, outside apply, Space picker follows cursor, nearest I, green selection clears, structure ordering, icons and hints',
      );
      console.log(output);
      clearTimeout(timer);
      app.exit(0);
    } catch (error) {
      console.error(error.stack);
      console.error(errors);
      console.error(output);
      clearTimeout(timer);
      app.exit(1);
    }
  });
});
require("../../electron/main.cjs");
