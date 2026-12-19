const { app } = require('electron');
const fs = require('node:fs/promises'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const root = require('../helpers/project-root.cjs'),
  { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const output = path.join(root, '.desktop-test', 'misc-visual-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const stop = setTimeout(() => app.exit(2), 240000);
app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents,
      results = [];
    wc.on('console-message', (event) => {
      if (event.level === 'error' || event.level >= 3) console.error('Renderer:', event.message);
    });
    try {
      await fs.mkdir(output, { recursive: true });
      win.setSize(1500, 1000);
      wc.focus();
      const input = await createNativeInput(wc),
        run = (code) => wc.executeJavaScript(code),
        wait = (ms = 200) => new Promise((r) => setTimeout(r, ms));
      const rect = (selector) =>
        run(
          `(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:Math.floor(r.x),y:Math.floor(r.y),width:Math.ceil(r.width),height:Math.ceil(r.height)}})()`,
        );
      const click = async (selector) => {
        const r = await rect(selector);
        assert.ok(r.width && r.height, selector);
        await input.click({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
        await wait();
      };
      const text = async (selector, value) => {
        const r = await run(
          `(()=>{const e=[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.textContent.trim()===${JSON.stringify(value)});if(!e)throw Error('Missing '+${JSON.stringify(value)});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
        );
        await input.click(r);
        await wait();
      };
      const shot = async (name, selector) => {
        await run('document.fonts.ready');
        await wait(200);
        await fs.writeFile(
          path.join(output, name + '.png'),
          (await wc.capturePage(await rect(selector))).toPNG(),
        );
      };
      const world = async (x, y) =>
        run(
          `(()=>{const q=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:q.x,y:q.y}})()`,
        );
      await wait(500);
      if (!process.env.OFMP_VISUAL_FILTER || process.env.OFMP_VISUAL_FILTER === 'style') {
        const source = JSON.parse(await fs.readFile('C:/Users/18169/Downloads/玭城2.ofmp', 'utf8'));
        await run(`window.visualProject=${JSON.stringify(source)};__ofmpLoadProjectForTest(visualProject)`);
        await wait(500);
        for (const [id, title] of [
          ['gray', '使用灰色样式'],
          ['dark', '使用暗黑样式'],
        ]) {
          await text('.menu-bar > button', '样式');
          await text('.popup-menu button', title);
          await wait(400);
          // Native wheel zooms around the dense city centre in the real archive.
          for (const zoom of [15, 16, 18]) {
            let current = await run(
              `parseFloat(document.getElementById('zoomLabel').textContent.replace('Z',''))`,
            );
            for (let n = 0; n < 30 && Math.abs(zoom - current) > 0.05; n++) {
              await click(zoom > current ? '#zoomIn' : '#zoomOut');
              current = await run(
                `parseFloat(document.getElementById('zoomLabel').textContent.replace('Z',''))`,
              );
            }
            assert.ok(
              Math.abs(zoom - current) < 0.05,
              'actual zoom must match the screenshot name: ' + current,
            );
            await shot(id + '-real-project-z' + zoom, '#map');
            const labels = await run(
              `Array.from(document.querySelectorAll('#scene [data-label]')).map(e=>({fill:getComputedStyle(e).fill,stroke:getComputedStyle(e).stroke,strokeWidth:getComputedStyle(e).strokeWidth})).filter(l=>l.fill!=='none')`,
            );
            assert.ok(labels.length > 10, 'real archive must render names at ' + zoom);
            const roadText=await run(`(async()=>{const{category}=await import('./src/editor/model/model.js');const names=new Set(visualProject.features.filter(f=>category(f.category)?.group==='路网').map(f=>f.name).filter(Boolean));return Array.from(document.querySelectorAll('#scene text[data-label]')).filter(e=>names.has(e.textContent)).map(e=>{const s=getComputedStyle(e),r=e.getBoundingClientRect();return{name:e.textContent,fill:s.fill,stroke:s.stroke,rect:{x:Math.floor(r.x)-5,y:Math.floor(r.y)-5,width:Math.ceil(r.width)+10,height:Math.ceil(r.height)+10}}})})()`);
            assert.ok(roadText.length>0,'real screen must contain road names');
            if(id==='dark')for(const text of roadText){assert.equal(text.fill,'rgb(229, 233, 239)',text.name+' light fill');assert.equal(text.stroke,'rgb(40, 44, 51)',text.name+' dark halo')}
            const mapRect=await rect('#map'),crop=roadText.find(t=>t.rect.x>mapRect.x+20&&t.rect.y>mapRect.y+20&&t.rect.x+t.rect.width<mapRect.x+mapRect.width&&t.rect.y+t.rect.height<mapRect.y+mapRect.height);
            if(crop)await fs.writeFile(path.join(output,id+'-z'+zoom+'-road-text.png'),(await wc.capturePage(crop.rect)).toPNG());
            results.push({
              name: id + '-z' + zoom,
              labels: labels.length,
              roadText:roadText.map(({rect,...paint})=>paint),
              background: await run('visualProject.extensions.styleTheme.background'),
            });
          }
        }
        await run(
          `(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js');const p=createProject();p.extent={width:1000,height:800};p.extensions.display.recentColors=Array.from({length:30},(_,i)=>"#"+((0x335577+i*782931)&0xffffff).toString(16).padStart(6,"0"));addFeature(p,'custom_point',[{x:500,y:400}],{name:'样式示例',style:{color:'#2c91b5',iconSizePx:20}});await __ofmpLoadProjectForTest(p)})()`,
        );
        await input.click(await world(500, 400));
        await wait();
        for (const width of [240, 300, 500]) {
          const r = await rect('.sidebar-resizer.right'),
            current = (await rect('.inspector')).width;
          await input.drag(
            { x: r.x + r.width / 2, y: r.y + r.height / 2 },
            { x: r.x + r.width / 2 + current - width, y: r.y + r.height / 2 },
            { steps: 12 },
          );
          await wait();
          const metrics = await run(
            `Array.from(document.querySelectorAll('#resetStyle,#saveObjectLayer')).map(e=>({height:e.getBoundingClientRect().height,width:e.getBoundingClientRect().width,radius:getComputedStyle(e).borderRadius,right:e.getBoundingClientRect().right}))`,
          );
          assert.ok(metrics.length === 2 && Math.abs(metrics[0].width - metrics[1].width) < 1);
          assert.equal(metrics[0].height, metrics[1].height);
          assert.equal(metrics[0].radius, metrics[1].radius);
          await shot('custom-actions-width-' + width, '.inspector');
          results.push({ name: 'sidebar-' + width, metrics });
        }
        await click('#saveObjectLayer');
        await shot('save-layer-dialog', '#saveCustomLayer');
        await input.key('Escape');
        await click('#resetStyle');
        await shot('object-style-dialog', '#objectStyle');
        await input.key('Escape');
      }
      if (!process.env.OFMP_VISUAL_FILTER || process.env.OFMP_VISUAL_FILTER === 'grid') {
        await run(
          `(async()=>{const{GlobeView}=await import('./src/planet/globe.js');const render=GlobeView.prototype.render;GlobeView.prototype.render=function(...args){window.visualGlobe=this;return render.apply(this,args)}})()`,
        );
        for (const projection of ['mercator', 'north', 'south'])
          for (const width of [40000000, 1000000, 10000]) {
            await run(
              `(async()=>{const{createPlanet}=await import('./src/planet/project.js'),{projectCoordinate}=await import('./src/planet/coordinates.js');const p=createPlanet({editorProjection:${JSON.stringify(projection)}});p.extensions.planet.view='map';const q=projectCoordinate(30,${projection === 'south' ? -70 : 70},p.extensions.planet);p.extensions.planet.viewport={x:q.x-${width}/2,y:q.y-${width}/3,w:${width},h:${width}*2/3,projection:${JSON.stringify(projection)}};await __ofmpLoadProjectForTest(p)})()`,
            );
            await wait(600);
            const metrics = await run(
              `(()=>{const e=document.querySelector('.planet-coordinate-overlay');const c=e.getContext('2d').getImageData(0,0,e.width,e.height).data;let pixels=0;for(let i=3;i<c.length;i+=4)if(c[i]>0)pixels++;return{lines:Number(e.dataset.gridLines),labels:Number(e.dataset.gridLabels),pixels}})()`,
            );
            assert.ok(metrics.lines >= 4 && metrics.lines <= 40, JSON.stringify(metrics));
            assert.ok(metrics.labels > 0 && metrics.pixels > 100);
            await shot(projection + '-grid-' + width, '#viewport');
            results.push({ name: projection + '-' + width, ...metrics });
          }
        for (const zoom of [1, 4, 32, 512]) {
          await run(
            `(async()=>{const{createPlanet}=await import('./src/planet/project.js');const p=createPlanet();Object.assign(p.extensions.planet,{view:'globe',longitude:30,latitude:50,zoom:${zoom}});await __ofmpLoadProjectForTest(p)})()`,
          );
          await wait(700);
          const metrics = await run(
            `({zoom:visualGlobe.zoom,lines:visualGlobe.zoom>3?visualGlobe.localGrid.children.length:visualGlobe.grid.children.length,labels:visualGlobe.labelData.length})`,
          );
          assert.ok(metrics.lines >= 4 && metrics.lines <= 40, JSON.stringify(metrics));
          await shot('globe-grid-' + zoom, '#viewport');
          results.push({ name: 'globe-' + zoom, ...metrics });
        }
      }
      await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2));
      console.log(JSON.stringify({ output, results }));
      clearTimeout(stop);
      app.exit(0);
    } catch (error) {
      console.error(error.stack);
      await fs.writeFile(path.join(output, 'failure.png'), (await wc.capturePage()).toPNG());
      console.log(output);
      clearTimeout(stop);
      app.exit(1);
    }
  }),
);
require('../../electron/main.cjs');
