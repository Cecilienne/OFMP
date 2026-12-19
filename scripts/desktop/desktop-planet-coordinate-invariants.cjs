const { selectPlanetProjection } = require('../helpers/desktop-planet-controls.cjs');
const { app } = require('electron'),
  path = require('node:path'),
  fs = require('node:fs/promises'),
  assert = require('node:assert/strict');
const root = require('../helpers/project-root.cjs'),
  { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const output = path.join(root, '.desktop-test', 'planet-coordinate-invariants-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timeout = setTimeout(() => app.exit(2), 150000);
app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents,
      input = await createNativeInput(wc),
      run = (code) => wc.executeJavaScript(code),
      wait = (ms = 200) => new Promise((r) => setTimeout(r, ms)),
      results = [];
    const button = async (selector) => {
      const q = await run(
        `(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
      );
      await input.click(q);
      await wait();
    };
    const ready = async (globe) => {
      for (let i = 0; i < 100; i++) {
        if (
          await run(
            globe
              ? `!!window.coordinateTestGlobe?.mesh?.material?.map`
              : `!!document.querySelector('.planet-vector-overlay[aria-label="星球只读地图预览"]')?.getAttribute('src')`,
          )
        ) {
          await wait(300);
          return;
        }
        await wait(100);
      }
      throw Error('preview not ready');
    };
    const check = async (name, fn) => {
      try {
        const observation = await fn();
        results.push({ name, pass: true, observation });
      } catch (e) {
        results.push({ name, pass: false, error: e.stack });
        await fs.writeFile(path.join(output, name + '-failure.png'), (await wc.capturePage()).toPNG());
      }
    };
    const anchor = async (geo, globe) =>
      run(
        `(async()=>{const geo=${JSON.stringify(geo)};if(${globe}){const g=window.coordinateTestGlobe,{Vector3}=await import('./assets/vendor/three/three.module.js');const rad=Math.PI/180,e2=g.planet.flattening*(2-g.planet.flattening),n=1/Math.sqrt(1-e2*Math.sin(geo.latitude*rad)**2),p=new Vector3(n*Math.cos(geo.latitude*rad)*Math.sin(geo.longitude*rad),n*(1-e2)*Math.sin(geo.latitude*rad),n*Math.cos(geo.latitude*rad)*Math.cos(geo.longitude*rad)).applyMatrix4(g.group.matrixWorld).project(g.camera),r=g.renderer.domElement.getBoundingClientRect();return{x:r.x+(p.x+1)*r.width/2,y:r.y+(1-p.y)*r.height/2}}const{projectCoordinate}=await import('./src/planet/coordinates.js'),p=projectCoordinate(geo.longitude,geo.latitude,fixture.extensions.planet),v=document.querySelector('.planet-globe').__planetViewportProbe(),r=document.getElementById('map').getBoundingClientRect();return{x:r.x+(p.x-v.x)/v.w*r.width,y:r.y+(p.y-v.y)/v.h*r.height}})()`,
      );
    const sample = async (name, geo, globe) => {
      const q = await anchor(geo, globe);
      assert.ok(q.x > 350 && q.x < 1500 && q.y > 180 && q.y < 940, JSON.stringify(q));
      await fs.writeFile(
        path.join(output, name + '-state.json'),
        JSON.stringify(
          await run(
            `(async()=>{const el=document.querySelector('.planet-vector-overlay[aria-label="星球只读地图预览"]'), map=document.getElementById('map'),rect=el.getBoundingClientRect(),m=map.getScreenCTM();return{probe:document.querySelector('.planet-globe').__planetViewportProbe(),fixture:fixture.extensions.planet,rect:rect.toJSON(),matrix:{a:m.a,b:m.b,c:m.c,d:m.d,e:m.e,f:m.f},viewBox:map.getAttribute('viewBox'),image:el.outerHTML,svg:el.getAttribute('src')?await(await fetch(el.getAttribute('src'))).text():''}})()`,
          ),
          null,
          2,
        ),
      );
      await input.move({ x: q.x - 6, y: q.y + 6 });
      await wait(30);
      await input.move(q);
      await wait();
      const rect = { x: Math.floor(q.x - 20), y: Math.floor(q.y - 20), width: 40, height: 40 },
        shot = await wc.capturePage(rect),
        size = shot.getSize(),
        pixels = shot.toBitmap();
      let count = 0,
        sx = 0,
        sy = 0;
      const mask = new Set();
      for (let y = 0; y < size.height; y++)
        for (let x = 0; x < size.width; x++) {
          const i = (y * size.width + x) * 4,
            b = pixels[i],
            g = pixels[i + 1],
            r = pixels[i + 2];
          if (r > 170 && b > 170 && g < 120) {
            count++;
            sx += x;
            sy += y;
            mask.add(y * size.width + x);
          }
        }
      await fs.writeFile(path.join(output, name + '.png'), shot.toPNG());
      assert.ok(
        count > 5,
        'the actual marker pixels are missing at its geographic position ' + JSON.stringify({ q, count, globe }),
      );
      let rowHoles = 0;
      for (let y = 0; y < size.height; y++) {
        const xs = [...mask].filter((n) => Math.floor(n / size.width) === y).map((n) => n % size.width);
        if (xs.length > 4) rowHoles += Math.max(...xs) - Math.min(...xs) + 1 - xs.length;
      }
      assert.ok(
        rowHoles / count < 0.02,
        'triangle holes remain inside the marker ' + JSON.stringify({ count, rowHoles }),
      );
      let largest = 0;
      while (mask.size) {
        const queue = [mask.values().next().value];
        mask.delete(queue[0]);
        for (let at = 0; at < queue.length; at++) {
          const n = queue[at],
            x = n % size.width,
            y = Math.floor(n / size.width);
          for (let dy = -1; dy <= 1; dy++)
            for (let dx = -1; dx <= 1; dx++) {
              if (x + dx < 0 || x + dx >= size.width || y + dy < 0 || y + dy >= size.height) continue;
              const key = (y + dy) * size.width + x + dx;
              if (mask.delete(key)) queue.push(key);
            }
        }
        largest = Math.max(largest, queue.length);
      }
      assert.ok(
        largest / count > 0.93,
        'marker is fragmented by the globe surface ' + JSON.stringify({ count, largest }),
      );
      const dx = (sx / count / size.width - 0.5) * 40,
        dy = (sy / count / size.height - 0.5) * 40;
      assert.ok(Math.hypot(dx, dy) < 3.5, JSON.stringify({ q, count, dx, dy, globe }));
      const label = await run(`document.getElementById('position').textContent`),
        values = label.match(/经度\s*([-\d.]+)°.*纬度\s*([-\d.]+)°/);
      assert.ok(values, label);
      const reported = await anchor({ longitude: Number(values[1]), latitude: Number(values[2]) }, globe);
      const precision = await anchor(
        { longitude: Number(values[1]) + 0.00005, latitude: Number(values[2]) + 0.00005 },
        globe,
      );
      const tolerance = 0.08 + Math.hypot(precision.x - reported.x, precision.y - reported.y);
      assert.ok(
        Math.hypot(reported.x - Math.round(q.x), reported.y - Math.round(q.y)) < tolerance,
        'status coordinate does not map back to the pointer ' + JSON.stringify({ q, reported, label }),
      );
      const detail = await wc.capturePage({
        x: Math.floor(q.x - 80),
        y: Math.floor(q.y - 80),
        width: 160,
        height: 160,
      });
      await fs.writeFile(path.join(output, name + '-detail.png'), detail.toPNG());
      return { q, count, dx, dy, label };
    };
    try {
      await fs.mkdir(output, { recursive: true });
      win.setSize(1600, 1050);
      wc.focus();
      await wait(600);
      await run(
        `(async()=>{const{GlobeView}=await import('./src/planet/globe.js');const original=GlobeView.prototype.render;GlobeView.prototype.render=function(...args){window.coordinateTestGlobe=this;return original.apply(this,args)};const{createPlanet}=await import('./src/planet/project.js'),{projectCoordinate}=await import('./src/planet/coordinates.js'),{addFeature}=await import('./src/editor/model/model.js'),{archivePlanetEdits}=await import('./src/planet/atlas.js');const p=createPlanet();p.extensions.planet.view='map';p.extensions.planet.graticule=false;p.extensions.display.lodEnabled=false;for(const [longitude,latitude]of [[0,0],[30,70],[-40,-70],[150,-40]]){const q=projectCoordinate(longitude,latitude,p.extensions.planet),f=addFeature(p,'custom_point',[q],{style:{color:'#ff00ff',iconMode:'dot',iconSizePx:18}});p.nodes[f.nodes[0]].geographic={longitude,latitude,...q};}archivePlanetEdits(p);window.fixture=p;await window.__ofmpLoadProjectForTest(p);})()`,
      );
      for (const [projection, geo] of [
        ['mercator', { longitude: 0, latitude: 0 }],
        ['north', { longitude: 30, latitude: 70 }],
        ['south', { longitude: -40, latitude: -70 }],
      ]) {
        await button('#planetProjection');
        await input.key('Home');
        for (let i = 0; i < ['mercator', 'north', 'south'].indexOf(projection); i++) await input.key('ArrowDown');
        await input.key('Enter');
        await ready(false);
        await check(projection + '-initial', () => sample(projection + '-initial', geo, false));
        const center = await run(
          `(()=>{const r=document.getElementById('map').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
        );
        await input.wheel(center, -100);
        await wait(650);
        await ready(false);
        await input.drag(center, { x: center.x + 55, y: center.y + 25 }, { button: 'middle', steps: 12 });
        await wait(650);
        await ready(false);
        await check(projection + '-pan-zoom', () => sample(projection + '-pan-zoom', geo, false));
      }
      await selectPlanetProjection(run, 'globe');
      await ready(true);
      await wait(800);
      await check('globe-initial', () => sample('globe-initial', { longitude: 150, latitude: -40 }, true));
      const center = await run(
        `(()=>{const r=document.querySelector('.planet-globe canvas').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
      );
      await input.wheel(center, -100);
      await wait(250);
      await input.drag(center, { x: center.x + 30, y: center.y - 10 }, { button: 'middle', steps: 12 });
      await wait(850);
      await check('globe-rotate-zoom', () => sample('globe-rotate-zoom', { longitude: 150, latitude: -40 }, true));
      for (const [name, geo] of [
        ['north', { longitude: 30, latitude: 70 }],
        ['south', { longitude: -40, latitude: -70 }],
      ]) {
        await run(
          `(async()=>{fixture.id=crypto.randomUUID();fixture.extensions.planet.view='globe';fixture.extensions.planet.longitude=${geo.longitude};fixture.extensions.planet.latitude=${geo.latitude};fixture.extensions.planet.zoom=1;await window.__ofmpLoadProjectForTest(fixture)})()`,
        );
        await ready(true);
        await wait(1500);
        await check('globe-' + name + '-cap', () => sample('globe-' + name + '-cap', geo, true));
      }
      await check('high-zoom-polar-clip', async () => {
        const pixels = await run(
          `(async()=>{const{createProject,addFeature}=await import('./src/editor/model/model.js'),{planetVectorSVG}=await import('./src/planet/vector-preview.js');const p=createProject();p.extent={width:100,height:100};p.extensions.display={lodEnabled:false};for(const y of [-25,25])addFeature(p,'custom_point',[{x:50,y}],{style:{color:'#ff00ff',iconMode:'dot',iconSizePx:18}});const image=new Image();image.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(planetVectorSVG(p,{scale:10,width:1000,height:1000,viewBox:{x:0,y:-50,w:100,h:100},clipCircle:{x:0,y:20000000,r:20000000},labels:false,background:false}));await image.decode();const c=document.createElement('canvas');c.width=c.height=1000;const ctx=c.getContext('2d');ctx.drawImage(image,0,0);return{outside:Array.from(ctx.getImageData(500,250,1,1).data),inside:Array.from(ctx.getImageData(500,750,1,1).data)}})()`,
        );
        assert.ok(pixels.inside[3] > 200, JSON.stringify(pixels));
        assert.equal(pixels.outside[3], 0, JSON.stringify(pixels));
        return pixels;
      });
      await run(
        `(async()=>{fixture.id=crypto.randomUUID();fixture.extensions.planet.view='map';fixture.extensions.planet.editorProjection='mercator';await window.__ofmpLoadProjectForTest(fixture)})()`,
      );
      await ready(false);
      for (let i = 0; i < 90; i++) {
        await input.wheel(await anchor({ longitude: 0, latitude: 0 }, false), -100);
        await wait(25);
      }
      await wait(800);
      await ready(false);
      await check('high-zoom-mercator-marker', () =>
        sample('high-zoom-mercator-marker', { longitude: 0, latitude: 0 }, false),
      );
      await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2));
      console.log(JSON.stringify({ output, results }));
      clearTimeout(timeout);
      app.exit(results.some((r) => !r.pass) ? 1 : 0);
    } catch (e) {
      console.error(e.stack);
      clearTimeout(timeout);
      app.exit(1);
    }
  }),
);
require('../../electron/main.cjs');
