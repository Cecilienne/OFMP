const projectRoot = require("../helpers/project-root.cjs");
// Native Chromium pointer events, isolated profile, and actual desktop IPC writes.
const { app, dialog, clipboard } = require('electron');
let testClipboard = '';
clipboard.writeText = (text) => {
  testClipboard = text;
};
clipboard.readText = () => testClipboard;
const fs = require('node:fs/promises'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const output = path.join(projectRoot, ".desktop-test", 'editing-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
let savePath,
  saveIndex = 0;
dialog.showSaveDialog = async () => ({ canceled: false, filePath: savePath });
const timeout = setTimeout(() => {
  console.error('Desktop interaction timeout');
  app.exit(1);
}, 120000);
app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents,
      results = [],
      errors = [];
    wc.setBackgroundThrottling(false);
    wc.on('console-message', (_, level, message) => {
      if (level >= 3) errors.push(message);
    });
    const evaluate = (s) => wc.executeJavaScript(s),
      settle = (ms = 80) => new Promise((r) => setTimeout(r, ms));
    const screen = async (x, y) =>
      evaluate(
        `(()=>{const q=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return {x:Math.round(q.x),y:Math.round(q.y)};})()`,
      );
    const click = async (x, y, count = 1, modifiers = []) => {
      const q = await screen(x, y);
      wc.sendInputEvent({ type: 'mouseMove', ...q });
      wc.sendInputEvent({ type: 'mouseDown', ...q, button: 'left', clickCount: count, modifiers });
      wc.sendInputEvent({ type: 'mouseUp', ...q, button: 'left', clickCount: count, modifiers });
      await settle();
    };
    const dbl = async (x, y) => {
      await click(x, y);
      await click(x, y, 2);
    };
    const drag = async (x, y, toX, toY) => {
      const a = await screen(x, y),
        b = await screen(toX, toY);
      wc.sendInputEvent({ type: 'mouseMove', ...a });
      wc.sendInputEvent({ type: 'mouseDown', ...a, button: 'left', clickCount: 1 });
      wc.sendInputEvent({ type: 'mouseMove', ...b, button: 'left' });
      wc.sendInputEvent({ type: 'mouseUp', ...b, button: 'left', clickCount: 1 });
      await settle(400);
    };
    const press = async (key, modifiers = []) => {
      wc.sendInputEvent({ type: 'keyDown', keyCode: key, modifiers });
      wc.sendInputEvent({ type: 'keyUp', keyCode: key, modifiers });
      await settle();
    };
    const button = async (id) => {
      assert.ok(
        await evaluate(
          `(()=>{const b=document.getElementById(${JSON.stringify(id)});if(!b||b.disabled)return false;b.click();return true;})()`,
        ),
        'Unavailable button ' + id,
      );
      await settle();
    };
    const tool = async (t) => {
      await evaluate(`document.querySelector('[data-tool=${t}]').click()`);
      await settle();
    };
    const value = async (id, v) => {
      await evaluate(
        `(()=>{const e=document.getElementById(${JSON.stringify(id)});e.value=${JSON.stringify(String(v))};e.dispatchEvent(new Event('change',{bubbles:true}));})()`,
      );
      await settle();
    };
    const save = async () => {
      savePath = path.join(output, 'project-' + ++saveIndex + '.ofmp');
      await button('save');
      for (let i = 0; i < 100; i++) {
        try {
          return JSON.parse(await fs.readFile(savePath, 'utf8'));
        } catch {
          await settle(20);
        }
      }
      throw Error('Save timeout');
    };
    const load = async (code) => {
      await evaluate(
        `(async()=>{const {createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:1000,height:650};p.extensions.display={lodEnabled:false};${code};const transfer=new DataTransfer();transfer.items.add(new File([JSON.stringify(p)],'test.ofmp'));const input=document.getElementById('fileOpen');input.files=transfer.files;input.dispatchEvent(new Event('change'));})()`,
      );
      await settle(250);
      await evaluate("document.getElementById('snap').checked=false");
    };
    const line = "const f=addFeature(p,'primary',[{x:100,y:250},{x:900,y:250}],{style:{widthM:24},name:'中央大道'});";
    const select = async (x = 200, y = 250) => {
      await tool('select');
      await click(x, y);
      await settle(400);
    };
    const record = (name) => {
      results.push(name);
      console.log('PASS', name);
    };
    try {
      await fs.mkdir(output, { recursive: true });
      await evaluate(
        'window.confirm=()=>true;window.inputTrace=[];document.getElementById("map").addEventListener("pointerdown",e=>window.inputTrace.push({x:e.clientX,y:e.clientY,ctrl:e.ctrlKey,shift:e.shiftKey,selected:document.querySelectorAll("#overlay [data-node]").length}),true);true;',
      );
      const five =
        "const f=addFeature(p,'primary',[100,300,500,700,900].map(x=>({x,y:250})),{style:{widthM:24},name:'节点道路',properties:{oneway:'yes'}});";
      const choose = async (id) => {
        await evaluate(
          `document.querySelector('[data-category=${id}]').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0}))`,
        );
        await settle();
      };
      const picked = () =>
        evaluate(
          "[...document.querySelectorAll('#overlay circle[data-node]')].filter(n=>n.getAttribute('fill')==='#277d61').map(n=>n.dataset.node)",
        );
      await load(five);
      await select();
      await click(300, 250, 1, ['control']);
      await click(700, 250, 1, ['shift']);
      assert.equal((await picked()).length, 2);
      record('ctrl-shift-node-selection');
      await press('Delete');
      let p = await save();
      assert.deepEqual(
        p.features[0].nodes.map((id) => p.nodes[id].x),
        [100, 500, 900],
      );
      await button('undo');
      p = await save();
      assert.equal(p.features[0].nodes.length, 5);
      record('multi-node-delete-and-undo');
      await select();
      await drag(200, 200, 600, 300);
      assert.equal((await picked()).length, 2);
      record('box-select-partial-nodes');
      await press('c', ['control']);
      const at = await screen(400, 400);
      wc.sendInputEvent({ type: 'mouseMove', ...at });
      await settle();
      await press('v', ['control']);
      p = await save();
      assert.equal(p.features.length, 2);
      assert.equal(p.features[1].nodes.length, 2);
      assert.equal(p.features[1].category, 'primary');
      assert.equal(p.features[1].name, '节点道路');
      assert.equal(p.features[1].properties.oneway, 'yes');
      assert.equal(p.features[1].style.widthM, 24);
      record('copy-nodes-paste-retains-properties');
      await load(five);
      await select();
      await click(300, 250, 1, ['control']);
      await click(500, 250, 1, ['control']);
      await press('x', ['control']);
      p = await save();
      assert.equal(p.features[0].nodes.length, 3);
      await press('v', ['control']);
      p = await save();
      assert.equal(p.features.length, 2);
      assert.equal(p.features[1].nodes.length, 2);
      record('cut-nodes-and-paste');
      await load(five);
      await select();
      await click(300, 250, 1, ['control']);
      await click(500, 250, 1, ['control']);
      await drag(300, 250, 350, 300);
      p = await save();
      assert.ok(Math.abs(p.nodes[p.features[0].nodes[1]].x - 350) < 2);
      assert.ok(Math.abs(p.nodes[p.features[0].nodes[2]].x - 550) < 2);
      assert.equal(p.nodes[p.features[0].nodes[0]].x, 100);
      record('drag-selected-node-group');
      await load('');
      await tool('line');
      await click(100, 100);
      await press('z', ['control']);
      assert.equal(await evaluate("document.querySelector('[data-tool=select]').classList.contains('active')"), true);
      await tool('line');
      await press('Escape');
      assert.equal(await evaluate("document.querySelector('[data-tool=select]').classList.contains('active')"), true);
      record('undo-empty-and-escape-exit-drawing');
      await load('');
      await choose('water');
      await dbl(100, 100);
      await click(700, 100);
      await click(700, 500);
      await click(100, 500);
      await click(102, 102);
      p = await save();
      assert.equal(p.features.length, 1);
      assert.equal(p.features[0].geometry, 'polygon');
      assert.equal(p.features[0].category, 'water');
      assert.equal(p.features[0].nodes.length, 4);
      record('double-click-water-and-snap-close');
      await select(400, 300);
      await click(100, 300);
      await settle(400);
      p = await save();
      assert.equal(p.features[0].nodes.length, 4);
      await drag(100, 300, 80, 300);
      p = await save();
      assert.equal(p.features[0].nodes.length, 5);
      await drag(700, 300, 750, 300);
      p = await save();
      assert.equal(p.features[0].nodes.length, 6);
      record('polygon-closing-edge-click-and-drag-insertion');
      await click(100, 100);
      await settle(400);
      await evaluate(
        "[...document.querySelectorAll('.menu-bar button')].find(b=>b.textContent==='编辑').click();[...document.querySelectorAll('.popup-menu button')].find(b=>b.textContent==='继续绘制').click()",
      );
      assert.equal(await evaluate("document.querySelector('[data-tool=polygon]').classList.contains('active')"), true);
      await click(300, 550);
      await press('Enter');
      p = await save();
      assert.equal(p.features.length, 1);
      assert.equal(p.features[0].nodes.length, 7);
      record('polygon-endpoint-continue');
      await load(line);
      await choose('water');
      await dbl(400, 250);
      await click(600, 450);
      await click(200, 450);
      await press('Enter');
      p = await save();
      assert.equal(p.features.at(-1).category, 'water');
      assert.equal(p.features.at(-1).geometry, 'polygon');
      record('double-click-other-layer-retains-chosen-type');
      await load(line);
      await select();
      await button('setBridge');
      await click(250, 250);
      await click(600, 250);
      const q = await screen(400, 250);
      wc.sendInputEvent({ type: 'mouseDown', ...q, button: 'right', clickCount: 1 });
      wc.sendInputEvent({ type: 'mouseUp', ...q, button: 'right', clickCount: 1 });
      await settle();
      assert.equal(
        await evaluate(
          "[...document.querySelectorAll('.popup-menu button')].filter(b=>b.textContent.includes('删除桥梁/隧道')).length",
        ),
        1,
      );
      await evaluate(
        "[...document.querySelectorAll('.popup-menu button')].find(b=>b.textContent.includes('删除桥梁/隧道')).click()",
      );
      await click(400, 250);
      assert.equal(await evaluate("document.querySelectorAll('[data-selected-span]').length"), 1);
      await press('Delete');
      p = await save();
      assert.equal(p.features[0].spans.length, 0);
      record('pick-structure-span-and-delete');
      await load('');
      await choose('island');
      await dbl(100, 100);
      await click(700, 100);
      await click(500, 450);
      await click(101, 101);
      p = await save();
      assert.equal(p.features.length, 1);
      assert.equal(p.features[0].category, 'island');
      assert.equal(p.features[0].geometry, 'polygon');
      await value('featureName', '测试岛');
      p = await save();
      assert.equal(p.features[0].name, '测试岛');
      record('island-draw-close-and-name');
      await load(line + "const g=addFeature(p,'street',[{x:500,y:100},{x:500,y:500}]);f.level=g.level+1;");
      await select();
      const crossPoint = await screen(500, 250);
      wc.sendInputEvent({ type: 'mouseDown', ...crossPoint, button: 'right', clickCount: 1 });
      wc.sendInputEvent({ type: 'mouseUp', ...crossPoint, button: 'right', clickCount: 1 });
      await settle();
      await evaluate(
        "[...document.querySelectorAll('.popup-menu button')].find(b=>b.textContent.includes('交叉关系')).click()",
      );
      const menuText = await evaluate("document.querySelector('.popup-menu').textContent");
      assert.ok(menuText.includes('设为平面交叉') && menuText.includes('反转交叉关系'));
      assert.ok(!menuText.includes('此线在对方上方'));
      await evaluate(
        "[...document.querySelectorAll('.popup-menu button')].find(b=>b.textContent.includes('反转交叉关系')).click()",
      );
      p = await save();
      assert.equal(p.relations[0].mode, 'below');
      record('grade-separated-menu-flat-or-reverse');
      await press('F11');
      await settle(500);
      assert.equal(win.isFullScreen(), true);
      await press('F11');
      await settle(500);
      assert.equal(win.isFullScreen(), false);
      record('native-fullscreen-toggle');
      await fs.writeFile(path.join(output, 'desktop.png'), (await wc.capturePage()).toPNG());
      assert.deepEqual(errors, []);
      await fs.writeFile(path.join(output, 'result.json'), JSON.stringify({ results, errors }, null, 2));
      console.log('EDITING_PASS', JSON.stringify({ checks: results.length, output }));
      clearTimeout(timeout);
      app.exit(0);
    } catch (e) {
      await fs.writeFile(path.join(output, 'failure.png'), (await wc.capturePage()).toPNG());
      console.error(e, JSON.stringify({ results, errors, output, trace: await evaluate('window.inputTrace') }));
      clearTimeout(timeout);
      app.exit(1);
    }
  }),
);
require("../../electron/main.cjs");
