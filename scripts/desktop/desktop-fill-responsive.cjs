const { app } = require('electron'),
  fs = require('node:fs/promises'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const root = require('../helpers/project-root.cjs'),
  { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const output = path.join(root, '.desktop-test', 'fill-responsive-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timer = setTimeout(() => app.exit(2), 600000);
app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents,
      input = await createNativeInput(wc),
      run = (s) => wc.executeJavaScript(s),
      wait = (ms) => new Promise((r) => setTimeout(r, ms)),
      results = [];
    wc.on('console-message', (e) => {
      if (e.level === 'error' || e.level >= 3) console.error('Renderer', e.message);
    });
    const at = (x, y) =>
      run(
        `(()=>{const p=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:p.x,y:p.y}})()`,
      );
    async function click(selector) {
      const q = await run(
        `(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Missing '+${JSON.stringify(selector)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
      );
      await input.click(q);
      await wait(100);
    }
    async function until(s) {
      for (let i = 0; i < 600; i++) {
        if (await run(s)) return;
        await wait(100);
      }
      throw Error('Timeout ' + s + ' ' + (await run('document.querySelector("[data-fill-status]")?.textContent')));
    }
    async function choose(id, text) {
      await click('#layerSearch');
      await input.keyDown('Control');
      await input.key('a');
      await input.keyUp('Control');
      await wc.debugger.sendCommand('Input.insertText', { text });
      await wait(100);
      await click('[data-category="' + id + '"] .layer-name');
    }
    async function shot(name, selector = '.inspector') {
      const r = await run(
        `(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:Math.ceil(r.x),y:Math.ceil(r.y),width:Math.floor(r.width),height:Math.floor(r.height)}})()`,
      );
      await fs.writeFile(path.join(output, name + '.png'), (await wc.capturePage(r)).toPNG());
    }
    async function check(name, fn) {
      console.log('START', name);
      try {
        await fn();
        results.push({ name, pass: true });
      } catch (error) {
        results.push({ name, pass: false, error: error.stack });
        await shot('failed-' + results.length).catch(() => {});
      }
      console.log(JSON.stringify(results.at(-1)));
      await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2));
    }
    try {
      await fs.mkdir(output, { recursive: true });
      win.setSize(1600, 1050);
      wc.focus();
      wc.setBackgroundThrottling(false);
      await until('typeof window.__ofmpLoadProjectForTest==="function"');
      await run(
        `(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:780,height:720};p.extensions.display.lodEnabled=false;for(let i=0;i<4;i++){const n=100+i*160;for(const pts of [[{x:n,y:100},{x:n,y:580}],[{x:100,y:n},{x:580,y:n}]])addFeature(p,'tertiary',pts,{extensions:{smartRoad:{enabled:false}},style:{widthM:20}});}await window.__ofmpLoadProjectForTest(p);const send=Worker.prototype.postMessage,seen=new WeakMap();window.fillHoverTrace=[];Worker.prototype.postMessage=function(message,...rest){let jobs=seen.get(this);if(!jobs){jobs=new Map();seen.set(this,jobs);this.addEventListener('message',e=>{const job=jobs.get(e.data.id);if(job){job.ms=performance.now()-job.start;job.error=e.data.error||null;}});}if(message.previewOnly){const job={id:message.id,point:message.point,start:performance.now()};jobs.set(message.id,job);window.fillHoverTrace.push(job);}return send.call(this,message,...rest);};})()`,
      );
      await choose('building', '建筑');
      await click('#fillTool');
      await until(
        'document.querySelector("[data-fill-type=building]")?.getAttribute("aria-selected")==="true" && !!document.querySelector("[data-fill-style]")',
      );
      await wait(150);
      await check('building generation has no destination-layer selector', async () => {
        assert.equal(await run('!!document.querySelector("[data-fill-layer]")'), false);
        await shot('building-options');
      });
      await check('both fill modes expose the tunnel switch after minor roads', async () => {
        for (const mode of ['building', 'land', 'building']) {
          if (!await run(`document.querySelector('[data-fill-type="${mode}"]').getAttribute('aria-selected') === 'true'`))
            await click(`[data-fill-type="${mode}"]`);
          const options = await run(`[...document.querySelectorAll('.fill-boundaries input')].map(input => [input.dataset.fillOption, input.checked])`);
          assert.deepEqual(options.slice(0, 3).map(([key]) => key), ['ignoreLowRoads', 'ignoreTunnels', 'excludeLand']);
          assert.equal(options[1][1], true);
        }
      });
      await check('moving between blocks performs responsive geometry previews without template work', async () => {
        for (const [x, y] of [
          [180, 180],
          [340, 180],
          [500, 180],
          [500, 340],
          [340, 340],
          [180, 340],
          [180, 500],
          [340, 500],
          [500, 500],
        ]) {
          await input.move(await at(x, y));
          await until(
            'window.fillHoverTrace.some(j=>j.point.x>' +
              (x - 2) +
              '&&j.point.x<' +
              (x + 2) +
              '&&j.point.y>' +
              (y - 2) +
              '&&j.point.y<' +
              (y + 2) +
              '&&j.ms!==undefined)',
          );
        }
        const trace = await run('window.fillHoverTrace'),
          warm = trace
            .slice(1)
            .map((j) => j.ms)
            .sort((a, b) => a - b),
          p95 = warm[Math.floor((warm.length - 1) * 0.95)];
        await fs.writeFile(path.join(output, 'performance.json'), JSON.stringify({ trace, p95 }, null, 2));
        console.log('HOVER_P95_MS', p95);
        assert.ok(trace[0].ms < 500, 'first hover blocks later street selection for ' + trace[0].ms.toFixed(1) + ' ms');
        assert.ok(p95 < 250, 'hover stalls later blocks: p95 ' + p95.toFixed(1) + ' ms');
      });
      await check('building fields align at different panel widths and languages', async () => {
        for (const language of ['zh-CN', 'en']) {
          await run(`import('./src/editor/ui/i18n.js').then(m => m.setLocale(${JSON.stringify(language)}))`);
          for (const width of [240, 300, 380]) {
            await run(`document.querySelector('.workspace').style.gridTemplateColumns = '254px minmax(360px,1fr) ${width}px'`);
            await wait(200);
            const fields = await run(`Array.from(document.querySelectorAll('.fill-tool label > select, .fill-tool label > input:not([type=checkbox])'), e => { const r=e.getBoundingClientRect(); return {right:r.right,width:r.width}; })`);
            assert.ok(fields.length > 5);
            assert.ok(fields.every(f => Math.abs(f.width - fields[0].width) < 1 && Math.abs(f.right - fields[0].right) < 1), JSON.stringify(fields));
            await shot(`building-${language}-${width}`);
          }
        }
      });
    } catch (error) {
      results.push({ name: 'harness', pass: false, error: error.stack });
    }
    console.log(
      JSON.stringify({
        output,
        passed: results.filter((r) => r.pass).length,
        failed: results.filter((r) => !r.pass).length,
      }),
    );
    clearTimeout(timer);
    app.exit(results.every((r) => r.pass) ? 0 : 1);
  }),
);
require('../../electron/main.cjs');
