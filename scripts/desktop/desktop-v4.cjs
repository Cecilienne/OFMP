const projectRoot = require("../helpers/project-root.cjs");
// Native Chromium pointer events, isolated profile, and actual desktop IPC writes.
const { app, dialog } = require('electron');
const fs = require('node:fs/promises'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const output = path.join(projectRoot, ".desktop-test", 'v4-' + Date.now());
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
    const click = async (x, y, count = 1) => {
      const q = await screen(x, y);
      wc.sendInputEvent({ type: 'mouseMove', ...q });
      wc.sendInputEvent({ type: 'mouseDown', ...q, button: 'left', clickCount: count });
      wc.sendInputEvent({ type: 'mouseUp', ...q, button: 'left', clickCount: count });
      await settle();
    };
    const dbl = async (x, y) => {
      await click(x, y);
      await click(x, y, 2);
    };
    const drag = async (x, y, toX, toY, modifiers = []) => {
      const a = await screen(x, y),
        b = await screen(toX, toY);
      wc.sendInputEvent({ type: 'mouseMove', ...a, modifiers });
      wc.sendInputEvent({ type: 'mouseDown', ...a, button: 'left', clickCount: 1, modifiers });
      wc.sendInputEvent({ type: 'mouseMove', ...b, button: 'left', modifiers });
      wc.sendInputEvent({ type: 'mouseUp', ...b, button: 'left', clickCount: 1, modifiers });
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
      if (t === 'line') {
        wc.sendInputEvent({ type: 'keyDown', keyCode: 'Tab' });
        wc.sendInputEvent({ type: 'keyUp', keyCode: 'Tab' });
      } else await evaluate(`document.querySelector('[data-tool=${t}]').click()`);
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
      await evaluate('window.confirm=()=>true;true;');
      await load(line);
      await select();
      let before = await save();
      await drag(500, 250, 500, 330, ['shift']);
      let p = await save();
      assert.equal(p.features[0].nodes.length, 3);
      let node = p.nodes[p.features[0].nodes[1]];
      assert.ok(Math.abs(node.x - 500) < 2 && Math.abs(node.y - 330) < 2);
      assert.notEqual(await evaluate("document.getElementById('map').dataset.tool"), 'line');
      record('segment-drag-inserts-and-moves-one-node');
      await button('undo');
      p = await save();
      assert.deepEqual(p.features, before.features);
      assert.deepEqual(p.nodes, before.nodes);
      record('insert-drag-is-one-undo');
      await select();
      await drag(100, 250, 130, 300);
      p = await save();
      assert.equal(p.features[0].nodes.length, 2);
      assert.ok(p.nodes[p.features[0].nodes[0]].y > 295);
      assert.notEqual(await evaluate("document.getElementById('map').dataset.tool"), 'line');
      record('endpoint-drag-does-not-continue');
      await click(900, 250);
      await settle(400);
      assert.notEqual(await evaluate("document.getElementById('map').dataset.tool"), 'line');
      await press('Tab');
      assert.equal(await evaluate("document.getElementById('map').dataset.tool"), 'line');
      await click(920, 400);
      await press('Enter');
      p = await save();
      assert.equal(p.features.length, 1);
      assert.equal(p.features[0].nodes.length, 3);
      record('endpoint-enter-continues-and-click-only-selects');
      await load(line);
      await select();
      await click(500, 250);
      await settle(400);
      p = await save();
      assert.equal(p.features[0].nodes.length, 2);
      record('selected-line-single-click-only-selects');
      await load(line);
      await select();
      await dbl(500, 250);
      await click(600, 400);
      await press('Enter');
      p = await save();
      assert.equal(p.features.length, 2);
      assert.equal(p.features[1].nodes.length, 2);
      assert.ok(Math.abs(p.nodes[p.features[1].nodes[0]].x - 500) < 2);
      record('double-click-line-starts-new-line');
      await load('');
      await tool('line');
      await click(100, 200);
      await click(300, 220);
      await press('z', ['control']);
      await click(500, 300);
      await press('Enter');
      p = await save();
      assert.equal(p.features.length, 1);
      assert.equal(p.features[0].nodes.length, 2);
      assert.ok(Math.abs(p.nodes[p.features[0].nodes[1]].x - 500) < 2);
      record('drawing-ctrl-z-removes-last-draft-node');
      await load(line);
      await select();
      await button('setBridge');
      await click(250, 250);
      await click(400, 250);
      await button('setTunnel');
      await click(600, 250);
      await click(800, 250);
      p = await save();
      assert.deepEqual(
        p.features[0].spans.map((s) => s.kind),
        ['bridge', 'tunnel'],
      );
      await evaluate("document.querySelector('[data-remove-span]').click()");
      p = await save();
      assert.deepEqual(
        p.features[0].spans.map((s) => s.kind),
        ['tunnel'],
      );
      record('bridge-tunnel-select-and-delete-individual-span');
      await load(line);
      await select();
      await button('sideRoad');
      await value('sideWidth', 8);
      await value('sideGap', -1);
      await button('sideRoadDialogApply');
      p = await save();
      assert.equal(p.features.length, 3);
      assert.deepEqual(
        p.features.slice(1).map((f) => f.properties.oneway),
        ['yes', '-1'],
      );
      assert.deepEqual(
        p.features.slice(1).map((f) => p.nodes[f.nodes[0]].y),
        [265, 235],
      );
      record('side-road-form-generates-offset-directions');
      await load("addFeature(p,'metro',[{x:100,y:250},{x:900,y:250}]);");
      await evaluate("document.querySelector('[data-category=metro_station]').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0}))");
      await dbl(300,450);
      p=await save();
      assert.equal(p.features.length,2);
      const station=p.features.find(f=>f.category==='metro_station');
      assert.ok(station);assert.equal(station.attachment,undefined);
      const stationBefore={...p.nodes[station.nodes[0]]};
      await select(650,250);await drag(900,250,900,350);
      p=await save();assert.deepEqual(p.nodes[p.features.find(f=>f.id===station.id).nodes[0]],stationBefore);
      record('station-is-an-independent-facility');
      await load(line + "addFeature(p,'river',[{x:100,y:400},{x:900,y:400}]);");
      await tool('box');
      await drag(400, 200, 600, 450);
      assert.equal(await evaluate("document.getElementById('selectionBadge').textContent"), '2 个对象');
      record('box-select-crossing-lines-across-layers');
      await load(line);
      await select();
      await value('featureName', '新道路名');
      await evaluate(
        "document.querySelector('[data-category=river]').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0}))",
      );
      p = await save();
      assert.equal(p.features[0].name, '新道路名');
      assert.equal(await evaluate("document.querySelector('.layer.current').dataset.category"), 'river');
      assert.equal(await evaluate("document.getElementById('selectionBadge').textContent"), '未选择');
      record('layer-switch-commits-property');
      await button('openProjectSettings');
      assert.equal(await evaluate("document.getElementById('autosaveMinutes').value"), '5');
      await value('autosaveMinutes', 2);
      await button('projectSettingsApply');
      p = await save();
      assert.equal(p.extensions.display.autosaveMinutes, 2);
      record('project-settings-autosave-interval');
      p.name = 'IPC 自动保存验证';
      const auto = await evaluate(`window.desktop.autosave(${JSON.stringify(JSON.stringify(p))})`);
      assert.equal(auto.savedToProject, true);
      assert.equal(JSON.parse(await fs.readFile(savePath, 'utf8')).name, p.name);
      record('desktop-autosave-writes-original-file');
      await load(line);
      await select();
      await evaluate(
        "document.getElementById('snap').checked=true;document.getElementById('snapSameLevel').checked=false",
      );
      await value('snapRoadEdge', 'edge');
      await tool('line');
      await click(300, 269);
      await click(700, 269);
      await press('Enter');
      p = await save();
      const edge = p.features.at(-1);
      assert.ok(Math.abs(p.nodes[edge.nodes[0]].y - 271) < 0.01);
      record('road-edge-snap');
      await load(line);
      await select();
      await button('openProjectSettings');
      await evaluate(
        "document.getElementById('clickInsertNode').checked=false;document.getElementById('doubleClickDraw').checked=false",
      );
      await button('projectSettingsApply');
      await select();
      await drag(500, 250, 500, 330);
      await dbl(500, 250);
      p = await save();
      assert.equal(p.features[0].nodes.length, 2);
      assert.equal(p.features.length, 1);
      record('disable-single-insertion-and-double-draw');
      await evaluate("document.querySelectorAll('.menu-bar button')[0].click()");
      await evaluate(
        "[...document.querySelectorAll('.popup-menu button')].find(b=>b.textContent.includes('载入示例地图')).click()",
      );
      await settle(400);
      await evaluate("document.querySelector('[data-tool=pan]').click()");
      await settle(400);
      await fs.writeFile(path.join(output, 'desktop.png'), (await wc.capturePage()).toPNG());
      assert.deepEqual(errors, []);
      await fs.writeFile(path.join(output, 'result.json'), JSON.stringify({ results, errors }, null, 2));
      console.log('DESKTOP_V4_PASS', JSON.stringify({ checks: results.length, output }));
      clearTimeout(timeout);
      app.exit(0);
    } catch (e) {
      await fs.writeFile(path.join(output, 'failure.png'), (await wc.capturePage()).toPNG());
      console.error(e, JSON.stringify({ results, errors, output }));
      clearTimeout(timeout);
      app.exit(1);
    }
  }),
);
require("../../electron/main.cjs");
