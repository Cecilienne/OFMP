import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { createProject, addFeature } from '../../src/editor/model/model.js';
import { builtInStylePreset, applyStyleBundle } from '../../src/editor/model/style-io.js';
import { drawing, exportSVG } from '../../src/editor/render/render.js';
import { setWholeStructure } from '../../src/editor/geometry/structures.js';

import { planetVectorSVG } from '../../src/planet/vector-preview.js';
import { objectAppearanceFromCategory, applyObjectStyleEdit } from '../../src/editor/model/layer-style-edit.js';
import { saveObjectAsLayer, deleteProjectLayer } from '../../src/editor/model/project-layers.js';
import { styleBundle } from '../../src/editor/model/style-io.js';
import { paintClass } from '../../src/editor/geometry/paint-order.js';

globalThis.crypto ??= webcrypto;
const scale = 2 ** 17 / 156543.033928;
function fixture(preset = 'osm') {
  const p = createProject();
  p.extent = { width: 300, height: 160 };
  applyStyleBundle(p, builtInStylePreset(p, preset), { replace: true });
  const add = (id, points, props = {}) => addFeature(p, id, points.map(([x,y]) => ({x,y})), props);
  const line = (id, kind = 'ground', y = 75) => {
    const f = add(id, [[5,y],[45,y],[255,y],[295,y]], {extensions:{smartRoad:{enabled:false}}});
    if (kind !== 'ground') setWholeStructure(f, kind);
    else f.level=0;
    return f;
  };
  const area = (id, d = 0) => add(id, [[5+d,5+d],[295-d,5+d],[295-d,155-d],[5+d,155-d]]);
  const draw = (options = {}) => drawing(p, {scale,layoutScale:scale,labels:false,references:false,...options});
  return {p,add,area,line,draw};
}
function ordered(svg, ...parts) {
  let i = -1;
  for (const part of parts) {
    const key = typeof part === 'string' ? part : 'data-id="'+part.id+'"';
    const next = svg.indexOf(key);
    assert.ok(next > i, 'Missing or misplaced '+key+' after '+i);
    i = next;
  }
}
const edge = f => 'data-casing="'+f.id+'"';
const deck = f => 'data-stroke-background="'+f.id+'"';
for (const id of ['rail','metro','tram','footway','cycleway']) {
  test('shared deck before both tracks: '+id, () => {
    const {p,line,draw} = fixture();
    const a=line(id,'bridge'), b=line(id,'bridge',80);
    for (const svg of [draw(), exportSVG(p,300*scale,()=>true,false,{labels:false})])
      ordered(svg,edge(a),edge(b),deck(a),deck(b),a,b);
    a.level=2;
    ordered(draw(),edge(b),deck(b),b,edge(a),deck(a),a);
  });
}
test('local bridge fragments share the same deck pass as whole bridges',()=>{
  const {line,draw}=fixture();
  const a=line('rail','bridge'), b=line('rail','bridge',80);
  for (const f of [a,b]) {
    f.structure='ground';
    Object.assign(f.spans[0], {from:f.nodes[1],to:f.nodes[2],level:1});
  }
  const svg=draw();
  ordered(svg.slice(svg.indexOf(edge(a))),edge(a),edge(b),deck(a),deck(b),a,b);
});
for (const [small,big] of [['park','residential'],['house','building'],['commercial','education']]) {
  test('nested areas independent of insertion order: '+small,()=>{
    const {area,draw,p}=fixture();
    const a=area(small,36), b=area(big);
    ordered(draw(),b,a);
    p.features.reverse();
    ordered(draw(),b,a);
    b.level=1;
    ordered(draw(),a,b);
  });
}
test('buildings, tunnels, ground features and aqueducts',()=>{
  const {area,line,draw}=fixture();
  const b=area('building'),t=line('metro','tunnel'),s=line('street'),r=line('river','bridge');
  ordered(draw(),b,t,s,r);
});
test('road, rail and auxiliary layer ordering',()=>{
  const {line,draw}=fixture();
  const ids=['fence','ferry','motorway_link','primary','tram','metro','rail','taxiway','runway','boundary_local','boundary_country','power_line'];
  const lines=ids.slice().reverse().map(id=>line(id)).reverse();
  ordered(draw(),...lines);
});
test('cartographic overlays and separate traffic area outlines',()=>{
  const {area,line,draw}=fixture();
  const wood=area('wood'),water=area('water',10),b=area('house',20),m=area('military'),a=area('plaza'),s=line('street');
  ordered(draw(),wood,water,'data-texture-overlay',b,m,'data-traffic-outline="'+a.id+'"',edge(s),'data-traffic-fill="'+a.id+'"',s);
});
test('a neighbourhood label reserves space before overlapping station icons',()=>{
  const {add,draw}=fixture();
  const f=add('label_neighbourhood',[[150,80]],{name:'中城区'});
  const station=add('rail_station',[[150,80]]);
  const svg=draw({labels:true});
  assert.ok(svg.includes('data-label="'+f.id+'"'));
  assert.ok(!svg.includes('data-id="'+station.id+'"'));
});

test('coincident administrative boundaries suppress weaker strokes even in dash gaps', () => {
  const {line,draw} = fixture();
  line('boundary_local');
  const a = line('boundary_country'), b = line('boundary_country');
  for (const vectorClips of [false,true]) {
    const svg = draw({vectorClips});
    assert.equal(svg.match(/data-boundary-level="2"/g)?.length, 1);
    assert.match(svg, /data-boundary-level="2" opacity="0.5" style="mix-blend-mode:darken"/);
    assert.ok(svg.includes((vectorClips ? 'clip-path' : 'mask')+'="url(#boundary-cut-'));
    ordered(svg, 'data-boundary-level="8"', 'data-boundary-level="2"', a, b);
    assert.ok(svg.indexOf('data-id="'+b.id+'"') < svg.lastIndexOf('data-id="'+a.id+'"'));
  }
});
test('a ring with a large hole ranks by net area', () => {
  const {p,area,draw} = fixture();
  const ring = area('park'), inner = area('park', 4);
  ring.holes = [inner.nodes];
  p.features = [ring];
  const solid = area('residential', 35);
  ordered(draw(), solid, ring);
});
test('a bridge does not stamp a platform lock on each underlying pass', () => {
  const {line,draw} = fixture();
  const f = line('rail','bridge');
  const svg = draw({railwayEditing:true});
  ordered(svg, edge(f), deck(f), f, 'data-railway-lock');
  assert.equal(svg.match(/data-railway-lock/g)?.length, 1);
});
test('manual paint planes override hydraulic and transit defaults', () => {
  const {p,line,draw} = fixture();
  p.styles.stream.paintClass = 'bottom';
  const aqueduct = line('stream','bridge'), street = line('street');
  ordered(draw(), aqueduct, street);
});
test('rail decks remain opt-in for styles without special bridge backgrounds', () => {
  for (const preset of ['gray','dark']) {
    const {line,draw} = fixture(preset);
    const f = line('rail','bridge');
    assert.ok(!draw().includes(deck(f)));
  }
});

test('pan and clip do not reorder large polygons or lose their outline threshold', () => {
  const {add,draw,p} = fixture();
  p.extent = {width: 10000, height: 10000};
  const big = add('park', Array.from({length: 5000}, (_, i) => {
    const angle = i * Math.PI * 2 / 5000;
    return [5000 + 4550 * Math.cos(angle), 5000 + 4550 * Math.sin(angle)];
  }));
  Object.assign(p.styles.park, {areaStrokeWidthPx: 2, areaStrokeMinAreaPx: 38000000});
  const small = add('residential', [[1400,1400],[8600,1400],[8600,8600],[1400,8600]]);
  for (const viewport of [null, {x:4800,y:4800,w:400,h:400}, {x:8200,y:4800,w:400,h:400}]) {
    const svg = draw({viewport});
    ordered(svg, big, 'data-area-outline-pass="1"', small);
  }
  assert.equal(Object.getOwnPropertySymbols(big).length, 0);
});
test('projected textures share one alpha group and remain associated with each edited area', () => {
  const {area,draw} = fixture();
  const a = area('wood'), b = area('wood', 18);
  const svg = draw();
  assert.equal(svg.match(/data-texture-overlay="" opacity="0.4"/g)?.length, 1);
  ordered(svg, a, b, 'data-texture-overlay', 'data-texture-owner="'+a.id+'"', 'data-texture-owner="'+b.id+'"');
});
test('stream casings follow ground, tunnel and aqueduct styles separately', () => {
  const {line,draw} = fixture();
  const ground = line('stream'), tunnel = line('stream','tunnel'), bridge = line('stream','bridge');
  const svg = draw();
  const casingOf = f => svg.slice(svg.indexOf(edge(f)), svg.indexOf('data-id="'+f.id+'"'));
  assert.match(casingOf(ground), /opacity="0.6".*stroke="#ffffff"/);
  assert.match(casingOf(tunnel), /stroke="#aad3df".*stroke-dasharray/);
  assert.match(casingOf(bridge), /stroke="#000000"/);
});

test('military edge opacity is independent of the hatch background and area cutoff', () => {
  const {area,draw,p} = fixture();
  const zone = area('military');
  const at = z => draw({scale:2 ** z / 156543.033928, layoutScale:2 ** z / 156543.033928});
  const tiny = at(12);
  assert.ok(tiny.includes('opacity="0" data-id="'+zone.id+'"'));
  assert.doesNotMatch(tiny, /data-area-outline-pass/);
  for (const q of Object.values(p.nodes)) { q.x *= 10; q.y *= 10; }
  const visible = at(12);
  assert.match(visible, /fill-opacity="0.08"/);
  assert.match(visible, /opacity="0.24" data-id="[^"]+" data-area-outline-pass="1".*clip-path=/);
});
test('mud overlays the water fill and salt ponds share the symbol pass', () => {
  const {area,draw} = fixture();
  const mud = area('mud'), pond = area('salt_pond',20), lake = area('water',10);
  const svg = draw();
  ordered(svg, lake, mud, 'data-texture-overlay');
  assert.ok(svg.includes('data-texture-owner="'+pond.id+'"'));
  assert.ok(svg.includes('opacity="0.3" data-id="'+mud.id+'"'));
});

function outputs({p,draw}) {
  const viewBox = {x:0,y:0,w:300,h:160};
  return [
    draw(),
    exportSVG(p,300*scale,()=>true,false,{labels:false,zoom:17}),
    planetVectorSVG(p,{viewBox,viewport:viewBox,scale,compactTile:true,labels:false}),
  ];
}
for (const preset of ['osm','gray','dark','bright']) {
  test(preset+' preserves its rail design and separates structures in every output',()=>{
    const scene=fixture(preset);
    const {line,area}=scene;
    const a=line('rail','bridge'), b=line('rail','bridge',80);
    const ground=line('rail'), tunnel=line('rail','tunnel');
    const small=area('park',35), big=area('residential');
    const building=area('building',20), zone=area('military');
    for (const svg of outputs(scene)) {
      ordered(svg,big,small,building,tunnel,ground,a,b);
      if (preset==='bright') ordered(svg,zone,building);
      else ordered(svg,building,zone,ground);
      if (preset!=='bright') ordered(svg,edge(a),edge(b),a,b);
      if (preset==='osm') ordered(svg,edge(b),deck(a),deck(b),a);
      else assert.ok(!svg.includes(deck(a))&&!svg.includes(deck(b)));
    }
  });
  test(preset+' copied waterway follows the source across structures and saved layers',()=>{
    const scene=fixture(preset);
    const {line,p}=scene;
    const f=line('custom_line');
    applyObjectStyleEdit(f,objectAppearanceFromCategory(p,'stream'));
    assert.equal(paintClass(f,p,17),'water');
    setWholeStructure(f,'bridge');
    assert.equal(paintClass(f,p,17),'entity');
    const {layer}=saveObjectAsLayer(p,f,{group:'自定义',name:'Stream copy'});
    const g=line(layer.id), b=line(layer.id,'bridge'), street=line('primary');
    for(const svg of outputs(scene)) ordered(svg,g,street,b);
    deleteProjectLayer(p,layer.id);
    setWholeStructure(g,'bridge');
    setWholeStructure(b,'ground');
    for(const svg of outputs(scene)) ordered(svg,b,street,g);
    g.style.paintClass='water';
    for(const svg of outputs(scene)) ordered(svg,g,street);
  });
}
test('custom areas sharing a plane follow net area and then explicit priority',()=>{
  const scene=fixture();
  const a=scene.area('custom_polygon',30),b=scene.area('custom_polygon');
  for(const svg of outputs(scene)) ordered(svg,b,a);
  b.style.paintClass='top';
  for(const svg of outputs(scene)) ordered(svg,a,b);
});
test('a high line does not promote unrelated low-priority icons or text',()=>{
  const {area,add,line,draw}=fixture('gray');
  const b=area('building'), path=line('rail');
  const icon=add('custom_point',[[50,40]],{style:{paintClass:'land',iconSizePx:12}});
  const text=add('custom_text',[[130,40]],{name:'Low',style:{paintClass:'land'}});
  const svg=draw({labels:true});
  ordered(svg,icon,b,path);
  ordered(svg,'data-label="'+text.id+'"',b,path);
});
test('imported plain-line style with an authored deck paints both backgrounds before either line',()=>{
  const {p}=fixture();
  Object.assign(p.styles.fence,{lineFamily:'plain',pattern:'solid',widthPx:2,edgeColor:'#123456',
    edgeWidthPx:1,casingPattern:'solid',backgroundColor:'#ffffff',backgroundWidthPx:6,paintClass:'entity'});
  const scene=fixture('bright');
  applyStyleBundle(scene.p,JSON.parse(JSON.stringify(styleBundle(p))),{replace:true});
  const a=scene.line('fence','bridge'), b=scene.line('fence','bridge',80);
  for(const svg of outputs(scene)) ordered(svg,edge(a),edge(b),deck(a),deck(b),a,b);
});
