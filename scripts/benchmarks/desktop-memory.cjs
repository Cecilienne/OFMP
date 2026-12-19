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
const output = path.join(projectRoot, ".desktop-test", 'memory-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
let savePath,
  saveIndex = 0;
dialog.showSaveDialog = async () => ({ canceled: false, filePath: savePath });
const timeout = setTimeout(() => {
  console.error('Desktop interaction timeout');
  app.exit(1);
}, 240000);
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
    const drag = async (x, y, toX, toY, modifiers = []) => {
      const a = await screen(x, y),
        b = await screen(toX, toY);
      wc.sendInputEvent({ type: 'mouseMove', ...a });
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
      const choose = async (id) => {
        await evaluate(
          `document.querySelector('[data-category=${id}]').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0}))`,
        );
        await settle();
      };
      const before = app.getAppMetrics().map((m) => ({ type: m.type, ...m.memory }));
      await load(
        line +
          `const canvas=document.createElement('canvas');canvas.width=1600;canvas.height=1200;const ctx=canvas.getContext('2d'),pixels=ctx.createImageData(1600,1200);let seed=1234567;for(let i=0;i<pixels.data.length;i+=4){seed=(Math.imul(seed,1664525)+1013904223)|0;pixels.data[i]=seed&255;pixels.data[i+1]=(seed>>>8)&255;pixels.data[i+2]=(seed>>>16)&255;pixels.data[i+3]=255;}ctx.putImageData(pixels,0,0);p.references.push({id:'memory-ref',name:'测试底图',data:canvas.toDataURL(),width:1000,height:650,x:0,y:0,opacity:.6,visible:true,locked:true});canvas.width=canvas.height=1;`,
      );
      await select();
      for (let i = 0; i < 100; i++) await value('featureName', '编辑 ' + i);
      const p = await save(),
        assetLength = p.references[0].data.length;
      const history = await evaluate(
        `(async()=>{const s=await window.desktop.loadHistory(${JSON.stringify(p.id)});return {count:s.past.length,assetCount:Object.keys(s.assets).length,assetCharacters:Object.values(s.assets).reduce((n,s)=>n+s.length,0),stateCharacters:[s.current,...s.past,...s.future].reduce((n,s)=>n+s.length,0),domHref:document.querySelector('#scene image').getAttribute('href'),heap:performance.memory.usedJSHeapSize};})()`,
      );
      assert.equal(history.count, 100);
      assert.equal(history.assetCount, 1);
      assert.ok(history.domHref.startsWith('blob:'));
      assert.ok(history.stateCharacters < 2e6);
      record('actual-editor-100-edits-share-one-raster-and-small-history');
      const memory = app.getAppMetrics().map((m) => ({ type: m.type, ...m.memory }));
      assert.ok(memory.find((m) => m.type === 'Tab').privateBytes < 700 * 1024);
      console.log('EDITOR_MEMORY', JSON.stringify({ assetMB: assetLength / 1048576, history, before, after: memory }));
      await new Promise((resolve) => {
        wc.once('did-finish-load', resolve);
        wc.reload();
      });
      await settle(1200);
      const recovered = await save();
      assert.equal(recovered.id, p.id);
      assert.equal(recovered.features[0].name, '编辑 99');
      assert.equal(recovered.references[0].data.length, assetLength);
      await evaluate(
        "[...document.querySelectorAll('.menu-bar button')].find(b=>b.textContent==='工具').click();[...document.querySelectorAll('.popup-menu button')].find(b=>b.textContent==='历史记录').click()",
      );
      await settle();
      assert.ok(await evaluate("document.querySelectorAll('[data-history-index]').length>=101"));
      record('editor-restart-restores-geometry-assets-and-all-history');

      await fs.writeFile(path.join(output, 'desktop.png'), (await wc.capturePage()).toPNG());
      assert.deepEqual(errors, []);
      await fs.writeFile(path.join(output, 'result.json'), JSON.stringify({ results, errors }, null, 2));
      console.log('MEMORY_PASS', JSON.stringify({ checks: results.length, output }));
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
