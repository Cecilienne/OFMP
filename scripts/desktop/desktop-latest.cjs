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
const output = path.join(projectRoot, ".desktop-test", 'latest-' + Date.now());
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
      await load(line);
      await select();
      let original = await save();
      await drag(400, 250, 450, 300, ['shift']);
      let p = await save();
      assert.equal(p.features[0].nodes.length, 2);
      assert.ok(Math.abs(p.nodes[p.features[0].nodes[0]].x - 150) < 2);
      assert.ok(Math.abs(p.nodes[p.features[0].nodes[0]].y - 300) < 2);
      record('shift-drag-moves-entire-object-without-node-insertion');
      await press('z', ['control']);
      assert.equal(await evaluate("document.getElementById('selectionBadge').textContent"), '1 个对象');
      p = await save();
      assert.deepEqual(p.nodes, original.nodes);
      record('undo-preserves-object-selection');
      await press('c', ['control']);
      await choose('secondary');
      await press('v', ['control', 'alt']);
      p = await save();
      assert.equal(p.features.length, 2);
      assert.equal(p.features[1].category, 'secondary');
      assert.equal(p.features[1].name, '中央大道');
      assert.deepEqual(
        p.features[1].nodes.map((id) => p.nodes[id]),
        p.features[0].nodes.map((id) => p.nodes[id]),
      );
      assert.deepEqual(p.features[1].style, {});
      record('object-copy-to-layer-style-and-paste-in-place');
      await press('x', ['control']);
      p = await save();
      assert.equal(p.features.length, 1);
      await press('v', ['control', 'alt']);
      p = await save();
      assert.equal(p.features.length, 2);
      record('whole-object-cut-and-paste');
      await load(line);
      await tool('line');
      await evaluate("document.getElementById('snap').checked=true");
      await click(300, 253, 1, ['shift']);
      await click(700, 253, 1, ['shift']);
      await press('Enter');
      p = await save();
      assert.ok(Math.abs(p.nodes[p.features[1].nodes[0]].y - 253) < 1);
      assert.equal(p.features[0].nodes.length, 2);
      record('shift-drawing-disables-snap');
      await load(line + "addFeature(p,'rail',[{x:500,y:100},{x:500,y:500}]);");
      await select();
      await button('setBridge');
      await click(300, 250);
      await click(700, 250);
      p = await save();
      assert.equal(p.relations[0].mode, 'above');
      assert.equal(p.relations[0].source, 'structure');
      record('bridge-tool-automatically-grade-separates-crossing');
      const importFile = async (text, name, type) => {
        await evaluate(
          `(()=>{const dt=new DataTransfer();dt.items.add(new File([${JSON.stringify(text)}],${JSON.stringify(name)},{type:${JSON.stringify(type)}}));document.getElementById('fileImport').files=dt.files;document.getElementById('fileImport').dispatchEvent(new Event('change'));})()`,
        );
        await settle(250);
      };
      await load('');
      const png = await evaluate(
        "(()=>{const c=document.createElement('canvas');c.width=20;c.height=20;const ctx=c.getContext('2d');ctx.fillStyle='#ff0000';ctx.fillRect(0,0,20,20);return c.toDataURL();})()",
      );
      const svg =
        '<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="650" viewBox="0 0 1000 650"><image href="' +
        png +
        '" x="50" y="50" width="100" height="100"/><path d="M100 250L900 250" fill="none" stroke="#224466" stroke-width="3"/><path d="M100 400L400 400 M500 400L900 400" fill="none" stroke="#336699"/></svg>';
      await importFile(svg, 'source.svg', 'image/svg+xml');
      assert.equal(await evaluate("document.getElementById('svgOptions').hidden"), false);
      assert.equal(await evaluate("document.getElementById('importMode')===null"), true);
      await value('sourceUnit', 'mm');
      assert.ok(Math.abs(+(await evaluate("document.getElementById('importScale').value")) - 96 / 25.4) < 1e-9);
      await value('worldUnit', 'km');
      await value('sourceUnit', 'px');
      await value('worldUnit', 'm');
      assert.equal(await evaluate("document.getElementById('importScale').value"), '1');
      await button('confirmImport');
      p = await save();
      assert.equal(p.features.length, 3);
      assert.ok(p.references[0].svgMarkup.includes('<image'));
      record('svg-import-selectable-subpaths-embedded-image-and-unit-conversion');
      const pixel = await evaluate(
        `(async()=>{const p=${JSON.stringify(p)};const {exportSVG}=await import('./src/editor/render/render.js');const im=new Image();im.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(exportSVG(p,1000));await im.decode();const c=document.createElement('canvas');c.width=1000;c.height=650;const x=c.getContext('2d');x.drawImage(im,0,0);return [...x.getImageData(80,80,1,1).data];})()`,
      );
      assert.deepEqual(pixel, [255, 0, 0, 255]);
      record('embedded-svg-raster-renders-correctly');
      await select(400, 250);
      await press('x', ['control']);
      await choose('primary');
      await press('v', ['control', 'alt']);
      p = await save();
      assert.equal(p.features.at(-1).category, 'primary');
      assert.equal(p.features.filter((f) => f.extensions?.svgSource).length, 2);
      assert.ok(!Buffer.from(p.references[0].data.split(',')[1], 'base64').toString().includes('M100 250L900 250'));
      record('cut-svg-outline-removes-original-and-transfers-to-layer');
      await load('');
      await evaluate(
        `(async()=>{const bytes=Uint8Array.from(atob(${JSON.stringify(png.split(',')[1])}),c=>c.charCodeAt(0));const dt=new DataTransfer();dt.items.add(new File([bytes],'sample.png',{type:'image/png'}));const e=new Event('drop',{bubbles:true,cancelable:true});Object.defineProperty(e,'dataTransfer',{value:dt});document.dispatchEvent(e);})()`,
      );
      await settle(200);
      assert.equal(await evaluate("document.getElementById('svgOptions').hidden"), true);
      await value('importScale', 20);
      await button('confirmImport');
      p = await save();
      assert.equal(p.references[0].width, 400);
      assert.equal(p.references[0].locked, true);
      await evaluate("document.querySelector('[data-reference-layer] [data-action=lock]').click()");
      await drag(200, 200, 240, 230);
      p = await save();
      assert.ok(Math.abs(p.references[0].x - 40) < 2);
      assert.ok(Math.abs(p.references[0].y - 30) < 2);
      record('drop-bitmap-and-drag-reference');
      const handle = await evaluate(
        "(()=>{const el=document.querySelector('[data-reference-handle=rotate]');const p=new DOMPoint(0,0).matrixTransform(el.getCTM());const q=p.matrixTransform(document.getElementById('map').getCTM().inverse());return {x:q.x,y:q.y};})()",
      );
      await drag(handle.x, handle.y, 440, 230);
      p = await save();
      assert.ok(Math.abs(p.references[0].rotation) > 40);
      record('reference-rotation-handle');
      await load('');
      const { writeArrayBuffer } = await import('geotiff');
      const tiff = writeArrayBuffer(new Uint8Array([255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255]), {
        width: 2,
        height: 2,
        BitsPerSample: [8, 8, 8],
        SamplesPerPixel: 3,
        PhotometricInterpretation: 2,
        ModelPixelScale: [10, 10, 0],
        ModelTiepoint: [0, 0, 0, 100, 200, 0],
        GTModelTypeGeoKey: 1,
        ProjectedCSTypeGeoKey: 32650,
        ProjLinearUnitsGeoKey: 9001,
      });
      await evaluate(
        `(()=>{const bytes=Uint8Array.from(atob(${JSON.stringify(Buffer.from(tiff).toString('base64'))}),c=>c.charCodeAt(0));const dt=new DataTransfer();dt.items.add(new File([bytes],'geo.tif',{type:'image/tiff'}));const input=document.getElementById('fileImport');input.files=dt.files;input.dispatchEvent(new Event('change'));})()`,
      );
      await settle(800);
      assert.equal(await evaluate("document.getElementById('importDialog').open"), true);
      assert.equal(await evaluate("document.getElementById('importUnits').hidden"), true);
      await button('confirmImport');
      p = await save();
      assert.equal(p.references[0].width, 20);
      assert.equal(p.references[0].height, 20);
      assert.ok(p.references[0].geo);
      record('geotiff-decodes-with-automatic-metric-calibration');
      await load('');
      for (let i = 0; i < 8; i++) {
        await tool('line');
        await click(100, 100 + i * 50);
        await click(350, 110 + i * 50);
        await dbl(700, 100 + i * 50);
      }
      p = await save();
      assert.equal(p.features.length, 8);
      assert.ok(p.features.every((f) => f.nodes.length === 3));
      record('repeated-double-click-finish-does-not-access-missing-feature');
      await load(line);
      await select();
      const zoomBefore = await evaluate("document.getElementById('map').viewBox.baseVal.width");
      await evaluate(
        "(()=>{const m=document.getElementById('map'),r=m.getBoundingClientRect();for(let i=0;i<20;i++)m.dispatchEvent(new WheelEvent('wheel',{deltaY:-1,clientX:r.left+100,clientY:r.top+100,bubbles:true,cancelable:true}));})()",
      );
      const zoomAfter = await evaluate("document.getElementById('map').viewBox.baseVal.width");
      assert.ok(zoomAfter < zoomBefore && zoomAfter > zoomBefore * 0.9);
      record('each-small-touchpad-event-zooms-gently');
      const paintChecks = await evaluate(`(async()=>{
   const {createProject,addFeature}=await import('./src/editor/model/model.js'),{exportSVG}=await import('./src/editor/render/render.js');
   const p=createProject();p.extent={width:1000,height:1000};p.extensions.display={lodEnabled:false};
   const a=addFeature(p,'trunk',[{x:500,y:50},{x:500,y:950}],{level:0,style:{widthM:30},properties:{oneway:''}}),b=addFeature(p,'primary',[{x:50,y:500},{x:950,y:500}],{style:{widthM:80},properties:{oneway:''}});a.level=b.level;
   const raster=async p=>{const im=new Image();im.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(exportSVG(p,1000));await im.decode();const c=document.createElement('canvas');c.width=c.height=1000;const ctx=c.getContext('2d');ctx.drawImage(im,0,0);return ctx;};
   let ctx=await raster(p),center=[...ctx.getImageData(500,500,1,1).data];
   const ramps=createProject();ramps.extent=p.extent;const main=addFeature(ramps,'trunk',[{x:500,y:50},{x:500,y:950}],{style:{widthM:70},properties:{oneway:''}}),link=addFeature(ramps,'trunk_link',[{x:550,y:300},{x:500,y:600}],{style:{widthM:24},properties:{oneway:''}});link.level=main.level;ctx=await raster(ramps);return {center,ramp:[...ctx.getImageData(494,560,1,1).data]};
  })()`);
      assert.deepEqual(paintChecks.center, [239, 182, 139, 255]);
      assert.deepEqual(paintChecks.ramp, [239, 182, 139, 255]);
      record('pixel-checks-road-rank-and-shallow-ramp-seam');

      await fs.writeFile(path.join(output, 'desktop.png'), (await wc.capturePage()).toPNG());
      assert.deepEqual(errors, []);
      await fs.writeFile(path.join(output, 'result.json'), JSON.stringify({ results, errors }, null, 2));
      console.log('LATEST_PASS', JSON.stringify({ checks: results.length, output }));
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
