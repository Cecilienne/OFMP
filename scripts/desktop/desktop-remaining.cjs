const projectRoot = require("../helpers/project-root.cjs");
const { app, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const output = path.join(projectRoot, "scripts", '../.desktop-test/remaining-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
let saveCount = 0,
  savePath;
dialog.showSaveDialog = async () => ({ canceled: false, filePath: savePath });
const timer = setTimeout(() => {
  console.error('Timed out');
  app.exit(1);
}, 90000);
app.on('browser-window-created', (_, win) => {
  const errors = [];
  win.webContents.on('console-message', (_, level, message) => {
    if (level >= 3) errors.push(message);
  });
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents;
    const js = (code) => wc.executeJavaScript(code);
    const wait = () => new Promise((resolve) => setTimeout(resolve, 100));
    const key = async (keyCode, modifiers = []) => {
      wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
      wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
      await wait();
    };
    const mouse = async (type, q, modifiers = [], clickCount = 1) => {
      wc.sendInputEvent({ type, x: Math.round(q.x), y: Math.round(q.y), button: 'left', modifiers, clickCount });
      await wait();
    };
    const click = async (q, count = 1) => {
      await mouse('mouseDown', q, [], count);
      await mouse('mouseUp', q, [], count);
    };
    const drag = async (a, b, modifiers = []) => {
      await mouse('mouseMove', a);
      await mouse('mouseDown', a, modifiers);
      await mouse('mouseMove', b, modifiers);
      await mouse('mouseUp', b, modifiers);
    };
    const save = async () => {
      savePath = path.join(output, 'saved-' + ++saveCount + '.ofmp');
      await js("document.getElementById('save').click()");
      for (let i = 0; i < 60; i++) {
        try {
          return JSON.parse(await fs.readFile(savePath, 'utf8'));
        } catch {
          await wait();
        }
      }
      throw Error('Save failed');
    };
    try {
      await fs.mkdir(output, { recursive: true });
      await wait();
      assert.equal(await js("!!document.querySelector('.layer-style-button')"), true, 'app initialization');
      assert.equal(errors.length, 0, errors.join('\n'));
      await js(
        "window.confirm=()=>true;document.getElementById('new').click();document.getElementById('snap').checked=false;",
      );
      await wait();
      const rect = await js(
        "(()=>{const r=document.getElementById('map').getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height};})()",
      );
      const at = (x, y) => ({ x: rect.x + rect.w * x, y: rect.y + rect.h * y });
      await key('R');
      assert.ok(await js("!!document.querySelector('.layer-picker')"));
      await key('1');
      await key('2');
      assert.equal(await js("document.querySelector('.picker-row.current small').textContent"), '12');
      await key('Escape');
      await key('Space');
      await key('Enter');
      const a = at(0.2, 0.35),
        b = at(0.45, 0.35),
        c = at(0.7, 0.35);
      await click(a);
      await click(b);
      await click(c);
      await click(c, 2);
      let saved = await save();
      assert.equal(saved.features.length, 1, 'draw finishes');
      assert.equal(saved.features[0].nodes.length, 3);
      const before = saved.nodes[saved.features[0].nodes[0]];
      await drag(at(0.32, 0.35), at(0.32, 0.45));
      saved = await save();
      assert.equal(saved.features[0].nodes.length, 3, 'plain drag does not insert');
      assert.ok(saved.nodes[saved.features[0].nodes[0]].y > before.y, 'plain drag moves object');
      await drag(at(0.32, 0.45), at(0.32, 0.55), ['shift']);
      saved = await save();
      assert.equal(saved.features[0].nodes.length, 4, 'modifier drag inserts');
      const viewBefore = await js("document.getElementById('map').getAttribute('viewBox')");
      await js(
        "[...document.querySelectorAll('.menu-bar button')].find(b=>b.textContent==='文件').click();[...document.querySelectorAll('.popup-menu button')].find(b=>b.textContent.includes('快捷键')).click()",
      );
      assert.ok(await js("!!document.getElementById('shortcutSettings')"));
      await js(
        "(()=>{const c=document.getElementById('lineDragAction');c.value='insert';c.dispatchEvent(new Event('change',{bubbles:true}));})()",
      );
      assert.equal(
        await js("document.getElementById('objectDragModifier').closest('label').querySelector('span').textContent"),
        '移动对象修饰键',
      );
      await js("document.querySelector('#shortcutSettings .cancel-settings').click()");
      assert.equal(await js("document.getElementById('map').getAttribute('viewBox')"), viewBefore);
      await key('B');
      await key('B');
      saved = await save();
      assert.equal(saved.features[0].structure, 'bridge');
      assert.equal(saved.features[0].spans.length, 1);
      await key('X');
      await js(
        "[...document.querySelectorAll('.picker-row')].find(b=>b.querySelectorAll('span')[1].textContent==='自定义面').click()",
      );
      await wait();
      await key('O');
      await click(at(0.6, 0.6));
      await mouse('mouseMove', at(0.7, 0.6));
      assert.ok(await js("!!document.querySelector('[data-road-junction-preview=road-roundabout] path')"));
      await click(at(0.7, 0.6));
      saved = await save();
      assert.equal(saved.features.at(-1).category, 'custom_polygon');
      assert.ok(saved.features.at(-1).extensions.circle.radius > 0);
      await key('V');
      await key('R');
      await key('3');
      const previousIndex = Number(await js("document.querySelector('.picker-row.current small').textContent"));
      wc.sendInputEvent({
        type: 'mouseWheel',
        x: Math.round(at(0.3, 0.3).x),
        y: Math.round(at(0.3, 0.3).y),
        deltaY: -100,
        deltaX: 0,
      });
      await wait();
      assert.notEqual(
        Number(await js("document.querySelector('.picker-row.current small').textContent")),
        previousIndex,
        'wheel changes picker even over canvas',
      );
      await key('Escape');
      await js("document.getElementById('openProjectSettings').click()");
      assert.equal(await js("document.querySelector('#projectSettings #fitContent').tagName"), 'BUTTON');
      const widthBefore = saved.extent.width;
      await js(
        "(()=>{const c=document.querySelector('#projectSettings #width');c.value='15000';c.dispatchEvent(new Event('input',{bubbles:true}));})()",
      );
      await js("document.querySelector('#projectSettings .dialog-close').click()");
      saved = await save();
      assert.equal(saved.extent.width, widthBefore);
      await js(`(()=>{
        const canvas=document.createElement('canvas');canvas.width=canvas.height=2;const ctx=canvas.getContext('2d');ctx.fillStyle='#ff0000';ctx.fillRect(0,0,2,2);
        const svg='<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50"><image href="'+canvas.toDataURL()+'" x="0" y="0" width="20" height="20"/><path d="M0 30L100 30" stroke="black"/></svg>';
        const files=new DataTransfer();files.items.add(new File([svg],'embedded.svg',{type:'image/svg+xml'}));const input=document.getElementById('fileImport');input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}));
      })()`);
      for (let i = 0; i < 30 && !(await js("document.getElementById('importDialog').open")); i++) await wait();
      assert.ok(await js("document.getElementById('importDialog').open"));
      await js(
        "(()=>{const unit=document.getElementById('sourceUnit');unit.value='width';unit.dispatchEvent(new Event('change',{bubbles:true}));document.getElementById('importScale').value='500';document.getElementById('confirmImport').click();})()",
      );
      await wait();
      saved = await save();
      const imageRef = saved.references.find((r) => r.kind === 'image'),
        vectorRef = saved.references.find((r) => r.kind === 'vector');
      assert.ok(imageRef && vectorRef);
      assert.equal(imageRef.locked, true);
      assert.equal(imageRef.width, 500);
      assert.equal(imageRef.height, 250);
      assert.equal(vectorRef.svgMarkup.includes('<image'), false);
      assert.ok(saved.features.some((f) => f.extensions.svgSource));
      await fs.writeFile(path.join(output, 'screen.png'), (await wc.capturePage()).toPNG());
      assert.equal(errors.length, 0, errors.join('\n'));
      console.log('PASS: layer picker, digit input, draw, object drag, node insertion, settings cancel, whole bridge');
      console.log(output);
      clearTimeout(timer);
      app.exit(0);
    } catch (error) {
      console.error(error.stack);
      console.error(errors);
      clearTimeout(timer);
      app.exit(1);
    }
  });
});
require("../../electron/main.cjs");
