const root = require('../helpers/project-root.cjs');
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

const source = process.env.OFMP_LABEL_COMPLEX || path.join(root, '.tmp-user-pinchen.ofmp');
const output = path.join(root, '.desktop-test', `complex-label-audit-${Date.now()}`);
app.setPath('userData', path.join(output, 'profile'));
const stop = setTimeout(() => app.exit(2), 60000);

async function main() {
  await fs.mkdir(output, { recursive: true });
  const [{ validateProject, category }, { applyStyleBundle }, { drawing }, { labelLayout }] = await Promise.all([
    import('../../src/editor/model/model.js'),
    import('../../src/editor/model/style-io.js'),
    import('../../src/editor/render/render.js'),
    import('../../src/editor/render/tiles.js'),
  ]);
  let skipped = 0;
  const p = validateProject(JSON.parse(await fs.readFile(source, 'utf8')), {
    tolerant: true,
    onWarning: (count) => { skipped = count; },
  });
  const preset=process.env.OFMP_LABEL_STYLE||'osm-carto';
  applyStyleBundle(p, JSON.parse(await fs.readFile(path.join(root, `assets/style-presets/${preset}.style`), 'utf8')), { replace: true });
  // A saved project may contain object-level colours from an older preset.
  // The optional audit mode keeps the archive geometry/names while checking
  // the current OSM preset itself, so stale per-object paint cannot hide a
  // renderer or style-range regression in the visual sample.
  if (process.env.OFMP_LABEL_CLEAR_OBJECT_STYLES === '1')
    for (const feature of p.features) feature.style = {};
  const named = p.features.filter(f => f.name && f.geometry === 'line' && f.nodes.length).flatMap(f => f.nodes.map(id => p.nodes[id]));
  const minX = Math.min(...named.map(q => q.x)), maxX = Math.max(...named.map(q => q.x));
  const minY = Math.min(...named.map(q => q.y)), maxY = Math.max(...named.map(q => q.y));
  const cells=new Map();
  for(const f of p.features.filter(f=>f.name&&category(f.category)?.group==='路网'))
    for(const cell of new Set(f.nodes.map(id=>p.nodes[id]).filter(Boolean).map(q=>`${Math.floor(q.x/1000)},${Math.floor(q.y/1000)}`)))
      cells.set(cell,(cells.get(cell)||0)+1);
  const densest=[...cells].sort((a,b)=>b[1]-a[1])[0]?.[0]?.split(',').map(Number);
  const center=densest?{x:densest[0]*1000+500,y:densest[1]*1000+500}:{x:(minX+maxX)/2,y:(minY+maxY)/2};
  const win = new BrowserWindow({ show: false, width: 1400, height: 900, webPreferences: { sandbox: false } });
  const summaries = [];
  for (const z of [15, 16, 18]) {
    const scale = 2 ** z / 156543.033928;
    const w=1400/scale,h=900/scale,viewport={x:center.x-w/2,y:center.y-h/2,w,h};
    const marks = labelLayout(p, p.features, scale, {
      ...viewport, x2: viewport.x + viewport.w, y2: viewport.y + viewport.h,
    });
    const distinct = new Set(marks.filter(mark => mark.kind === 'line').map(mark => mark.id));
    const markup = drawing(p, { scale, layoutScale: scale, viewport, labels: true, references: false });
    const html = path.join(output, `z${z}.html`);
    await fs.writeFile(html, `<meta charset="utf-8"><body style="margin:0;overflow:hidden;background:#f2f0e7"><svg id="map" width="1400" height="900" viewBox="${viewport.x} ${viewport.y} ${viewport.w} ${viewport.h}">${markup}</svg></body>`);
    await win.loadFile(html);
    const expected=marks.find(mark=>mark.name)?.name?.split('\n')[0];
    if(expected)assert.ok(await win.webContents.executeJavaScript(`document.querySelector('#map').textContent.includes(${JSON.stringify(expected)})`),'screenshot HTML must preserve the source Unicode names');
    const actualScale=await win.webContents.executeJavaScript(`document.querySelector('#map').getScreenCTM().a`);
    assert.ok(Math.abs(actualScale-scale)<1e-6,'screenshot viewport scale must equal the zoom under test');
    await win.webContents.executeJavaScript('document.fonts.ready.then(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true)))))');
    const glyph=await win.webContents.executeJavaScript(`(()=>{for(const e of document.querySelectorAll('#map text')){const r=e.getBoundingClientRect(),color=(getComputedStyle(e).fill.match(/[\\d.]+/g)||[]).slice(0,3).map(Number);if(r.width>15&&r.x>0&&r.y>0&&r.right<innerWidth&&r.bottom<innerHeight&&color.length===3&&Math.max(...color)<150)return{x:Math.floor(r.x),y:Math.floor(r.y),width:Math.ceil(r.width),height:Math.ceil(r.height),color};}return null})()`);
    let glyphPixels=0;
    if(glyph) {
      for(let attempt=0;attempt<10;attempt++) {
        const {color,...region}=glyph, bitmap=(await win.webContents.capturePage(region)).toBitmap();glyphPixels=0;
        for(let i=0;i<bitmap.length;i+=4)if(Math.abs(bitmap[i]-color[2])<50&&Math.abs(bitmap[i+1]-color[1])<50&&Math.abs(bitmap[i+2]-color[0])<50&&bitmap[i+3]>200)glyphPixels++;
        if(glyphPixels>10)break;
        await new Promise(resolve=>setTimeout(resolve,120));
      }
      assert.ok(glyphPixels>10,'actual screenshot pixels must contain visible text, not only DOM text nodes');
    }
    await fs.writeFile(path.join(output, `z${z}.png`), (await win.webContents.capturePage()).toPNG());
    summaries.push({ zoom: z, lineMarks: marks.filter(mark => mark.kind === 'line').length, distinctLineFeatures: distinct.size, glyphPixels });
  }
  await fs.writeFile(path.join(output, 'summary.json'), JSON.stringify({ source, preset, skipped, zooms: summaries }, null, 2));
  console.log('COMPLEX_LABEL_AUDIT_PASS', output, JSON.stringify(summaries));
  win.destroy(); clearTimeout(stop); app.exit(0);
}
app.whenReady().then(main).catch(error => { console.error(error?.stack || error); clearTimeout(stop); app.exit(1); });
