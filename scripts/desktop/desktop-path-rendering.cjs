const projectRoot = require("../helpers/project-root.cjs");
// End-to-end rendering regression: draw a visibly bent route through the
// desktop UI, zoom in, and inspect both the rendered SVG and a screenshot.
// Model-only tests cannot catch a renderer that discards intermediate nodes.
const { app } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

const output = path.join(projectRoot, "scripts", '../.desktop-test/path-rendering-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timer = setTimeout(() => app.exit(1), 120000);

app.on('browser-window-created', (_, win) => {
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents;
    wc.setBackgroundThrottling(false);
    const errors = [];
    wc.on('console-message', (_, level, message) => {
      if (level >= 3) errors.push(message);
    });
    const run = (code) => wc.executeJavaScript(code);
    const wait = (ms = 120) => new Promise((resolve) => setTimeout(resolve, ms));
    const screen = (q) =>
      run(`(()=>{
        const point=${JSON.stringify(q)}, map=document.getElementById('map');
        const screen=new DOMPoint(point.x,point.y).matrixTransform(map.getScreenCTM());
        return {x:screen.x,y:screen.y};
      })()`);
    const dispatch = (q, type, detail = 1) =>
      run(`(()=>{
        const q=${JSON.stringify(q)}, target=document.elementFromPoint(q.x,q.y)||document.getElementById('map');
        if(${JSON.stringify(type)}==='dblclick') {
          target.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,cancelable:true,button:0,detail:2,clientX:q.x,clientY:q.y}));
          return;
        }
        target.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true,button:0,buttons:1,clientX:q.x,clientY:q.y,pointerId:91,pointerType:'mouse',isPrimary:true}));
        target.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,cancelable:true,button:0,buttons:0,clientX:q.x,clientY:q.y,pointerId:91,pointerType:'mouse',isPrimary:true}));
        target.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,button:0,detail:${detail},clientX:q.x,clientY:q.y}));
      })()`);
    const clickWorld = async (q) => {
      await dispatch(await screen(q), 'click');
      await wait();
    };
    try {
      await fs.mkdir(output, { recursive: true });
      await wait(400);
      await run(`(async()=>{
        const {createProject}=await import('./src/editor/model/model.js');
        const project=createProject();
        project.name='路径渲染回归';
        project.extent={width:1000,height:700};
        project.extensions.display={lodEnabled:false};
        const transfer=new DataTransfer();
        transfer.items.add(new File([JSON.stringify(project)],'path-rendering.ofmp'));
        const input=document.getElementById('fileOpen');
        input.files=transfer.files;
        input.dispatchEvent(new Event('change'));
      })()`);
      await wait(350);
      await run(`(()=>{
        document.getElementById('snap').checked=false;
        document.querySelector('[data-category="primary"]').click();
        document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true}));
      })()`);
      await wait();
      const corners = [
        { x: 120, y: 140 },
        { x: 360, y: 140 },
        { x: 360, y: 390 },
        { x: 710, y: 390 },
        { x: 710, y: 590 },
      ];
      const trace = [];
      for (const q of corners) {
        await clickWorld(q);
        trace.push(
          await run(`(()=>({
            tool:document.getElementById('map').dataset.tool,
            draft:[...document.querySelectorAll('#overlay polyline')].map((node)=>node.getAttribute('points')),
            selected:document.getElementById('selectionBadge').textContent
          }))()`),
        );
      }
      await dispatch(await screen(corners.at(-1)), 'dblclick');
      await wait(350);
      for (let index = 0; index < 5; index++) {
        await run(
          `document.getElementById('map').dispatchEvent(new WheelEvent('wheel',{bubbles:true,cancelable:true,deltaY:-120,deltaMode:0,clientX:500,clientY:350}))`,
        );
        await wait(90);
      }
      const result = await run(`(()=>{
        const paths=[...document.querySelectorAll('#scene g[data-id] path')].map((node)=>({id:node.parentElement.dataset.id,d:node.getAttribute('d')}));
        return {d:paths[0]?.d||'', paths, featureCount:document.querySelectorAll('#scene g[data-id]').length, viewBox:document.getElementById('map').getAttribute('viewBox')};
      })()`);
      await fs.writeFile(path.join(output, 'diagnostic.json'), JSON.stringify({ result, trace }, null, 2));
      const rendered = [...result.d.matchAll(/[ML](-?[\d.]+),(-?[\d.]+)/g)].map(([, x, y]) => ({ x: +x, y: +y }));
      assert.equal(rendered.length, corners.length, `rendered path lost nodes: ${result.d}`);
      // A smart-road carriageway is offset from its editable centreline, so
      // comparing raw coordinates confuses that expected offset with a lost
      // vertex. Check the actual four horizontal/vertical legs instead: a
      // collapsed level-of-detail path would only have its first and last
      // leg, while an offset carriageway keeps every corner.
      const horizontal = [];
      for (let index = 1; index < rendered.length; index++) {
        const a = rendered[index - 1],
          b = rendered[index];
        horizontal.push(Math.abs(b.x - a.x) > Math.abs(b.y - a.y));
      }
      assert.deepEqual(horizontal, [true, false, true, false], `zoomed path lost a corner: ${result.d}`);
      const featureIds = new Set(result.paths.map((item) => item.id));
      assert.equal(featureIds.size, 1, 'the UI must finish one line object, not a preview or duplicate');
      assert.deepEqual(errors, []);
      await fs.writeFile(path.join(output, 'path-rendering.png'), (await wc.capturePage()).toPNG());
      await fs.writeFile(path.join(output, 'result.json'), JSON.stringify(result, null, 2));
      console.log('PASS desktop multi-corner path rendering', output);
      clearTimeout(timer);
      app.exit(0);
    } catch (error) {
      await fs.mkdir(output, { recursive: true });
      await fs.writeFile(path.join(output, 'failure.png'), (await wc.capturePage()).toPNG());
      console.error(error.stack, errors, output);
      clearTimeout(timer);
      app.exit(1);
    }
  });
});

require("../../electron/main.cjs");
