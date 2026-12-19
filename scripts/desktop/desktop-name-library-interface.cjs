const projectRoot = require("../helpers/project-root.cjs");
const { app, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createNativeInput } = require("../helpers/desktop-native-input.cjs");
app.commandLine.appendSwitch('disable-gpu');
const output = path.join(projectRoot, "scripts", '../.desktop-test/name-library-interface-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
dialog.showSaveDialog = async (_win, options) => ({
  canceled: false,
  filePath: path.join(output, path.basename(options.defaultPath)),
});
const timeout = setTimeout(() => app.exit(1), 180000);
app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents,
      input = await createNativeInput(wc),
      results = [];
    const run = async (s) => {
        const result = await wc.debugger.sendCommand('Runtime.evaluate', {
          expression: s,
          awaitPromise: true,
          returnByValue: true,
        });
        if (result.exceptionDetails)
          throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
        return result.result.value;
      },
      wait = (ms = 160) => new Promise((r) => setTimeout(r, ms));
    const rect = (selector) =>
      run(
        `(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height}})()`,
      );
    const button = async (selector) => {
      const r = await rect(selector);
      await input.click({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
      await wait();
    };
    const textButton = async (selector, text) => {
      const r = await run(
        `(()=>{const e=[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.textContent.includes(${JSON.stringify(text)}));if(!e)throw Error('Missing button: '+${JSON.stringify(text)});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
      );
      await input.click(r);
      await wait();
    };
    const at = (x, y) =>
      run(
        `(()=>{const q=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:q.x,y:q.y}})()`,
      );
    const click = async (x, y, opts) => {
      await input.click(await at(x, y), opts);
      await wait();
    };
    const crop = async (name, selector) => {
      const r = await rect(selector);
      await fs.writeFile(
        path.join(output, name + '.png'),
        (
          await wc.capturePage({
            x: Math.floor(r.x),
            y: Math.floor(r.y),
            width: Math.ceil(r.width),
            height: Math.ceil(r.height),
          })
        ).toPNG(),
      );
    };
    const select = async (selector, value) => {
      const values = await run(`[...document.querySelector(${JSON.stringify(selector)}).options].map(o=>o.value)`);
      assert.ok(values.includes(value), `Missing option ${value}`);
      await button(selector);
      await input.key('Home');
      for (let i = 0; i < values.indexOf(value); i++) await input.key('ArrowDown');
      await input.key('Enter');
      await wait();
      assert.equal(
        await run(`document.querySelector(${JSON.stringify(selector)}).value`),
        value,
        `Selection failed: ${selector}`,
      );
    };
    const fill = async (selector, value) => {
      await button(selector);
      await input.keyDown('Control');
      await input.key('a');
      await input.keyUp('Control');
      await wc.debugger.sendCommand('Input.insertText', { text: value });
      await wait();
    };
    const state = () => run('window.__ofmpInputDebug()');
    const check = async (name, fn) => {
      if (process.env.OFMP_LAYER_TEST_FILTER && !name.includes(process.env.OFMP_LAYER_TEST_FILTER)) return;
      try {
        await fn();
        results.push({ name, pass: true });
      } catch (e) {
        results.push({ name, pass: false, error: e.message });
        await fs.writeFile(path.join(output, name + '-failure.png'), (await wc.capturePage()).toPNG());
        await input.key('Escape');
        if (await run(`!!document.querySelector('#advancedPanel:not([hidden])')`)) await button('#closeAdvanced');
      }
    };
    const load = async (body = '') => {
      await input.key('Escape');
      await run(
        `(async()=>{const {createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.name='图层与地图检查';p.extent={width:600,height:450};p.extensions.display={lodEnabled:false};${body};const t=new DataTransfer();t.items.add(new File([JSON.stringify(p)],'layer-check.ofmp'));const e=document.getElementById('fileOpen');e.files=t.files;e.dispatchEvent(new Event('change'))})()`,
      );
      await wait(450);
    };
    const choose = async (id) => {
      await run(`document.querySelector('[data-category="${id}"] .layer-name').scrollIntoView({block:'center'})`);
      await button(`[data-category="${id}"] .layer-name`);
    };
    const openCheck = async () => {
      await textButton('.menu-bar > button', '工具');
      await textButton('.popup-menu button', '检查地图');
      await wait(700);
    };
    try {
      await fs.mkdir(output, { recursive: true });
      win.setSize(1500, 980);
      await load(
        `addFeature(p,'street',[{x:60,y:100},{x:500,y:100}],{name:'测试路'});addFeature(p,'label_city',[{x:250,y:260}],{name:'测试城'});`,
      );
      await check('layer-actions-one-row-no-category-heading', async () => {
        await choose('street');
        await button('[data-tab="layer"]');
        assert.equal(await run(`document.querySelector('.layer-properties .section-heading')`), null);
        const boxes = await run(
          `[...document.querySelectorAll('.layer-property-actions > button')].map(e=>{const r=e.getBoundingClientRect();return r.y+r.height/2})`,
        );
        assert.equal(boxes.length, 2);
        assert.ok(Math.abs(boxes[0] - boxes[1]) < 1);
        await crop('layer-actions', 'aside.inspector');
      });
      await check('empty-existing-label-is-deleted', async () => {
        await click(250, 260);
        await click(250, 260, { count: 2 });
        assert.equal(
          await run(`document.getElementById('mapLabelEditor').hidden`),
          false,
          'double click must enter label editing',
        );
        await button('#mapLabelEditor');
        await input.keyDown('Control');
        await input.key('a');
        await input.keyUp('Control');
        await input.key('Backspace');
        assert.equal(await run(`document.getElementById('mapLabelEditor').value`), '');
        await input.key('Enter');
        assert.ok(!(await state()).featureNodes.some((f) => f.category === 'label_city'));
      });
      await check('generator-selects-contained-and-library-source', async () => {
        await load(`addFeature(p,'street',[{x:60,y:100},{x:500,y:100}],{name:'测试路'});`);
        await click(250, 100);
        await button('[data-tab="properties"]');
        await button('[data-name-generator-target="featureName"]');
        await wait(1100);
        const contained = await run(
          `(()=>{const r=document.querySelector('.name-generator-popover').getBoundingClientRect();return [...document.querySelectorAll('.name-generator-options select')].every(e=>{const b=e.getBoundingClientRect();return b.right<=r.right-4&&b.left>=r.left})})()`,
        );
        assert.ok(contained, 'select overflows popup');
        assert.ok(await run(`!!document.querySelector('[data-name-generator-source]')`));
        await crop('generator', '.name-generator-popover');
        await input.key('Escape');
      });
      await check('name-library-tool-and-tabs', async () => {
        await textButton('.menu-bar > button', '工具');
        await textButton('.popup-menu button', '地名库');
        assert.equal(await run(`document.querySelectorAll('[data-advanced-tab]').length`), 4);
        assert.ok(
          await run(
            `document.getElementById('libraryExport').getBoundingClientRect().bottom < document.querySelector('.library-list-heading').getBoundingClientRect().top`,
          ),
        );
        await crop('library', '#advancedPanel');
        await button('#closeAdvanced');
      });
      await check('library-add-deduplicate-import-export-and-type-isolation', async () => {
        await textButton('.menu-bar > button', '工具');
        await textButton('.popup-menu button', '地名库');
        await fill('#libraryName', '青松城');
        await input.key('Enter');
        await wait();
        await fill('#libraryName', '青松城');
        await button('#libraryAdd');
        assert.equal(await run(`document.getElementById('libraryCount').textContent`), '1 个');
        await button('[data-library-add]');
        assert.equal(await run(`document.querySelectorAll('.library-row').length`), 2);
        await run(
          String.raw`(()=>{const t=new DataTransfer();t.items.add(new File(['\uFEFF青松城\r\n 白石城\n\n白石城'],'names.txt',{type:'text/plain'}));const e=document.getElementById('libraryFile');e.files=t.files;e.dispatchEvent(new Event('change'))})()`,
        );
        await wait(350);
        assert.equal(await run(`document.querySelectorAll('.library-row').length`), 3);
        await button('#libraryExport');
        await wait(350);
        const txt = await fs.readFile(path.join(output, '地名库-CN-admin.txt'), 'utf8');
        assert.ok(txt.includes('青松城\n'));
        assert.ok(txt.includes('白石城\n'));
        await select('#libraryType', 'town');
        assert.equal(await run(`document.querySelectorAll('.library-row').length`), 0);
        await fill('#libraryName', '山间镇');
        await button('#libraryAdd');
        await select('#libraryCountry', 'JP');
        assert.equal(await run(`document.querySelectorAll('.library-row').length`), 0);
        await select('#libraryCountry', 'CN');
        assert.equal(await run(`document.querySelectorAll('.library-row').length`), 1);
        await select('#libraryType', 'admin');
        await crop('library-populated', '#advancedPanel');
        const config = JSON.parse(await fs.readFile(path.join(output, 'profile/configuration.json'), 'utf8'));
        assert.equal(config.nameLibrary['CN:admin'].length, 3);
        assert.deepEqual(config.nameLibrary['CN:town'], ['山间镇']);
        await button('#saveAs'); await wait(500);
        const saved=JSON.parse(await fs.readFile(path.join(output,'图层与地图检查.ofmp'),'utf8'));
        assert.equal(saved.extensions?.nameLibrary,undefined);
        assert.ok(!JSON.stringify(saved).includes('青松城'),'library-only names must not enter the saved project');
        await button('#closeAdvanced');
      });
      await check('generator-library-source-applies-and-empty-message', async () => {
        await click(250, 100);
        await button('[data-tab="properties"]');
        await button('[data-name-generator-target="featureName"]');
        await wait(350);
        await select('[data-name-generator-source]', 'library');
        assert.equal(await run(`document.querySelectorAll('[data-name-generator-apply]').length`), 3);
        await crop('generator-library', '.name-generator-popover');
        const name = await run(`document.querySelector('[data-name-generator-apply]').textContent`);
        await button('[data-name-generator-apply]');
        assert.ok((await state()).featureNodes.some((f) => f.name === name));
        await button('[data-name-generator-target="featureName"]');
        await wait(250);
        await select('[data-name-generator-country]', 'JP');
        assert.ok(
          await run(
            `document.querySelector('.name-generator-popover').textContent.includes('在 工具-地名库 中添加地名')`,
          ),
        );
        await crop('generator-library-empty', '.name-generator-popover');
        await input.key('Escape');
      });
      await check('empty-new-label-and-inspector-rename', async () => {
        await load(`addFeature(p,'label_city',[{x:250,y:260}],{name:'待清空'});`);
        await click(250, 260);
        await button('[data-tab="properties"]');
        await fill('#featureName', '   ');
        await input.key('Tab');
        await wait();
        assert.ok(!(await state()).featureNodes.some((f) => f.category === 'label_city'));
        await choose('label_city');
        await input.key('Tab');
        await click(200, 200);
        await input.key('Enter');
        await wait();
        assert.ok(!(await state()).featureNodes.some((f) => f.category === 'label_city'));
        await button('[data-tool="select"]');
      });
      await check('place-layer-and-hint', async () => {
        const hint = await run(`document.getElementById('hint').textContent`);
        assert.ok(hint.indexOf('地名') >= 0 && hint.indexOf('地名') < hint.indexOf('道路'));
        assert.ok(await run(`[...document.querySelectorAll('.layer-group')].some(e=>e.textContent.includes('地名'))`));
      });
      await check('interface-components-and-view-hints', async () => {
        await textButton('.menu-bar > button', '视图');
        await textButton('.popup-menu button', '快捷键提示');
        assert.ok(await run(`document.getElementById('hint').hidden`));
        await textButton('.menu-bar > button', '视图');
        await textButton('.popup-menu button', '快捷键提示');
        await textButton('.menu-bar > button', '文件');
        await textButton('.popup-menu button', '项目设置');
        await textButton('#projectSettings .form-tabs button', '界面');
        assert.ok(await run(`!!document.querySelector('#projectSettings #showShortcutHints')`));
        await crop('interface', '#projectSettings');
        await button('#showShortcutHints');
        await wait();
        assert.ok(await run(`document.getElementById('hint').hidden`));
        await input.key('Escape');
        await wait();
        assert.equal(await run(`document.getElementById('hint').hidden`), false);
        await textButton('.menu-bar > button', '视图');
        await textButton('.popup-menu button', '比例尺');
        assert.ok(await run(`document.querySelector('.scale').hidden`));
        await textButton('.menu-bar > button', '视图');
        await textButton('.popup-menu button', '比例尺');
        assert.equal(await run(`document.querySelector('.scale').hidden`), false);
      });
      await check('export-jpeg-webp-pdf', async () => {
        const values = await run(`[...document.getElementById('exportFormat').options].map(o=>o.value)`);
        for (const value of ['jpeg', 'webp', 'pdf', 'tiff']) assert.ok(values.includes(value), value);
      });
      await check('oversized-export-warning-does-not-disable-export', async () => {
        await button('#export');
        await fill('#exportWidth', '12000');
        assert.equal(await run(`document.getElementById('exportSizeWarning').hidden`), false);
        assert.equal(await run(`document.getElementById('confirmExport').disabled`), false);
        await crop('export-large-warning', '#exportDialog');
        await fill('#exportWidth', '800');
        await input.key('Escape');
      });
      await check('real-jpeg-webp-pdf-files-and-rendered-pdf', async () => {
        await load(
          `addFeature(p,'street',[{x:60,y:100},{x:500,y:100}],{name:'导出道路'});addFeature(p,'label_city',[{x:250,y:260}],{name:'青松城'});`,
        );
        for (const format of ['jpeg', 'webp', 'pdf', 'tiff']) {
          await button('#export');
          await select('#exportFormat', format);
          await fill('#exportWidth', '800');
          await button('#confirmExport');
          await wait(1000);
          const ext = format === 'jpeg' ? 'jpg' : format === 'tiff' ? 'tif' : format,
            file = path.join(output, `图层与地图检查.${ext}`),
            bytes = await fs.readFile(file);
          if (format === 'pdf') {
            assert.equal(bytes.subarray(0, 4).toString(), '%PDF');
            const result = await run(
              `(async()=>{const {openPDF,renderPDFPage}=await import('./src/editor/import/pdf-import.js');const b=Uint8Array.from(atob(${JSON.stringify(bytes.toString('base64'))}),c=>c.charCodeAt(0));const doc=await openPDF(new File([b],'map.pdf'));const image=await renderPDFPage(doc,1);await doc.destroy();return image})()`,
            );
            assert.ok(Math.abs(result.size.width / result.size.height - 4 / 3) < 0.001);
            await fs.writeFile(path.join(output, 'pdf-render.png'), Buffer.from(result.data.split(',')[1], 'base64'));
          } else if (format === 'tiff') {
            const { fromArrayBuffer } = await import('geotiff');
            const doc = await fromArrayBuffer(
              bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
            );
            const image = await doc.getImage();
            assert.equal(image.getWidth(), 800);
            assert.equal(image.getHeight(), 600);
            assert.deepEqual(image.getResolution().slice(0, 2), [0.75, -0.75]);
            assert.equal((await image.readRGB({ interleave: true })).length, 800 * 600 * 3);
          } else {
            const decoded = await run(
              `new Promise((resolve,reject)=>{const i=new Image();i.onload=()=>{const c=document.createElement('canvas');c.width=i.width;c.height=i.height;c.getContext('2d').drawImage(i,0,0);resolve({width:i.width,height:i.height,data:c.toDataURL()})};i.onerror=()=>reject(Error('Image decode failed'));i.src='data:image/${format};base64,${bytes.toString('base64')}';})`,
            );
            assert.deepEqual({ width: decoded.width, height: decoded.height }, { width: 800, height: 600 });
            await fs.writeFile(
              path.join(output, format + '-render.png'),
              Buffer.from(decoded.data.split(',')[1], 'base64'),
            );
          }
        }
        await button('#export');
        await crop('export-form', '#exportDialog');
        await input.key('Escape');
      });
      await check('compact-library-and-generator-select-bounds', async () => {
        win.setSize(1000, 760);
        await wait(300);
        await textButton('.menu-bar > button', '工具');
        await textButton('.popup-menu button', '地名库');
        for (const id of ['GERN','SLAV','CN','ESPT']) await select('#libraryCountry',id);
        const overflows = await run(
          `(()=>{const root=document.querySelector('#advancedPanel'),r=root.getBoundingClientRect();return [...root.querySelectorAll('select,input:not([hidden]),button')].filter(e=>{const b=e.getBoundingClientRect();return b.width&&b.right>r.right+1}).map(e=>e.id)})()`,
        );
        assert.deepEqual(overflows, []);
        await crop('library-compact', '#advancedPanel');
        await button('#closeAdvanced');
        await click(250, 100);
        await button('[data-tab="properties"]');
        await button('[data-name-generator-target="featureName"]');
        await wait(250);
        for (const id of ['GERN','SLAV','CN','ESPT']) await select('[data-name-generator-country]',id);
        assert.ok(
          await run(
            `(()=>{const r=document.querySelector('.name-generator-popover').getBoundingClientRect();return r.right<=innerWidth&&[...document.querySelectorAll('.name-generator-options select')].every(e=>e.getBoundingClientRect().right<=r.right)})()`,
          ),
        );
        await crop('generator-compact', '.name-generator-popover');
        await input.key('Escape');
        win.setSize(1500, 980);
        await wait(250);
      });
      await check('library-survives-new-project-and-reload', async () => {
        await load();
        await new Promise((resolve) => {
          wc.once('did-finish-load', resolve);
          wc.reload();
        });
        await wait(1200);
        await load();
        await textButton('.menu-bar > button', '工具');
        await textButton('.popup-menu button', '地名库');
        await wait(400);
        assert.equal(await run(`document.querySelectorAll('.library-row').length`), 3);
        await button('[data-library-remove]');
        assert.equal(await run(`document.querySelectorAll('.library-row').length`), 2);
        await crop('library-reloaded', '#advancedPanel');
        await button('#closeAdvanced');
      });
      await check('whitespace-batch-entry-paste-and-txt-import',async()=>{
        await textButton('.menu-bar > button','工具'); await textButton('.popup-menu button','地名库');
        await select('#libraryCountry','JP'); await select('#libraryType','urban');
        await fill('#libraryName','朝阳 新河　北湾');await input.key('Enter');await wait();
        assert.equal(await run(`document.querySelectorAll('.library-row').length`),3);
        await button('#libraryName');
        await run(`window.desktop.writeClipboard(${JSON.stringify('东岭\t南港\n西园  新河')})`);
        await input.keyDown('Control');await input.key('v');await input.keyUp('Control');await wait();
        await input.key('Enter');await wait();
        assert.deepEqual(await run(`[...document.querySelectorAll('.library-row > span')].map(e=>e.textContent)`),['朝阳','新河','北湾','东岭','南港','西园']);
        await run(String.raw`(()=>{const t=new DataTransfer();t.items.add(new File(['南港 北湾\t云州\r远山\u3000临江'],'batch.txt',{type:'text/plain'}));const e=document.getElementById('libraryFile');e.files=t.files;e.dispatchEvent(new Event('change'))})()`);await wait(350);
        await fill('#libraryName','海湾 林海');await button('#libraryAdd');
        assert.deepEqual(await run(`[...document.querySelectorAll('.library-row > span')].map(e=>e.textContent)`),['朝阳','新河','北湾','东岭','南港','西园','云州','远山','临江','海湾','林海']);
        await crop('library-batch-import','#advancedPanel');await button('#closeAdvanced');
      });
      await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2));
      console.log(JSON.stringify({ output, results }, null, 2));
      clearTimeout(timeout);
      app.exit(results.some((r) => !r.pass) ? 1 : 0);
    } catch (e) {
      console.error(e.stack);
      clearTimeout(timeout);
      app.exit(1);
    }
  }),
);
require("../../electron/main.cjs");
