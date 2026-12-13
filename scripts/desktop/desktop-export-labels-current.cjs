const { app } = require('electron'),
  fs = require('node:fs/promises'),
  path = require('node:path'),
  assert = require('node:assert/strict'),
  root = require('../helpers/project-root.cjs'),
  { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const output = path.join(
  root,
  '.desktop-test/export-labels-2026-10-29/native-' +
    (process.env.OFMP_CURRENT_STAGE || 'red') +
    '-' +
    Date.now(),
);
const savedFiles = [];
require('electron').dialog.showSaveDialog = async (_win, options) => {
  const filePath = path.join(output, 'ui-' + savedFiles.length + '-' + path.basename(options.defaultPath));
  savedFiles.push(filePath);
  return { canceled: false, filePath };
};
app.setPath('userData', path.join(output, 'profile'));
const timer = setTimeout(() => app.exit(2), 600000);
app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    if (!win.webContents.getURL().endsWith('/index.html')) return;
    const wc = win.webContents,
      input = await createNativeInput(wc),
      results = [],
      wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const run = async (expression) => {
      const r = await wc.debugger.sendCommand('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (r.exceptionDetails)
        throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    };
    const until = async (expression) => {
      for (let i = 0; i < 400; i++) {
        if (await run(expression)) return;
        await wait(50);
      }
      throw Error('timeout: ' + expression);
    };
    const at = (x, y) =>
      run(
        `(()=>{const p=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:p.x,y:p.y}})()`,
      );
    const click = async (selector) => {
      const r = await run(
        `(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('missing '+${JSON.stringify(selector)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
      );
      await input.click(r);
      await wait(70);
    };
    const setControl = (id, value) => run(`(() => {
      const control = document.getElementById(${JSON.stringify(id)});
      control.value = ${JSON.stringify(value)};
      control.dispatchEvent(new Event('input', { bubbles: true }));
      control.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    const shot = async (name, selector = '#exportDialog') => {
      const rect = await run(
        `(()=>{let r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:Math.ceil(r.x),y:Math.ceil(r.y),width:Math.floor(r.width),height:Math.floor(r.height)}})()`,
      );
      await fs.writeFile(path.join(output, name + '.png'), (await wc.capturePage(rect)).toPNG());
    };
    const check = async (name, fn) => {
      console.log('START ' + name);
      try {
        await fn();
        results.push({ name, pass: true });
      } catch (error) {
        results.push({ name, pass: false, error: error.stack });
        await shot('failure-' + results.length, '#map').catch(() => {});
      }
      console.log(JSON.stringify(results.at(-1)));
      await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2));
    };
    const load = async (body) => {
      for (const key of ['Control', 'Shift', 'Alt']) await input.keyUp(key);
      await input.key('Escape');
      await run(
        `(async()=>{document.querySelectorAll('dialog[open]').forEach(d=>d.close());const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:600,height:420};p.extensions.display.lodEnabled=false;p.extensions.display.snap=false;${body};window.fixture=p;await __ofmpLoadProjectForTest(p)})()`,
      );
      await wait(120);
    };
    try {
      await fs.mkdir(output, { recursive: true });
      win.setSize(1550, 1020);
      wc.setBackgroundThrottling(false);
      await until('typeof __ofmpLoadProjectForTest==="function"');
      await check('export preserves hidden SVG elements, inherited paint and independent path/text layers',async()=>{
        const result=await run(`(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const{renderExportMap}=await import('./src/editor/render/export-map.js');const{exportPreferences}=await import('./src/editor/render/export-options.js');const p=createProject();p.extent={width:600,height:420};const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><rect data-ofmp-source="hidden" width="100" height="50" style="display:none" fill="red"/><g stroke="blue" fill="none"><path data-ofmp-source="path" d="M0 25H100"/></g><text data-ofmp-source="text" x="30" y="40">原SVG文字</text></svg>';p.references.push({id:'source-svg',name:'source.svg',kind:'vector',x:50,y:50,width:400,height:200,opacity:1,svgMarkup:svg,data:'data:image/svg+xml;base64,'+btoa(unescape(encodeURIComponent(svg)))});addFeature(p,'svg_path',[{x:50,y:50},{x:450,y:50},{x:450,y:250},{x:50,y:250}],{geometry:'polygon',style:{color:'#ff0000'},extensions:{svgSource:{refId:'source-svg',key:'hidden'}}});addFeature(p,'svg_path',[{x:50,y:150},{x:450,y:150}],{geometry:'line',style:{color:'#0000ff'},extensions:{svgSource:{refId:'source-svg',key:'path'}}});addFeature(p,'svg_text',[{x:170,y:210}],{name:'原SVG文字',extensions:{svgSource:{refId:'source-svg',key:'text'}}});const o=exportPreferences(p).normal;o.zoom=16;const full=renderExportMap(p,600,'normal',o),image=new Image();image.src='data:image/svg+xml;base64,'+btoa(unescape(encodeURIComponent(full)));await image.decode();const c=document.createElement('canvas');c.width=600;c.height=420;c.getContext('2d').drawImage(image,0,0);const rgba=[...c.getContext('2d').getImageData(100,100,1,1).data];o.layers.svg_text=false;const noText=renderExportMap(p,600,'normal',o);const lineOptions=exportPreferences(p).line;lineOptions.layers.svg_path=true;const line=renderExportMap(p,600,'line',lineOptions);return{rgba,noText,full,lineHasHidden:line.includes(p.features[0].id)};})()`);
        assert.ok(!(result.rgba[0]>240&&result.rgba[1]<20),'hidden SVG rectangle was exported as a filled polygon');
        assert.match(result.full,/data-export-layer="svg_path"/);assert.match(result.full,/data-export-layer="svg_text"/);
        assert.doesNotMatch(result.noText,/原SVG文字/);assert.equal(result.lineHasHidden,false,'hidden SVG geometry entered the line map');
      });
      if(process.env.OFMP_SVG_ONLY){await fs.writeFile(path.join(output,'results.json'),JSON.stringify(results,null,2));console.log(JSON.stringify({output,results}));clearTimeout(timer);app.exit(results.every(r=>r.pass)?0:1);return;}
      if (!process.env.OFMP_EXPORT_ONLY)
        for(const family of ['street','primary','building','custom_polygon'])
        for (const modifier of ['ctrl', 'shift'])
          for (const multiple of [false, true])
            for (const together of [false, true])
              for (const where of ['node', 'edge']) {
                await check(
                  `Ctrl insert / ${family} / modifier ${modifier} / multi ${multiple} / Shift ${together} / ${where}`,
                  async () => {
                    await load(
                      `p.extensions.display.objectDragModifier='${modifier}';p.extensions.display.lineDragAction='move';for(let i=0;i<2;i++)addFeature(p,'${family}',${['building','custom_polygon'].includes(family)?'[{x:90,y:140+i*170},{x:300,y:140+i*170},{x:300,y:240+i*170},{x:90,y:240+i*170}]':'[{x:90,y:140+i*170},{x:300,y:140+i*170}]'},{id:'line-'+i,style:{widthM:8},extensions:{smartRoad:{enabled:${family==='primary'},mode:'divided',forwardWidth:8,backwardWidth:8,medianWidth:3}}});`,
                    );
                    await input.click(await at(200, 140));
                    if (multiple) {
                      await input.keyDown('Control');
                      await input.click(await at(200, 310));
                      await input.keyUp('Control');
                      assert.deepEqual(new Set(await run('__ofmpSelectionSummary().selected')),new Set(['line-0','line-1']),'Ctrl click failed to select both objects');
                    }
                    const before = await run(
                      'fixture.features.map(f=>({id:f.id,nodes:f.nodes.map(id=>({id,...fixture.nodes[id]}))}))',
                    );
                    const start = await at(where === 'node' ? 90 : 200, 140),
                      end = { x: start.x + 42, y: start.y + 34 };
                    await input.keyDown('Control');
                    if (together) await input.keyDown('Shift');
                    await input.drag(start, end, 8);
                    await input.keyUp('Shift');
                    await input.keyUp('Control');
                    await wait(100);
                    const after = await run(
                      'fixture.features.map(f=>({id:f.id,nodes:f.nodes.map(id=>({id,...fixture.nodes[id]}))}))',
                    );
                    assert.equal(
                      after[0].nodes.length,
                      before[0].nodes.length + 1,
                      'Ctrl drag must add one node',
                    );
                    for (const f of before)
                      for (const q of f.nodes) {
                        const actual = after.find((x) => x.id === f.id).nodes.find((x) => x.id === q.id);
                        assert.deepEqual(actual, q, 'an existing node moved instead of inserting');
                      }
                  },
                );
              }
      if (!process.env.OFMP_EXPORT_ONLY)
        await check(
          'custom point hidden beneath a building follows its selected paint class when clicking',
          async () => {
            await load(
              `addFeature(p,'building',[{x:100,y:100},{x:350,y:100},{x:350,y:350},{x:100,y:350}],{id:'building'});addFeature(p,'custom_point',[{x:200,y:200}],{id:'low-point',style:{paintClass:'land',color:'#ff0000',iconSizePx:20}});`,
            );
            await input.click(await at(200, 200));
            assert.deepEqual(await run('__ofmpSelectionSummary().selected'), ['building']);
          },
        );
      if (!process.env.OFMP_EXPORT_ONLY)
        for (const late of [false, true])
          await check('Ctrl inserts on an unselected path / late modifier ' + late, async () => {
            await load(
              `addFeature(p,'street',[{x:90,y:140},{x:300,y:140}],{id:'unselected',extensions:{smartRoad:{enabled:false}}});`,
            );
            const before = await run('fixture.features[0].nodes.map(id=>({id,...fixture.nodes[id]}))'),
              start = await at(90, 140),
              end = { x: start.x + 35, y: start.y + 30 };
            if (!late) await input.keyDown('Control');
            await input.down(start);
            if (late) await input.keyDown('Control');
            await input.move(end, 1);
            await input.up(end);
            await input.keyUp('Control');
            await wait(100);
            const after = await run('fixture.features[0].nodes.map(id=>({id,...fixture.nodes[id]}))');
            assert.equal(after.length, before.length + 1, 'node was not inserted');
            for (const q of before)
              assert.deepEqual(
                after.find((p) => p.id === q.id),
                q,
              );
          });
      if (!process.env.OFMP_EXPORT_ONLY)
        await check(
          'custom text priority can be set through the actual object style dialog and is used for picking',
          async () => {
            await load(
              `addFeature(p,'building',[{x:100,y:100},{x:350,y:100},{x:350,y:350},{x:100,y:350}],{id:'building'});addFeature(p,'custom_text',[{x:200,y:200}],{id:'text',name:'被建筑遮挡的文字'});`,
            );
            await input.click(await at(200, 200));
            await click('#resetStyle');
            await click('#paintClass');
            await input.key('Home');
            await input.key('ArrowDown');
            await input.key('Enter');
            await click('#objectStyle button[type="submit"]');
            await until('!document.getElementById("objectStyle")?.open');
            assert.equal(await run('fixture.features.find(f=>f.id==="text").style.paintClass'), 'land');
            await input.click(await at(200, 200));
            assert.deepEqual(await run('__ofmpSelectionSummary().selected'), ['building']);
          },
        );
      await check(
        'water island holes, ferry labels and plaza fusion in all three actual preset views',
        async () => {
          for (const preset of ['osm', 'gray', 'dark']) {
            await load(
              `p.extent={width:1000,height:750};const{builtInStylePreset,applyStyleBundle}=await import('./src/editor/model/style-io.js');applyStyleBundle(p,builtInStylePreset(p, '${preset}'));const box=(x,y,w,h)=>[{x,y},{x:x+w,y},{x:x+w,y:y+h},{x,y:y+h}];addFeature(p,'water',box(20,20,960,420),{id:'water',name:'环岛水面'});addFeature(p,'island',box(300,75,400,190),{id:'island',name:'岛屿'});addFeature(p,'ferry',[{x:60,y:350},{x:940,y:350}],{id:'ferry',name:'测试轮渡航线'});addFeature(p,'pedestrian',[{x:50,y:590},{x:950,y:590}],{id:'pedestrian',style:{widthM:32},extensions:{smartRoad:{enabled:false}}});addFeature(p,'plaza',box(370,570,240,160),{id:'plaza'});`,
            );
            await shot('water-plaza-' + preset, '#map');
            assert.equal(await run('!!document.querySelector("[data-label=\\"ferry\\"]")'), true);
            assert.equal(await run('!!document.querySelector("[data-outline-fusion]")'), true);
          }
        },
      );
      await check('export dialog, hierarchy, independent memories and output visuals', async () => {
        await load(
          `addFeature(p,'street',[{x:20,y:180},{x:540,y:180}],{id:'test-road',name:'示例道路',level:-1,extensions:{smartRoad:{enabled:false}}});addFeature(p,'building',[{x:120,y:240},{x:260,y:240},{x:260,y:340},{x:120,y:340}],{id:'test-building',name:'示例建筑'});addFeature(p,'secondary',[{x:280,y:20},{x:360,y:395}],{id:'upper-road',level:1,extensions:{smartRoad:{enabled:false}}});`,
        );
        await run('document.getElementById("export").click()');
        await shot('export-normal');
        const normalZoom = await run('document.getElementById("exportZoom").value');
        assert.equal(await run('!!document.getElementById("exportContent")'), false);
        await setControl('exportMapMode', 'line');
        await wait(100);
        assert.equal(await run('document.getElementById("exportMapMode").value'), 'line');
        assert.equal(
          await run(
            '[...document.querySelectorAll("[data-export-leaf]:checked")].every(e=>e.closest("details").querySelector("[data-export-group]").dataset.exportGroup==="路网")',
          ),
          true,
        );
        await shot('export-line');
        // Real user selection updates both the group checkbox and its children.
        await run(`document.querySelector('[data-export-leaf="building"]').closest('details').querySelector('[data-export-group]').click()`);
        assert.equal(
          await run(
            '[...document.querySelectorAll("[data-export-leaf]")].find(e=>e.dataset.exportLeaf==="building").checked',
          ),
          true,
        );
        await setControl('exportMapMode', 'normal');
        assert.equal(await run('document.getElementById("exportZoom").value'), normalZoom);
      });
      await check(
        'all six file formats export through the actual dialog and desktop save interface',
        async () => {
          if (!await run('document.getElementById("exportDialog").open')) await run('document.getElementById("export").click()');
          await setControl('exportWidth', '640');
          await setControl('exportZoom', '19');
          for (const [index, format] of ['svg', 'png', 'jpeg', 'webp', 'pdf', 'tiff'].entries()) {
            if (index) await run('document.getElementById("export").click()');
            await until('document.getElementById("exportDialog").open');
            await setControl('exportFormat', format);
            const saved = savedFiles.length;
            await run('document.getElementById("confirmExport").click()');
            await until('!document.getElementById("exportDialog").open');
            assert.equal(savedFiles.length, saved + 1, format + ' did not reach the file picker');
            const file = savedFiles.at(-1),
              bytes = await fs.readFile(file);
            assert.ok(bytes.length > 100);
            if (format === 'svg') assert.match(bytes.toString(), /inkscape:groupmode="layer"/);
            if (format === 'png') {
              assert.equal(bytes.subarray(1, 4).toString(), 'PNG');
              const stats = await require('sharp')(bytes).stats();
              assert.ok(stats.channels.slice(0, 3).some(channel => channel.stdev > 1));
            }
            if (format === 'jpeg') assert.equal(bytes.readUInt16BE(0), 0xffd8);
            if (format === 'webp') assert.equal(bytes.subarray(8, 12).toString(), 'WEBP');
            if (format === 'pdf') {
              const pdf = bytes.toString('latin1');
              assert.ok(pdf.startsWith('%PDF'));
              assert.doesNotMatch(pdf, /\/Subtype\s*\/Image/);
              assert.match(pdf, /\/Type\s*\/Font\b/);
            }
            if (format === 'tiff') assert.equal(bytes.subarray(0, 2).toString(), 'II');
          }
        },
      );
      await check('large PNG preserves pixels across horizontal and vertical tile seams', async () => {
        const data = await run(`(async()=>{
          const {encodeMapPNG}=await import('./src/editor/render/export-raster.js');
          const {bytesDataURL}=await import('./src/editor/render/map-export.js');
          const svg='<svg xmlns="http://www.w3.org/2000/svg" width="4200" height="1700" viewBox="0 0 4200 1700"><path d="M0 0H4200V1700H0Z" fill="#fff"/><path d="M3900 1500H4200V1600H3900Z" fill="#1248ab"/></svg>';
          return bytesDataURL(await encodeMapPNG(svg,4200,1700), 'image/png');
        })()`);
        const picture = require('sharp')(Buffer.from(data.split(',')[1], 'base64'));
        const { width, height } = await picture.metadata();
        assert.deepEqual({ width, height }, { width: 4200, height: 1700 });
        const seam = await picture.extract({ left: 4094, top: 1534, width: 4, height: 4 }).raw().toBuffer();
        for (let i = 0; i < seam.length; i += 4)
          assert.deepEqual([...seam.subarray(i, i + 4)], [0x12, 0x48, 0xab, 0xff]);
      });
      if (!process.env.OFMP_SKIP_COMPLEX)
        await check(
          'saved complex map exports at independent zooms, resolutions and line defaults',
          async () => {
            await run(
              `(async()=>{window.exportSource=await(await fetch('./.desktop-test/export-labels-2026-10-29/source.ofmp')).json()})()`,
            );
            for (const name of ['line', 'normal']) {
              const svg = await run(
                `(async()=>{const{renderExportMap}=await import('./src/editor/render/export-map.js');const{exportPreferences}=await import('./src/editor/render/export-options.js');const o=exportPreferences(exportSource);window.currentExportSVG=renderExportMap(exportSource,2400,'${name}',${name === 'line' ? 'o.line' : '{...o.normal,zoom:16}'});const doc=new DOMParser().parseFromString(currentExportSVG,'image/svg+xml');if(doc.querySelector('parsererror'))throw Error(doc.querySelector('parsererror').textContent);return currentExportSVG})()`,
              );
              assert.ok(svg.length > 10000);
              await fs.writeFile(path.join(output, 'complex-' + name + '.svg'), svg);
              await run(
                `(async()=>{const image=new Image();image.src='data:image/svg+xml;base64,'+btoa(unescape(encodeURIComponent(currentExportSVG)));await image.decode();const canvas=document.createElement('canvas');canvas.width=2400;canvas.height=image.height;canvas.getContext('2d').drawImage(image,0,0);window.exportPreview=canvas.toDataURL('image/png');})()`,
              );
              const data = await run('exportPreview');
              await fs.writeFile(
                path.join(output, 'complex-' + name + '.png'),
                Buffer.from(data.split(',')[1], 'base64'),
              );
            }
          },
        );
    } catch (error) {
      results.push({ name: 'harness', pass: false, error: error.stack });
      console.error(error.stack);
    }
    await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2));
    console.log(JSON.stringify({ output, results }));
    clearTimeout(timer);
    app.exit(results.every((r) => r.pass) ? 0 : 1);
  }),
);
require('../../electron/main.cjs');
