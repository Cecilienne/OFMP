const { app } = require('electron'),
  fs = require('node:fs/promises'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const root = require('../helpers/project-root.cjs'),
  { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const output = path.join(root, '.desktop-test', 'fill-reload-state-' + Date.now());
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
    async function load() {
      await input.key('Escape');
      await run(
        `(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:600,height:450};p.extensions.display.lodEnabled=false;for(const [a,b]of [[[100,100],[360,100]],[[360,100],[360,320]],[[360,320],[100,320]],[[100,320],[100,100]]])addFeature(p,'tertiary',[{x:a[0],y:a[1]},{x:b[0],y:b[1]}],{extensions:{smartRoad:{enabled:false}},style:{widthM:8}});addFeature(p,'building',[{x:150,y:140},{x:190,y:140},{x:190,y:180},{x:150,y:180}],{id:'house'});window.fillGenerationProject=p;await window.__ofmpLoadProjectForTest(p)})()`,
      );
      await wait(300);
    }
    async function begin(id, text) {
      await load();
      await choose(id, text);
      await input.key('y');
      await until('window.__ofmpInputDebug().tool==="fill"');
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
        'window.modeTrace=[];document.getElementById("map").addEventListener("editor-tool-change",e=>window.modeTrace.push({detail:e.detail,stack:new Error().stack}));',
      );
      await check('reopening the same project ID reloads its saved generator mode and worker state', async () => {
        async function open(mode) {
          await run(
            `(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.id='fill-reload-fixed';p.extent={width:600,height:450};p.extensions.smartFill={mode:'building',buildingLayer:'building',building:{buildingMode:${JSON.stringify(mode)},style:'japan'}};for(const[a,b]of [[[100,100],[360,100]],[[360,100],[360,320]],[[360,320],[100,320]],[[100,320],[100,100]]])addFeature(p,'tertiary',[{x:a[0],y:a[1]},{x:b[0],y:b[1]}],{style:{widthM:8}});await window.__ofmpLoadProjectForTest(p)})()`,
          );
          await choose('building', '建筑');
          await input.key('y');
          await until('!!document.querySelector("[data-fill-mode]")');
          await wait(200);
        }
        await open('single');
        assert.equal(await run('document.querySelector("[data-fill-mode]").value'), 'single');
        await input.key('y');
        await open('line');
        assert.equal(
          await run('document.querySelector("[data-fill-mode]").value'),
          'line',
          "saved mode was replaced by the prior file's in-memory options",
        );
        assert.equal(await run('window.__ofmpInputDebug().tool'), 'line');
        await shot('reopened-line');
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
