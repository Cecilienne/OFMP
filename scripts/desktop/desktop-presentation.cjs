const projectRoot = require("../helpers/project-root.cjs");
const { app, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const output = path.join(projectRoot, "scripts", '../.desktop-test/presentation-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path.join(output, 'fixture.ofmp')] });
dialog.showSaveDialog = async () => ({ canceled: false, filePath: path.join(output, 'saved.ofmp') });
const timer = setTimeout(() => app.exit(1), 60000);
app.on('browser-window-created', (_, win) => {
  const errors = [];
  win.webContents.on('console-message', (_, level, message) => {
    if (level >= 3) errors.push(message);
  });
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents;
    if (!process.argv.includes('--capture')) win.hide();
    wc.setBackgroundThrottling(false);
    const capture = async (name) => {
      if (win.isVisible()) await fs.writeFile(path.join(output, name), (await wc.capturePage()).toPNG());
    };
    const js = (code) => wc.executeJavaScript(code);
    const wait = (ms = 100) => new Promise((resolve) => setTimeout(resolve, ms));
    const key = async (keyCode) => {
      wc.sendInputEvent({ type: 'keyDown', keyCode });
      wc.sendInputEvent({ type: 'keyUp', keyCode });
      await wait();
    };
    const pointEvent = async (type, x, y) => {
      const q = await js(
        `(()=>{const p=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return {x:Math.round(p.x),y:Math.round(p.y)};})()`,
      );
      wc.sendInputEvent({
        type: { pointermove: 'mouseMove', pointerdown: 'mouseDown', pointerup: 'mouseUp' }[type],
        ...q,
        button: 'left',
        clickCount: 1,
      });
      await wait();
    };
    try {
      await fs.mkdir(output, { recursive: true });
      const fixture = await js(`(async()=>{
        const m=await import('./src/editor/model/model.js');const p=m.createProject();p.extent={width:800,height:650};
        p.extensions.display={lodEnabled:false};
        m.addFeature(p,'street',[{x:0,y:250},{x:300,y:250}],{name:'Side',style:{widthM:120}});
        m.addFeature(p,'secondary',[{x:300,y:600},{x:300,y:250},{x:730,y:0}],{name:'Main',style:{widthM:100}});
        ['traffic_signals','crossing','bus_stop','pharmacy','bench'].forEach((id,i)=>m.addFeature(p,id,[{x:450+i*60,y:500}]));
        return JSON.stringify(p);
      })()`);
      await fs.writeFile(path.join(output, 'fixture.ofmp'), fixture);
      await js("document.getElementById('open').click()");
      await wait(400);
      const groups = await js(
        "[...document.querySelectorAll('.layer-group > span:first-child')].map(e=>e.childNodes[0].textContent.trim())",
      );
      assert.deepEqual(groups, [
        '地名',
        '道路',
        '交通路线',
        '水系',
        '建筑',
        '用地',
        '设施',
        '自定义',
        'SVG',
        '特殊线条',
      ]);
      await js(
        "document.getElementById('grid').checked=true;document.getElementById('grid').dispatchEvent(new Event('change'))",
      );
      assert.equal(await js("document.querySelectorAll('[data-grid] pattern').length"), 2);
      await capture('junction-and-grid.png');

      await pointEvent('pointermove', 450, 350);
      await key('r');
      await key('7');
      assert.equal(await js("document.querySelectorAll('.layer-picker > .picker-row').length"), 7);
      assert.equal(await js("document.querySelectorAll('.picker-peek').length"), 2);
      assert.equal(
        await js("getComputedStyle(document.querySelector('.layer-picker > .picker-row')).maskImage"),
        'none',
      );
      assert.ok(await js("!!document.querySelector('.snap-indicator')"));
      await pointEvent('pointermove', 302, 400);
      const snap = await js(
        "(()=>{const e=document.querySelector('.snap-indicator');return {x:+e.getAttribute('cx'),y:+e.getAttribute('cy')};})()",
      );
      assert.ok(Math.abs(snap.x - 300) < 0.01, 'chooser preview snaps onto the nearby road');
      wc.sendInputEvent({ type: 'keyDown', keyCode: 'Control' });
      await wait();
      assert.equal(await js("!!document.querySelector('.snap-indicator')"), false, 'temporary unsnap hides preview');
      wc.sendInputEvent({ type: 'keyUp', keyCode: 'Control' });
      await wait();
      assert.equal(await js("!!document.querySelector('.snap-indicator')"), true);
      await capture('picker-snap.png');
      await key('Escape');
      assert.equal(await js("!!document.querySelector('.snap-indicator')"), false);

      // Regression: opening the chooser against the viewport edge must flip
      // as one contiguous stack.  The old implementation left fractional
      // gaps between the clipped neighbour rows after the flip.
      await pointEvent('pointermove', 500, 790);
      await key('r');
      await wait(120);
      const edgePicker = await js(`(()=>{
        const p=document.querySelector('.layer-picker');
        const rows=[...p.querySelectorAll('.picker-row')].map(e=>{const r=e.getBoundingClientRect();return {top:r.top,bottom:r.bottom,height:r.height};});
        rows.sort((a,b)=>a.top-b.top);
        const gaps=rows.slice(1).map((r,i)=>r.top-rows[i].bottom);
        return {viewport:innerHeight,pointerY:790,top:p.getBoundingClientRect().top,bottom:p.getBoundingClientRect().bottom,rows,gaps};
      })()`);
      assert.ok(edgePicker.top < edgePicker.pointerY, 'edge chooser should open above the pointer');
      assert.ok(edgePicker.gaps.every((gap) => gap <= 1), `edge chooser rows have gaps: ${JSON.stringify(edgePicker)}`);
      await key('Escape');
      await pointEvent('pointerdown', 300, 450);
      await pointEvent('pointerup', 300, 450);
      await js(
        "(()=>{const e=document.querySelector('[data-property=driving_side]');e.value='left';e.dispatchEvent(new Event('change'));document.getElementById('save').click();})()",
      );
      await wait(500);
      const saved = JSON.parse(await fs.readFile(path.join(output, 'saved.ofmp'), 'utf8'));
      assert.equal(saved.features.find((f) => f.name === 'Main').properties.driving_side, 'left');
      assert.equal(saved.extensions.drawingDefaults.driving_side, 'left');
      assert.equal(saved.features.find((f) => f.name === 'Side').properties.driving_side, '');
      await js("[...document.querySelectorAll('.menu-bar button')].find(e=>e.textContent==='文件').click()");
      assert.equal(
        await js("getComputedStyle(document.querySelector('.popup-menu')).backgroundColor"),
        'rgb(34, 44, 50)',
      );
      await js(
        "[...document.querySelectorAll('.popup-menu button')].find(e=>e.textContent.includes('项目设置')).click()",
      );
      assert.equal(
        await js("getComputedStyle(document.querySelector('dialog[open]')).backgroundColor"),
        'rgb(34, 44, 50)',
      );
      await capture('settings-dark.png');
      await key('Escape');

      const raster = await js(`(async()=>{
        const r=await import('./src/editor/render/render.js'), p=JSON.parse(${JSON.stringify(fixture)});
        p.features.forEach(f=>f.properties.oneway='');
        const svg=r.exportSVG(p,800);const image=new Image();image.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);await image.decode();
        const canvas=document.createElement('canvas');canvas.width=800;canvas.height=650;const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);
        const colors=[[290,220],[325,200],[300,250],[275,275]].map(([x,y])=>[...ctx.getImageData(x,y,1,1).data]);
        const icons=[450,510,570,630,690].map(x=>[...ctx.getImageData(x-8,492,16,16).data].filter((v,i)=>i%4===0&&v<180).length);
        return {png:canvas.toDataURL(),colors,icons};
      })()`);
      for (const color of raster.colors) assert.deepEqual(color, [245, 231, 163, 255]);
      for (const pixels of raster.icons) assert.ok(pixels > 10, 'exported facility icon has visible pixels');
      await fs.writeFile(path.join(output, 'junction.png'), Buffer.from(raster.png.split(',')[1], 'base64'));
      assert.deepEqual(errors, []);
      console.log(
        'PASS: group ordering, two grid levels, readable picker with neighbouring peeks, snap preview, driving-side property memory, dark menus/settings, junction pixels and offline facility icons',
      );
      console.log(output);
      clearTimeout(timer);
      app.exit(0);
    } catch (error) {
      console.error(error.stack, errors, output);
      clearTimeout(timer);
      app.exit(1);
    }
  });
});
require("../../electron/main.cjs");
