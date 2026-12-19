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
const output = path.join(projectRoot, ".desktop-test", 'advanced-' + Date.now());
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
      const menu = async (group, label) => {
        await evaluate(
          `[...document.querySelectorAll('.menu-bar button')].find(b=>b.textContent===${JSON.stringify(group)}).click();[...document.querySelectorAll('.popup-menu button')].find(b=>b.textContent===${JSON.stringify(label)}).click()`,
        );
        await settle();
      };
      const context = async (x, y, label) => {
        const q = await screen(x, y);
        wc.sendInputEvent({ type: 'mouseDown', ...q, button: 'right', clickCount: 1 });
        wc.sendInputEvent({ type: 'mouseUp', ...q, button: 'right', clickCount: 1 });
        await settle();
        await evaluate(
          `[...document.querySelectorAll('.popup-menu button')].find(b=>b.textContent===${JSON.stringify(label)}).click()`,
        );
        await settle();
      };
      await load("addFeature(p,'water',[{x:100,y:100},{x:900,y:100},{x:900,y:550},{x:100,y:550}]);");
      await select(200, 200);
      await menu('工具', '绘制孔洞');
      await click(300, 250);
      await click(600, 250);
      await click(600, 400);
      await click(300, 400);
      await press('Enter');
      let p = await save();
      assert.equal(p.features[0].holes.length, 1);
      record('draw-hole-save-and-render');
      await select(200, 200);
      await menu('工具', '填回孔洞…');
      await button('fillHoleDialogApply');
      p = await save();
      assert.equal(p.features[0].holes.length, 0);
      await press('z', ['control']);
      p = await save();
      assert.equal(p.features[0].holes.length, 1);
      record('fill-hole-is-undoable');
      await load(
        "addFeature(p,'water',[{x:100,y:100},{x:600,y:100},{x:600,y:500},{x:100,y:500}]);addFeature(p,'water',[{x:400,y:200},{x:900,y:200},{x:900,y:550},{x:400,y:550}]);",
      );
      await select(200, 200);
      await click(800, 400, 1, ['control']);
      await menu('工具', '面布尔运算…');
      assert.ok(await evaluate("document.getElementById('areaPreviewSummary').textContent.includes('1 个面')"));
      assert.ok(await evaluate("document.querySelectorAll('[data-geometry-preview]').length>0"));
      await button('areaDialogApply');
      p = await save();
      assert.equal(p.features.length, 1);
      record('boolean-union-preview-and-apply');
      await load(
        "addFeature(p,'primary',[{x:100,y:250},{x:250,y:250.1},{x:400,y:250},{x:600,y:250.1},{x:900,y:250}]);",
      );
      await select();
      await menu('工具', '简化节点…');
      assert.ok(await evaluate("document.getElementById('simplifySummary').textContent.includes('5 → 2')"));
      await button('simplifyDialogApply');
      p = await save();
      assert.equal(p.features[0].nodes.length, 2);
      await press('z', ['control']);
      p = await save();
      assert.equal(p.features[0].nodes.length, 5);
      record('simplification-preview-and-undo');
      await menu('工具', '历史记录');
      assert.ok(await evaluate("document.querySelectorAll('[data-history-index]').length>=2"));
      await evaluate("document.querySelectorAll('[data-history-index]')[0].click()");
      p = await save();
      assert.equal(p.features[0].nodes.length, 2);
      record('history-panel-jump');
      await menu('工具', '版本快照');
      await button('createSnapshot');
      await value('snapshotName', '测试快照');
      await button('snapshotNameDialogApply');
      await settle(300);
      assert.equal(await evaluate("document.querySelectorAll('[data-restore-snapshot]').length"), 1);
      await button('closeAdvanced');
      await select();
      await context(400, 250, '新增节点');
      p = await save();
      assert.equal(p.features[0].nodes.length, 3);
      record('context-add-node');
      await menu('工具', '版本快照');
      await evaluate("document.querySelector('[data-restore-snapshot]').click()");
      await settle(400);
      p = await save();
      assert.equal(p.features[0].nodes.length, 2);
      assert.equal(await evaluate("document.querySelectorAll('[data-restore-snapshot]').length"), 2);
      await button('closeAdvanced');
      await press('z', ['control']);
      p = await save();
      assert.equal(p.features[0].nodes.length, 3);
      record('snapshot-restore-backup-and-undo');
      await load(
        "addFeature(p,'water',[{x:100,y:100},{x:800,y:500},{x:100,y:500},{x:800,y:100}]);p.nodes.orphan={x:200,y:200};",
      );
      await menu('工具', '检查地图');
      await settle(500);
      assert.ok(await evaluate("document.querySelectorAll('[data-check-issue]').length>=2"));
      await evaluate("document.querySelector('[data-check-issue]').click()");
      assert.ok(await evaluate("document.getElementById('selectionBadge').textContent.includes('1 个对象')"));
      await button('cleanOrphans');
      await settle(300);
      p = await save();
      assert.equal(p.nodes.orphan, undefined);
      await button('closeAdvanced');
      record('worker-map-check-locate-and-clean');
      await load(line);
      await select();
      const ep = await screen(900, 250);
      wc.sendInputEvent({ type: 'mouseMove', ...ep });
      await settle();
      assert.ok(await evaluate("document.getElementById('hint').textContent.includes('Enter 继续绘制')"));
      await press('Enter');
      assert.equal(await evaluate("document.querySelector('[data-tool=line]').classList.contains('active')"), true);
      await press('Escape');
      record('hover-endpoint-enter-to-continue');
      await select();
      await context(400, 250, '生成辅路');
      assert.equal(await evaluate("document.getElementById('sideRoadDialog').open"), true);
      await evaluate("document.getElementById('sideRoadDialog').close()");
      record('context-side-road');
      await load(line + "addFeature(p,'water',[{x:0,y:0},{x:1000,y:0},{x:1000,y:650},{x:0,y:650}]);");
      await select();
      await drag(80, 200, 400, 300);
      assert.equal(await evaluate('document.querySelectorAll(\'#overlay circle[fill="#277d61"]\').length'), 1);
      record('node-box-over-background-polygon');
      await choose('primary');
      await menu('图层', '仅查看当前图层 / 恢复全部');
      assert.equal(await evaluate("document.querySelectorAll('#scene [data-id]').length>0"), true);
      assert.ok(await evaluate("document.getElementById('hint').textContent.includes('仅查看')"));
      await menu('图层', '仅查看当前图层 / 恢复全部');
      record('view-only-layer-toggle');
      await load(line);
      await select();
      await button('setBridge');
      await click(300, 250);
      await click(700, 250);
      await context(400, 250, '删除桥梁/隧道');
      await dbl(400, 250);
      assert.equal(await evaluate("document.querySelector('[data-tool=line]').classList.contains('active')"), false);
      p = await save();
      assert.equal(p.features.length, 1);
      record('double-click-exits-span-removal');
      await load(
        "addFeature(p,'street',[{x:100,y:250},{x:450,y:250}]);addFeature(p,'street',[{x:600,y:300},{x:900,y:300}]);",
      );
      await select();
      await evaluate("document.getElementById('snap').checked=true");
      await drag(300, 250, 448, 298, ['shift']);
      p = await save();
      const end = p.nodes[p.features[0].nodes.at(-1)];
      assert.equal(end.x, 600);
      assert.equal(end.y, 300);
      record('whole-line-drag-snaps-endpoint');
      const pdfBytes = (() => {
        const objects = [
          '<< /Type /Catalog /Pages 2 0 R >>',
          '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
          '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << >> /Contents 5 0 R >>',
          '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << >> /Contents 6 0 R >>',
        ];
        for (const color of ['1 0 0', '0 0 1']) {
          const stream = color + ' rg 0 0 300 200 re f\n';
          objects.push('<< /Length ' + stream.length + ' >>\nstream\n' + stream + 'endstream');
        }
        let text = '%PDF-1.4\n',
          offsets = [0];
        objects.forEach((o, i) => {
          offsets.push(Buffer.byteLength(text));
          text += i + 1 + ' 0 obj\n' + o + '\nendobj\n';
        });
        const xref = Buffer.byteLength(text);
        text +=
          'xref\n0 ' +
          (objects.length + 1) +
          '\n0000000000 65535 f \n' +
          offsets
            .slice(1)
            .map((n) => String(n).padStart(10, '0') + ' 00000 n \n')
            .join('') +
          'trailer\n<< /Size ' +
          (objects.length + 1) +
          ' /Root 1 0 R >>\nstartxref\n' +
          xref +
          '\n%%EOF';
        return Buffer.from(text).toString('base64');
      })();
      await load('');
      await evaluate(
        `(()=>{const dt=new DataTransfer();dt.items.add(new File([Uint8Array.from(atob(${JSON.stringify(pdfBytes)}),c=>c.charCodeAt(0))],'two-pages.pdf',{type:'application/pdf'}));const input=document.getElementById('fileImport');input.files=dt.files;input.dispatchEvent(new Event('change'));})()`,
      );
      await settle(1000);
      assert.equal(await evaluate("document.getElementById('importDialog').open"), true);
      assert.equal(await evaluate("document.getElementById('pdfImportPage').options.length"), 2);
      await value('pdfImportPage', 2);
      await settle(300);
      await button('confirmImport');
      p = await save();
      assert.equal(p.references[0].locked, true);
      assert.ok(p.references[0].name.includes('第 2 页'));
      const pixel = await evaluate(
        `(async()=>{const im=new Image();im.src=${JSON.stringify(p.references[0].data)};await im.decode();const c=document.createElement('canvas');c.width=c.height=1;const x=c.getContext('2d');x.drawImage(im,0,0,1,1);return [...x.getImageData(0,0,1,1).data];})()`,
      );
      assert.deepEqual(pixel, [0, 0, 255, 255]);
      record('pdf-page-selection-and-raster-import');
      const preview = await evaluate(
        `(async()=>{const {rasterPreview}=await import('./src/editor/render/raster-preview.js');const c=document.createElement('canvas');c.width=5000;c.height=100;const original=c.toDataURL();c.width=c.height=1;const data=await rasterPreview(original,{width:5000,height:100});const im=new Image();im.src=data;await im.decode();return {width:im.width,height:im.height};})()`,
      );
      assert.equal(preview.width, 4096);
      record('oversized-raster-preview-is-capped');
      await load(line);
      await select();
      const nativeMemory = await evaluate(
        `(async()=>{const {HistoryCodec}=await import('./src/editor/state/history-codec.js');const codec=new HistoryCodec(),p={id:'memory',name:'',references:[{data:'A'.repeat(10*1024*1024)}]},states=[];for(let i=0;i<200;i++){p.name='Edit '+i;states.push(codec.capture(p));}return {retained:codec.stats().assetCharacters+states.reduce((n,s)=>n+s.length,0),states:states.length,heap:performance.memory?.usedJSHeapSize};})()`,
      );
      assert.ok(nativeMemory.retained < 11 * 1024 * 1024);
      console.log(
        'CHROMIUM_MEMORY',
        JSON.stringify({
          history: nativeMemory,
          processes: app.getAppMetrics().map((m) => ({ type: m.type, memory: m.memory })),
        }),
      );
      record('native-history-large-asset-memory-bounded');

      await fs.writeFile(path.join(output, 'desktop.png'), (await wc.capturePage()).toPNG());
      assert.deepEqual(errors, []);
      await fs.writeFile(path.join(output, 'result.json'), JSON.stringify({ results, errors }, null, 2));
      console.log('ADVANCED_PASS', JSON.stringify({ checks: results.length, output }));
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
