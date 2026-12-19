const { app } = require('electron'),
  fs = require('node:fs/promises'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const root = require('../helpers/project-root.cjs'),
  { createNativeInput } = require('../helpers/desktop-native-input.cjs');
const appRoot = process.env.OFMP_TEST_APP_ROOT || root;
const output = path.join(root, '.desktop-test', 'fill-parcel-seams-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timeout = setTimeout(() => app.exit(2), 180000);
app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents;
    if (!wc.getURL().endsWith('/index.html')) return;
    const run = (s) => wc.executeJavaScript(s),
      wait = (ms) => new Promise((r) => setTimeout(r, ms)),
      input = await createNativeInput(wc);
    const until = async (s) => {
      for (let i = 0; i < 600; i++) {
        if (await run(s)) return;
        await wait(100);
      }
      throw Error(s);
    };
    const at = (x, y) =>
      run(
        `(()=>{const q=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:q.x,y:q.y}})()`,
      );
    const click = async (selector) =>
      input.click(
        await run(
          `(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
        ),
      );
    const shot = async (name) => {
      await wait(100);
      await fs.writeFile(path.join(output, name + '.png'), (await wc.capturePage()).toPNG());
    };
    const focus = async (x, y, scale) => {
      const c = await run(
        "(()=>{const r=document.getElementById('map').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()",
      );
      for (let i = 0; i < 50; i++) {
        const q = await at(x, y),
          dx = c.x - q.x,
          dy = c.y - q.y;
        if (Math.hypot(dx, dy) < 3) break;
        const f = Math.min(1, 180 / Math.max(Math.abs(dx), Math.abs(dy)));
        await input.drag(c, { x: c.x + dx * f, y: c.y + dy * f }, { button: 'middle', steps: 4 });
      }
      // Centre first: wheel events over an offscreen world point are not canvas
      // input. Keep the zoom anchor inside the real viewport throughout.
      for (let i = 0; i < 50; i++) {
        const a = await run("document.getElementById('map').getScreenCTM().a");
        if (a >= scale * 0.9 && a <= scale * 1.1) break;
        await input.wheel(c, a < scale ? -100 : 100);
        await wait(100);
      }
      await wait(400);
    };
    try {
      await fs.mkdir(output, { recursive: true });
      win.setSize(1600, 1050);
      win.setIgnoreMouseEvents(true);
      wc.focus();
      wc.setBackgroundThrottling(false);
      await until("typeof __ofmpLoadProjectForTest==='function'");
      const p = JSON.parse(
        await fs.readFile(
          process.env.OFMP_FILL_REGRESSION_PROJECT || path.join(root, '.desktop-test/fill-nov19-source.ofmp'),
          'utf8',
        ),
      );
      p.extensions.smartFill.mode = 'land';
      p.extensions.smartFill.landLayer = 'park';
      p.extensions.smartFill.land.excludeLand = false;
      p.extensions.smartFill.building.excludeLand = false;
      p.extensions.smartFill.building.buildingMode = 'block';
      if (p.extensions.smartFill.building.modeSettings?.block)
        p.extensions.smartFill.building.modeSettings.block.excludeLand = false;
      await run(`__ofmpLoadProjectForTest(${JSON.stringify(p)})`);
      await wait(500);
      const center = await run(
        "(()=>{const r=document.getElementById('map').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()",
      );
      const target = { x: 20530, y: 9670 };
      for (let i = 0; i < 40; i++) {
        const q = await at(target.x, target.y),
          dx = center.x - q.x,
          dy = center.y - q.y;
        if (Math.hypot(dx, dy) < 4) break;
        const ratio = Math.min(1, 180 / Math.max(Math.abs(dx), Math.abs(dy)));
        await input.drag(
          center,
          { x: center.x + dx * ratio, y: center.y + dy * ratio },
          { button: 'middle', steps: 4 },
        );
      }
      for (let i = 0; i < 40; i++) {
        if (await run("document.getElementById('map').getScreenCTM().a>=1.5")) break;
        await input.wheel(await at(target.x, target.y), -100);
        await wait(100);
      }
      await click('#fillTool');
      await until("!!document.querySelector('[data-fill-type=land]')");
      await click('[data-fill-type=land]');
      await input.move(await at(20550, 9800));
      await until("!!document.querySelector('[data-fill-preview=land]')");
      await shot('preview');
      const preview = await run("document.querySelector('[data-fill-preview=land]').getAttribute('d')");
      const baseline = await run('__ofmpInputDebug().featureCount');
      await input.click(await at(20550, 9800));
      await until(`__ofmpInputDebug().featureCount>${baseline}`);
      await input.move(await at(21100, 10000));
      await input.key('Escape');
      await wait(300);
      await shot('committed');
      const result = await run("__ofmpInputDebug().featureNodes.filter(f=>f.category==='park').at(-1)");
      assert.ok(result?.points?.length);
      await focus(20560, 9750, 1.5);
      await shot('whole-region');
      await focus(20612, 9606, 6);
      await shot('north-road-contact');
      await focus(20610, 9890, 6);
      await shot('south-road-junction');
      const fixture = JSON.parse(
        await fs.readFile(path.join(root, 'tests/fixtures/fill/nov19-haiba-road-parcel.json'), 'utf8'),
      );
      const audit = await run(`(async()=>{
   const {regionalIndex}=await import('./src/editor/fill/regional-index.js');
   const {fillOptions,majorRoads}=await import('./src/editor/fill/options.js');
   const {polygon,clip,area,lineBuffer,offset}=await import('./src/editor/fill/geometry.js');
   const snapshot=${JSON.stringify(fixture)},ring=${JSON.stringify(result.points)},banks=[];
   const preview=${JSON.stringify(preview)},previewRings=[...preview.matchAll(/M([^Z]+)Z/g)].map(match=>{
    const values=match[1].match(/[-+]?(?:[0-9]*[.])?[0-9]+(?:e[-+]?[0-9]+)?/gi).map(Number);
    return Array.from({length:values.length/2},(_,i)=>({x:values[i*2],y:values[i*2+1]}));
   });
   for(const contour of [ring,...previewRings]) {
   const edges=contour.map((a,i)=>({a,b:contour[(i+1)%contour.length]}));
   for(let i=0;i<edges.length;i++)for(let j=i+2;j<edges.length;j++){
    const {a,b}=edges[i],{a:c,b:d}=edges[j],dx=b.x-a.x,dy=b.y-a.y,ex=d.x-c.x,ey=d.y-c.y,l=Math.hypot(dx,dy),m=Math.hypot(ex,ey);
    if(Math.min(l,m)<.05||dx*ex+dy*ey>-.99*l*m)continue;
    const width=Math.max(Math.abs(dx*(c.y-a.y)-dy*(c.x-a.x)),Math.abs(dx*(d.y-a.y)-dy*(d.x-a.x)))/l;
    const t=[c,d].map(q=>((q.x-a.x)*dx+(q.y-a.y)*dy)/l),overlap=Math.min(l,Math.max(...t))-Math.max(0,Math.min(...t));
    if(width<=.01&&overlap>=.1)banks.push({a,b,c,d,width,overlap});
   }
   }
   const options=fillOptions(${JSON.stringify(p.extensions.smartFill.land)}),index=regionalIndex(snapshot,options,'land',{x:20550,y:9800});
   const masks=index.roadSegments.items.filter(s=>['road','path'].includes(s.road.role)&&(!options.ignoreLowRoads||majorRoads.has(s.road.category)))
    .flatMap(s=>offset(lineBuffer([s.a,s.b],s.road.widthM/2,{startCap:s.startCap,endCap:s.endCap}),-.002));
   return{banks,previewContours:previewRings.length,roadOverlap:area(clip.intersection([polygon([ring])],masks))};
  })()`);
      await fs.writeFile(path.join(output, 'whole-region-audit.json'), JSON.stringify(audit, null, 2));
      assert.equal(audit.banks.length, 0, 'all short and long retraced banks must be absent');
      assert.ok(audit.roadOverlap < 0.05, 'ground road surfaces remain excluded: ' + audit.roadOverlap);
      await focus(20530, 9670, 1.5);
      const seams = [];
      const ring = result.points;
      for (let i = 0; i < ring.length; i++) {
        const a = ring[(i + ring.length - 1) % ring.length],
          b = ring[i],
          c = ring[(i + 1) % ring.length];
        const u = { x: a.x - b.x, y: a.y - b.y },
          v = { x: c.x - b.x, y: c.y - b.y },
          small = Math.min(Math.hypot(u.x, u.y), Math.hypot(v.x, v.y));
        if (small > 40 && u.x * v.x + u.y * v.y > 0 && Math.abs(u.x * v.y - u.y * v.x) / small < 0.002) seams.push(b);
      }
      await fs.writeFile(
        path.join(output, 'results.json'),
        JSON.stringify({ appRoot, preview, result, seams }, null, 2),
      );
      assert.equal(seams.length, 0, 'reported diagonal seam must be absent after real UI generation');
      // The building tab identifies its physical site before loading templates.
      // Exercise that separate path on the same roads, including a pocket next
      // to existing houses. Do not assume a point inside a house is free space.
      await click('#fillTool');
      await until("!!document.querySelector('[data-fill-type=building]')");
      await click('[data-fill-type=building]');
      await input.move(await at(20550, 9800));
      await until("!!document.querySelector('[data-fill-preview=building]')");
      await shot('building-main-site');
      // Use the interior of the pocket: (20600,9610) lies within one screen
      // pixel of its edge, and CDP rounds pointer coordinates to integer pixels.
      await input.move(await at(20612, 9606));
      await wait(1500);
      await until("!!document.querySelector('[data-fill-preview=building]')");
      await shot('building-frontage-pocket');
      const buildingPreview = await run("document.querySelector('[data-fill-preview=building]').getAttribute('d')");
      await fs.writeFile(path.join(output, 'building-preview.txt'), buildingPreview);
      const previousIds = await run('__ofmpInputDebug().featureNodes.map(f=>f.id)');
      await input.click(await at(20612, 9606));
      await until(`__ofmpInputDebug().featureCount>${previousIds.length}`);
      await input.key('Escape');
      const generated = await run(
        `__ofmpInputDebug().featureNodes.filter(f=>!${JSON.stringify(previousIds)}.includes(f.id))`,
      );
      assert.ok(generated.length, 'the identified frontage pocket must generate real buildings');
      await until(
        `${JSON.stringify(generated.map((f) => f.id))}.every(id=>document.querySelector('[data-id="'+id+'"]'))`,
      );
      await wait(1000);
      await shot('building-generated');
      const snapshot = JSON.parse(
        await fs.readFile(path.join(root, 'tests/fixtures/fill/nov19-haiba-road-parcel.json'), 'utf8'),
      );
      const validation = await run(`(async()=>{
   const {selfIntersects}=await import('./src/building/src/geometry.mjs');
   const {polygon,clip,area}=await import('./src/editor/fill/geometry.js');
   const {regionalIndex}=await import('./src/editor/fill/regional-index.js');
   const {fillOptions}=await import('./src/editor/fill/options.js');
   const {lineBuffer}=await import('./src/editor/fill/geometry.js');
   const generated=${JSON.stringify(generated)},existing=${JSON.stringify(snapshot.features.filter((f) => f.role === 'building').map((f) => f.rings))};
   const index=regionalIndex(${JSON.stringify(snapshot)},fillOptions({ignoreLowRoads:false,excludeLand:false}),'building',{x:20612,y:9606});
   const roadMasks=index.roadSegments.items.filter(s=>['road','path'].includes(s.road.role)).flatMap(s=>lineBuffer([s.a,s.b],s.road.widthM/2,{startCap:s.startCap,endCap:s.endCap}));
   const path=new Path2D(${JSON.stringify(buildingPreview)}),ctx=document.createElement('canvas').getContext('2d');
   return generated.map(f=>({id:f.id,selfIntersects:selfIntersects(f.points),area:area([polygon([f.points])]),
    outside:f.points.some((q,i)=>{const b=f.points[(i+1)%f.points.length];return !ctx.isPointInPath(path,q.x,q.y,'evenodd')||!ctx.isPointInPath(path,(q.x+b.x)/2,(q.y+b.y)/2,'evenodd')}),
    roadOverlap:area(clip.intersection([polygon([f.points])],roadMasks)),
    overlap:area(clip.intersection([polygon([f.points])],existing.map(polygon)))}));
  })()`);
      await fs.writeFile(
        path.join(output, 'building-results.json'),
        JSON.stringify({ generated, validation }, null, 2),
      );
      for (const item of validation) {
        assert.equal(item.selfIntersects, false, JSON.stringify(item));
        assert.equal(item.outside, false, JSON.stringify(item));
        assert.ok(item.area > 1 && item.overlap < 0.01, JSON.stringify(item));
        assert.ok(item.roadOverlap < 0.01, JSON.stringify(item));
      }
      for (let i = 0; i < 5; i++) {
        await input.wheel(await at(20612, 9606), -100);
        await wait(120);
      }
      await wait(800);
      await shot('building-generated-detail');
      console.log('FILL_PARCEL_SEAMS_PASS', output);
      clearTimeout(timeout);
      app.exit(0);
    } catch (error) {
      console.error(error);
      await shot('failure').catch(() => {});
      clearTimeout(timeout);
      app.exit(1);
    }
  }),
);
require(path.join(appRoot, 'electron/main.cjs'));
