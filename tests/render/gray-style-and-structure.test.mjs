import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { createProject, addFeature, category } from '../../src/editor/model/model.js';
import { categories } from '../../src/editor/model/model.js';
import { compatibleSnap } from '../../src/editor/geometry/geometry.js';
import { resolvedStyle, resolvedTextStyle } from '../../src/editor/model/style-resolver.js';
import { applyStyleBundle, builtInStylePreset, validateStyleBundle } from '../../src/editor/model/style-io.js';
import { drawing } from '../../src/editor/render/render.js';
import { geometryPaintedAtZoom, labelVisibleAtZoom } from '../../src/editor/render/tiles.js';
import { HistoryCodec } from '../../src/editor/state/history-codec.js';
import { applyLayerStyleEdit } from '../../src/editor/model/layer-style-edit.js';
import { STYLE_PRESETS, STYLE_PRESET_URLS } from '../../src/editor/model/style-resource.js';
import { readStyleFile } from '../../src/editor/model/style-package.js';
import fs from 'node:fs';
const line = [{x:100,y:300},{x:900,y:300}];

test('shared history configuration versions survive in-place edits and independent restoration', () => {
  const p=createProject(), codec=new HistoryCodec(), before=codec.capture(p);
  const color=p.styles.primary.color;
  p.styles.primary.color='#123456';
  const after=codec.capture(p), loaded=new HistoryCodec(); loaded.import(codec.unsent());
  assert.equal(loaded.restore(before).styles.primary.color,color);
  assert.equal(loaded.restore(after).styles.primary.color,'#123456');
  const restored=loaded.restore(before);restored.styles.primary.color='#abcdef';
  assert.equal(loaded.restore(before).styles.primary.color,color);
  assert.ok(before.length<25000,'unchanged style blocks are references, not full copies');
});
for(const id of ['railway_turntable','railway_miniature'])
  test(id+' belongs beside railway facilities',()=>assert.equal(category(id).group,'设施'));
for(const id of ['rail_station','metro_station','tram_stop'])
  test(id+' smart snaps to all transportation routes but not land',()=>{
    for(const c of categories.filter(c=>c.group==='交通路线'&&c.geometry==='line'))
      assert.equal(compatibleSnap({category:id},{category:c.id}),true,c.id);
    assert.equal(compatibleSnap({category:id},{category:'park'}),false);
  });
test('structure paint order can be remapped without changing its actual appearance or model',()=>{
  const p=createProject();p.defaults.primary={smartRoadEnabled:false};
  const rail=addFeature(p,'metro',line,{structure:'tunnel'});
  const road=addFeature(p,'primary',[{x:500,y:100},{x:500,y:700}]);
  p.styles.metro={color:'#112233',structureStyles:{tunnel:{color:'#225588',occlusionStructure:'bridge'}}};
  p.extensions.display.styleRanges.metro=[];
  const svg=drawing(p,{scale:2,labels:false});
  assert.ok(svg.lastIndexOf(`data-id="${rail.id}"`)>svg.lastIndexOf(`data-id="${road.id}"`));
  assert.match(svg,/stroke="#225588"/);
  assert.equal(rail.structure,'tunnel');
});
test('invalid occlusion structures and icon outline colors are rejected',()=>{
  for(const style of [{structureStyles:{ground:{occlusionStructure:'other'}}},{iconStrokeColor:'bad'},{iconStrokeWidthPx:-1}])
    assert.throws(()=>validateStyleBundle({format:'ofmp-style',version:2,styles:{cafe:style}}));
});
test('an icon has a separate pixel outline which fill recoloring does not change',()=>{
  const p=createProject();p.extensions.display.styleRanges.cafe=[];p.extensions.display.minZoom.cafe=0;
  p.styles.cafe={color:'#4488aa',iconSizePx:6,iconShape:'circle',iconStrokeColor:'#ffffff',iconStrokeWidthPx:1};
  const f=addFeature(p,'cafe',[{x:400,y:400}]);
  let svg=drawing(p,{scale:2,labels:false});
  assert.match(svg,/data-icon-outline="true"[^>]*stroke="#ffffff"[^>]*stroke-width="1"/);
  p.styles.cafe.color='#ff8800';svg=drawing(p,{scale:2,labels:false});
  assert.match(svg,/stroke="#ffffff"/);assert.match(svg,/fill="#ff8800"/);
  assert.equal(f.style.color,'#4488aa','a locked attribute still has its initial default');
});
test('locked object paint survives a style permission round trip',()=>{
  const p=createProject(), f=addFeature(p,'rail',line);
  assert.equal(f.style.color,p.styles.rail.color);
  p.extensions.stylePolicies.rail.allowColor=true;f.style.color='#aa3377';
  p.extensions.stylePolicies.rail.allowColor=false;
  assert.notEqual(resolvedStyle(p,f,18).color,'#aa3377');
  p.extensions.stylePolicies.rail.allowColor=true;
  assert.equal(resolvedStyle(p,f,18).color,'#aa3377');
  p.extensions.stylePolicies.rail.allowWidth=true;
  f.style.widthPx=9;f.style.pattern='dotted';
  p.extensions.stylePolicies.rail.allowWidth=false;
  assert.notEqual(resolvedStyle(p,f,18).widthPx,9);
  assert.notEqual(resolvedStyle(p,f,18).pattern,'dotted');
  p.extensions.stylePolicies.rail.allowWidth=true;
  assert.equal(resolvedStyle(p,f,18).widthPx,9);
  assert.notEqual(resolvedStyle(p,f,18).pattern,'dotted');
  applyStyleBundle(p,builtInStylePreset(p,'osm'),{replace:true});
  assert.equal(f.style.color,'#aa3377');
  assert.equal(f.style.widthPx,9);assert.equal(f.style.pattern,'dotted');
});
test('recoloring a formal monochrome SVG changes its fill while keeping a separately configured outline',()=>{
  const p=createProject();p.extensions.display.styleRanges.cafe=[];p.extensions.display.minZoom.cafe=0;
  p.styles.cafe={color:'#117799',iconSvg:'<svg viewBox="0 0 6 6" fill="#117799"><circle cx="3" cy="3" r="3"/></svg>',iconShape:'custom',iconSizePx:6,iconStrokeWidthPx:1,iconStrokeColor:'#ffffff'};
  p.extensions.stylePolicies.cafe.allowColor=true;
  const f=addFeature(p,'cafe',[{x:400,y:400}]);f.style.color='#dd4455';
  const svg=drawing(p,{scale:2,labels:false});
  assert.match(svg,/data-style-icon="svg"[^>]*fill="#dd4455"/);
  assert.match(svg,/data-icon-outline="true"[^>]*stroke="#ffffff"/);
});
test('gray preset is an importable resource with all category styles',()=>{
  const p=createProject(), gray=builtInStylePreset(p,'gray');
  applyStyleBundle(p,gray,{replace:true});
  for(const c of categories)assert.ok(gray.styles[c.id],c.id);
  assert.equal(gray.styles.motorway.color,gray.styles.motorway_link.color);
  assert.equal(gray.styles.pedestrian.color,'#ffffff');
  for(const id of ['rail','rail_highspeed','metro','light_rail','tram','funicular']){
    assert.equal(gray.policies[id].allowColor,true,id);
    for(const structure of ['ground','bridge','tunnel'])assert.equal(resolvedStyle(p,{category:id,geometry:'line',structure,style:{}},18).paintClass,'below-icons',id);
  }
});
test('changing icon outline controls applies across authored zoom ranges, independently of fill',()=>{
  const p=createProject();applyStyleBundle(p,builtInStylePreset(p,'gray'),{replace:true});
  const id='metro_station',f=addFeature(p,id,[{x:0,y:0}]);
  applyLayerStyleEdit(p,id,{style:{...p.styles[id],iconStrokeWidthPx:2,iconStrokeColor:'#aabbcc'},styleRanges:p.extensions.display.styleRanges[id],policies:p.extensions.stylePolicies[id],minZoom:14,maxZoom:null});
  for(const z of [14,15,16,18,22]){
    const s=resolvedStyle(p,f,z);assert.equal(s.iconStrokeWidthPx,2,'z'+z);assert.equal(s.iconStrokeColor,'#aabbcc');
  }
  p.styles[id].color='#cc3355';assert.equal(resolvedStyle(p,f,18).iconStrokeColor,'#aabbcc');
});
test('every preset uses the same file import validator and preserves complete coverage',()=>{
  for(const [id,preset]of Object.entries(STYLE_PRESETS)) {
    assert.deepEqual(readStyleFile(fs.readFileSync(STYLE_PRESET_URLS[id])),preset,id);
    for(const c of categories)assert.ok(preset.styles[c.id],id+':'+c.id);
  }
});
test('gray and dark transit layers use a 1.5px core and each preset’s 0.5px edge', () => {
  const ids = ['rail', 'rail_highspeed', 'metro', 'light_rail', 'tram', 'funicular'];
  for (const preset of ['gray', 'dark']) {
    const p = createProject();
    applyStyleBundle(p, builtInStylePreset(p, preset), { replace: true });
    const edge = preset === 'dark' ? p.extensions.styleTheme.background : '#ffffff';
    const z = 18, scale = 2 ** z / 156543.033928;
    ids.forEach((id, i) => {
      for (const [j, structure] of ['ground', 'bridge', 'tunnel'].entries()) {
        const f = addFeature(p, id, [{ x: 100, y: i * 70 + j * 20 + 30 }, { x: 500, y: i * 70 + j * 20 + 30 }],
          { structure, style: { edgeColor: '#ffffff' } });
        const paint = resolvedStyle(p, f, z);
        assert.deepEqual([paint.widthPx, paint.edgeWidthPx, paint.edgeColor, paint.casingPattern], [1.5, 0.5, edge, 'solid']);
      }
    });
    const markup = drawing(p, { scale, labels: false });
    const edges = [...markup.matchAll(new RegExp(`stroke="${edge}" stroke-width="([\\d.]+)"`, 'g'))];
    assert.equal(edges.length, ids.length * 3);
    for (const [, width] of edges) assert.ok(Math.abs(Number(width) * scale - 2.5) < 1e-9);
    assert.equal(p.styles.rail_branch.widthPx, 1);
    assert.equal(p.styles.ferry.widthPx, .8);
  }
});
test('all gray and dark transport bridges inherit the same strokes as the ground route', () => {
  for (const preset of ['gray', 'dark']) {
    const p = createProject();
    applyStyleBundle(p, builtInStylePreset(p, preset), { replace: true });
    for (const { id, geometry } of categories.filter(layer => layer.group === '交通路线')) {
      const ground = { category: id, geometry, structure: 'ground' };
      const bridge = { ...ground, structure: 'bridge' };
      for (let z = p.extensions.display.minZoom[id]; z <= 24; z += 0.5)
        assert.deepEqual(resolvedStyle(p, bridge, z), resolvedStyle(p, ground, z), `${preset} ${id} z${z}`);
      const f = addFeature(p, id, [{x:10,y:20},{x:750,y:20}]);
      const strokes = () => [...drawing(p, { scale: 2 ** 18 / 156543.033928, labels: false })
        .matchAll(/stroke="([^"]+)" stroke-width="([^"]+)"/g)].map(match => match.slice(1));
      const groundStrokes = strokes();
      f.structure = 'bridge';
      assert.ok(groundStrokes.length, id);
      assert.deepEqual(strokes(), groundStrokes, `${preset} ${id} rendered strokes`);
      p.features.pop();
    }
  }
});
test('bright preset renders a warm road hierarchy, thin metro and gray buildings at z17', () => {
  const p = createProject();
  const bright = builtInStylePreset(p, 'bright'), gray = builtInStylePreset(p, 'gray');
  applyStyleBundle(p, bright, { replace: true });
  for (const id of ['motorway', 'primary', 'street']) {
    assert.notEqual(bright.styles[id].edgeColor, gray.styles[id].edgeColor, id);
    assert.notEqual(bright.styles[id].label.haloColor, gray.styles[id].label.haloColor, id);
    assert.equal(bright.display.minZoom[id], gray.display.minZoom[id]);
  }
  assert.equal(bright.styles.rail.pattern, 'solid');
  assert.equal(bright.styles.rail.secondaryPattern, 'dashed');
  assert.equal(bright.theme.background, '#f0f3fa');
  assert.equal(bright.styles.metro.pattern, 'solid');
  assert.equal(bright.styles.metro_station.iconSvg, gray.styles.metro_station.iconSvg);
  const building = addFeature(p, 'building', [{x:100,y:100},{x:150,y:100},{x:150,y:150},{x:100,y:150}]);
  const scale = z => 2 ** z / 156543.033928;
  assert.doesNotMatch(drawing(p, { scale: scale(16.99) }), new RegExp(building.id));
  const closeup = drawing(p, { scale: scale(17) });
  assert.match(closeup, new RegExp('<path[^>]+opacity="0.32"[^>]+data-id="' + building.id + '"[^>]+fill="#bfc1c5"'));
  assert.doesNotMatch(closeup, new RegExp('data-id="' + building.id + '"[^>]+data-area-outline-pass'));
});
test('bright preset distinguishes structures, displays interchange names and lets stations carry their own colors', () => {
  const p = createProject();
  applyStyleBundle(p, builtInStylePreset(p, 'bright'), { replace: true });
  const paint = (category, structure='ground') => resolvedStyle(p, { category, geometry: 'line', structure }, 17);
  assert.equal(paint('rail_highspeed').color, '#fdfcfc');
  assert.equal(paint('rail_highspeed').secondaryColor, '#ccaeae');
  assert.deepEqual(paint('rail_highspeed').secondaryDashArray, [12, 12]);
  assert.equal(paint('rail_highspeed', 'tunnel').color, '#bda3a5');
  for (const id of ['rail','rail_highspeed']) {
    assert.deepEqual(paint(id, 'bridge'), paint(id));
    assert.equal(paint(id, 'tunnel').secondaryPattern, 'none');
    assert.equal(paint(id, 'tunnel').pattern, 'dashed');
    const rail = addFeature(p, id, [{x:50,y:50},{x:950,y:50}]);
    assert.equal(geometryPaintedAtZoom(p, rail, 6.99), false);
    assert.equal(geometryPaintedAtZoom(p, rail, 7), true);
  }
  for (const id of ['metro','tram']) {
    assert.equal(paint(id, 'bridge').casingPattern, 'solid');
    const tunnel = paint(id, 'tunnel');
    assert.equal(tunnel.casingPattern, 'none');
    assert.ok(tunnel.widthPx < paint(id).widthPx, id);
    assert.equal(tunnel.color, paint(id).color);
  }
  assert.equal(paint('metro', 'tunnel').pattern, 'solid');
  for (const id of ['motorway','primary','service']) {
    const tunnel = paint(id,'tunnel');
    assert.equal(tunnel.pattern, 'solid');
    assert.equal(tunnel.casingPattern, 'dashed');
    assert.notEqual(tunnel.color, paint(id).color);
  }
  const name = addFeature(p, 'motorway_junction', [{x:100,y:180}], {name:'互通立交'});
  assert.equal(labelVisibleAtZoom(p, name, 12), false);
  assert.equal(labelVisibleAtZoom(p, name, 13), true);
  for (const [index,id] of ['rail_station','metro_station','tram_stop'].entries()) {
    const station = addFeature(p, id, [{x:300+index*110,y:180}], {style:{color:'#a125e8'}});
    station.display = { minZoom: 11, maxZoom: 19 };
    assert.equal(geometryPaintedAtZoom(p, station, 10.99), false);
    assert.equal(geometryPaintedAtZoom(p, station, 11), true);
    assert.equal(geometryPaintedAtZoom(p, station, 19.01), false);
    assert.equal(resolvedStyle(p, station, 17).color, '#a125e8');
    assert.equal(resolvedTextStyle(p, station, 17).color, p.styles[id].label.color);
  }
  const markup = drawing(p, {scale: 2 ** 17 / 156543.033928});
  assert.equal([...markup.matchAll(/<g data-id="[^"]+" color="#a125e8"/g)].length, 3);
  for (const id of ['rail_station','metro_station','tram_stop']) assert.ok(markup.includes(`data-map-symbol="${id}"`));
  const riverColor = p.styles.river.color;
  for (const layer of categories.filter(c => c.group === '水系' && c.id !== 'island'))
    for (const zoom of [5,9,13,16,20])
      assert.equal(resolvedStyle(p, {category:layer.id,geometry:layer.geometry}, zoom).color, riverColor, layer.id);
  assert.equal(p.extensions.styleTheme.water, riverColor);
  assert.equal(p.styles.island.color, p.extensions.styleTheme.background);
});
test('gray edits every motor road including links, every building and no unrelated facilities',()=>{
  const p=createProject(),gray=builtInStylePreset(p,'gray'),osm=builtInStylePreset(p,'osm');
  const excluded=['bridleway','footway','steps','path','cycleway','footbridge'];
  const geometryOnly=style=>{const {label,arrowColor,roadRef,...paint}=style;return paint;};
  const styleProject = (bundle) => ({
    styles: bundle.styles, extensions: { display: bundle.display, stylePolicies: bundle.policies },
  });
  const grayProject = styleProject(gray), osmProject = styleProject(osm);
  for(const id of excluded){
    assert.deepEqual(geometryOnly(gray.styles[id]),geometryOnly(osm.styles[id]),id);
    for (let z = gray.display.minZoom[id]; z <= 24; z += 0.5)
      for (const structure of ['ground', 'bridge', 'tunnel']) {
        const line = { category: id, geometry: 'line', structure };
        assert.deepEqual(geometryOnly(resolvedStyle(grayProject, line, z)),
          geometryOnly(resolvedStyle(osmProject, line, z)), id + ' z' + z + ' ' + structure);
      }
  }
  for(const c of categories.filter(c=>c.group==='路网'&&!excluded.includes(c.id))) {
    assert.ok(/^#[a-f0-9]{6}$/.test(gray.styles[c.id].color),c.id);
    assert.notEqual(gray.styles[c.id].color,osm.styles[c.id].color,c.id);
    if(gray.styles[c.id].casingPattern!=='none'||osm.styles[c.id].casingPattern!=='none')assert.notEqual(gray.styles[c.id].edgeColor,osm.styles[c.id].edgeColor,c.id+' casing');
    else{assert.equal(gray.styles[c.id].edgeColor,undefined);assert.equal(osm.styles[c.id].edgeColor,undefined);}
  }
  assert.equal(new Set(categories.filter(c=>c.group==='建筑').map(c=>gray.styles[c.id].color)).size,2);
  for(const c of categories.filter(c=>c.group==='设施'&&!['rail_station','metro_station','tram_stop','rail_halt','motorway_junction','waterfall'].includes(c.id)))
    assert.deepEqual(geometryOnly(gray.styles[c.id]),geometryOnly(osm.styles[c.id]),c.id);
});
test('Mapnik halo radius is converted to the full SVG stroke width in screen pixels',()=>{
  const p=createProject();p.extensions.display.styleRanges.label_city=[];
  p.extensions.display.maxZoom.label_city=24;p.styles.label_city.label.maxZoom=24;
  p.styles.label_city.label.haloColor='#ffffff';p.styles.label_city.label.haloPx=2;
  const f=addFeature(p,'label_city',[{x:400,y:400}],{name:'描边检查'});
  assert.match(drawing(p,{scale:2}),new RegExp(`<text data-label="${f.id}"[^>]*stroke-width="2"`));
});
test('editable station icon color does not unlock old per-object label colors in a uniform text style',()=>{
  const p=createProject(),f=addFeature(p,'metro_station',[{x:100,y:100}],{label:{color:'#4958ad'},style:{color:'#00aa88'}});
  applyStyleBundle(p,builtInStylePreset(p,'gray'),{replace:true});
  assert.equal(resolvedStyle(p,f,16).color,'#00aa88');
  assert.equal(resolvedTextStyle(p,f,16).color,'#000000');
  assert.equal(f.label.color,'#4958ad','the dormant value remains stored');
});
test('both new presets coordinate every layer text and halo with the map palette',()=>{
  const p=createProject();
  for(const id of ['gray','dark']) {
    const preset=builtInStylePreset(p,id);
    for(const c of categories)for(const override of [{},...(preset.display.styleRanges[c.id]||[]).map(r=>r.style)]){
      const style={...preset.styles[c.id],...override,label:{...preset.styles[c.id].label,...override.label}};
      const textColor=c.type==='text'?style.color||preset.styles[c.id].color:style.label?.color;
      assert.ok(/^#[\da-f]{6}$/i.test(textColor||''),`${id} ${c.id} explicit text colour`);
      assert.ok(style.label.haloColor&&style.label.haloPx>=1,`${id} ${c.id} readable halo`);
    }
    assert.equal(preset.styles.primary.label.color,id==='gray'?'#3d4852':'#e5e9ef');
    assert.equal(preset.styles.water.label.color,id==='gray'?'#47778f':'#b7d6e8');
    assert.equal(preset.styles.motorway_junction.color,'#111111');
    assert.equal(preset.styles.motorway_junction.label.haloColor,id==='dark'?'#000000':'#ffffff');
  }
});

test('dark preset applies the requested building, water, land use and transport rules to every category',()=>{
  const dark=builtInStylePreset(createProject(),'dark'),gray=builtInStylePreset(createProject(),'gray');
  assert.equal(dark.theme.background,'#171a1f');
  for(const c of categories.filter(c=>c.group==='建筑')){
    assert.equal(dark.styles[c.id].color,'#b5b8be',c.id);assert.equal(dark.display.minZoom[c.id],15,c.id);
  }
  for(const id of ['commercial','retail','education']){
    const c=dark.styles[id].color;assert.ok(/^#[\da-f]{6}$/.test(c));
    assert.ok(Math.max(...[1,3,5].map(i=>parseInt(c.slice(i,i+2),16)))<65,'dark land remains a pale patch: '+id);
  }
  const geometry=paint=>{const{label,arrowColor,roadRef,edgeColor,...shape}=paint;return shape};
  for(const c of categories.filter(c=>c.group==='交通路线'&&c.id!=='ferry'||['rail_station','metro_station','tram_stop','rail_halt'].includes(c.id)))
    assert.deepEqual(geometry(dark.styles[c.id]),geometry(gray.styles[c.id]),c.id);
});
