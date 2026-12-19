const projectRoot = require("../helpers/project-root.cjs");
const { app, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const output = path.join(projectRoot, "scripts", '../.desktop-test/selection-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path.join(output, 'fixture.ofmp')] });
let savePath;
dialog.showSaveDialog = async () => ({ canceled: false, filePath: savePath });
const timer = setTimeout(() => {
  console.error('Timed out');
  app.exit(1);
}, 90000);
app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    win.hide();
    win.webContents.setBackgroundThrottling(false);
    const wc = win.webContents,
      js = (code) => wc.executeJavaScript(code),
      wait = () => new Promise((r) => setTimeout(r, 100));
    let n = 0;
    const save = async () => {
      savePath = path.join(output, 'saved-' + ++n + '.ofmp');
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
    const screen = async (x, y) =>
      js(
        `(()=>{const q=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return {x:Math.round(q.x),y:Math.round(q.y)};})()`,
      );
    const event = async (type, q, modifiers = []) => {
      wc.sendInputEvent({ type, ...q, button: 'left', clickCount: 1, modifiers });
      await wait();
    };
    const click = async (x, y, modifiers = []) => {
      const q = await screen(x, y);
      await event('mouseMove', q);
      await event('mouseDown', q, modifiers);
      await event('mouseUp', q, modifiers);
    };
    const drag = async (a, b, modifiers = []) => {
      const start = await screen(...a),
        end = await screen(...b);
      await event('mouseMove', start);
      await event('mouseDown', start, modifiers);
      await event('mouseMove', end, modifiers);
      await event('mouseUp', end, modifiers);
    };
    try {
      await fs.mkdir(output, { recursive: true });
      const fixture = await js(
        `(async()=>{const m=await import('./src/editor/model/model.js');const p=m.createProject();p.extent={width:1000,height:1000};p.extensions.display={lodEnabled:false};m.addFeature(p,'street',[{x:100,y:200},{x:400,y:200},{x:700,y:200}],{name:'A'});m.addFeature(p,'street',[{x:100,y:400},{x:400,y:400},{x:700,y:400}],{name:'B'});m.addFeature(p,'tree',[{x:850,y:850}]);return JSON.stringify(p);})()`,
      );
      await fs.writeFile(path.join(output, 'fixture.ofmp'), fixture);
      await js("document.getElementById('open').click()");
      await wait();
      await wait();
      await js("document.getElementById('snap').checked=false");
      await click(250, 200);
      await click(250, 400, ['control']);
      await click(850, 850, ['control']);
      assert.equal(await js("document.getElementById('selectionBadge').textContent"), '3 个对象');
      await drag([60, 150], [140, 450]);
      assert.equal(await js("document.getElementById('selectionBadge').textContent"), '2 个节点');
      await drag([100, 200], [150, 250], ['control']);
      let p = await save();
      const a = p.features.find((f) => f.name === 'A'),
        b = p.features.find((f) => f.name === 'B');
      assert.ok(Math.abs(p.nodes[a.nodes[0]].x - 150) < 3);
      assert.ok(Math.abs(p.nodes[b.nodes[0]].x - 150) < 3);
      assert.deepEqual(p.nodes[a.nodes[1]], { x: 400, y: 200 });
      assert.deepEqual(p.nodes[b.nodes[1]], { x: 400, y: 400 });
      await click(900, 100, ['control']);
      assert.equal(await js("document.getElementById('selectionBadge').textContent"), '2 个节点');
      await click(900, 100);
      assert.equal(await js("document.getElementById('selectionBadge').textContent"), '3 个对象');
      await click(900, 100);
      assert.equal(await js("document.getElementById('selectionBadge').textContent"), '未选择');
      const colors = await js(`(async()=>{
      const m=await import('./src/editor/model/model.js'),g=await import('./src/editor/geometry/geometry.js'),r=await import('./src/editor/render/render.js'),s=await import('./src/editor/geometry/structures.js');
      const p=m.createProject();p.extent={width:100,height:100};p.extensions.display={lodEnabled:false};
      const a=m.addFeature(p,'primary',[{x:0,y:50},{x:100,y:50}],{level:-5,style:{color:'#ff0000',widthM:10}}),b=m.addFeature(p,'street',[{x:50,y:0},{x:50,y:100}],{level:5,style:{color:'#0000ff',widthM:10}});
      s.setWholeStructure(a,'bridge');s.setWholeStructure(b,'bridge');
      async function pixel(){const im=new Image();im.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(r.exportSVG(p,1000));await im.decode();const c=document.createElement('canvas');c.width=c.height=1000;const ctx=c.getContext('2d');ctx.drawImage(im,0,0);return [...ctx.getImageData(500,500,1,1).data];}
      a.level=10;const first=await pixel();
      a.level=-10;const second=await pixel();
      a.category='rail'; a.style.widthPx=10; s.setWholeStructure(a,'tunnel');s.setWholeStructure(b,'tunnel');
      a.level=10;const railAbove=await pixel();
      a.level=-10;const railBelow=await pixel();
      return {first,second,railAbove,railBelow};
    })()`);
      assert.deepEqual(colors.first, [255, 0, 0, 255]);
      assert.deepEqual(colors.second, [0, 0, 255, 255]);
      assert.deepEqual(colors.railAbove, [255, 0, 0, 255]);
      assert.deepEqual(colors.railBelow, [128, 128, 255, 255]);
      console.log(
        'PASS: mixed object node box selection, multi-object node drag, strong selection, bridge and tunnel layer order',
      );
      clearTimeout(timer);
      app.exit(0);
    } catch (e) {
      console.error(e.stack);
      await fs.writeFile(path.join(output, 'failure.png'), (await wc.capturePage()).toPNG());
      console.log(output);
      console.log(
        await js(
          "({view:document.getElementById('map').getAttribute('viewBox'),rect:document.getElementById('map').getBoundingClientRect().toJSON()})",
        ),
      );
      clearTimeout(timer);
      app.exit(1);
    }
  }),
);
require("../../electron/main.cjs");
