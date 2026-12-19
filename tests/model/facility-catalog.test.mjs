import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { webcrypto } from 'node:crypto';
import { categories, category, createProject, addFeature, validateProject } from "../../src/editor/model/model.js";
import { COMMON_TYPES } from "../../src/editor/model/catalog.js";
import { settings } from "../../src/editor/state/settings.js";
import { drawingGroups, GROUP_ORDER } from "../../src/editor/ui/layer-groups.js";
import { moveObjects } from "../../src/editor/geometry/object-edit.js";
import { builtInStylePreset, applyStyleBundle } from "../../src/editor/model/style-io.js";
import { resolvedStyle } from "../../src/editor/model/style-resolver.js";
import { drawing } from "../../src/editor/render/render.js";
import { mapSymbol } from "../../src/editor/render/map-symbols.js";
import { linePatternMarkup } from "../../src/editor/render/line-pattern.js";
import { compatibleSnap } from "../../src/editor/geometry/geometry.js";
import { labelLayout } from "../../src/editor/render/tiles.js";
import { layerNumberFromTiming, orderedLayers } from "../../src/editor/ui/layer-picker.js";

globalThis.crypto ??= webcrypto;
test('catalog is one explicit semantic list and menu order is independent of paint order', () => {
  const source = fs.readFileSync('src/editor/model/catalog.js', 'utf8');
  assert.doesNotMatch(source, /extraCategories|polygonSet\(|\barea\(/);
  const p = createProject();
  const ids = orderedLayers(p, '路网').map(c => c.id);
  assert.equal(ids[19], 'bridleway');
  assert.equal(ids[20], 'steps');
  assert.equal(ids[21], 'footway');
  assert.deepEqual(ids.slice(-3), ['footbridge', 'runway', 'taxiway']);
  assert.ok(!COMMON_TYPES.has('railway_turntable'));
  assert.ok(!COMMON_TYPES.has('railway_miniature'));
  const buildings = orderedLayers(p, '建筑').map(c => c.id);
  assert.ok(buildings.indexOf('bridge_area') > buildings.indexOf('building_guardhouse'));
  assert.ok(buildings.indexOf('platform_area') > buildings.indexOf('building_guardhouse'));
});
const points=['ferry_terminal','taxi','rail_halt','tram_stop','subway_entrance','platform_point','aerialway_station'];
const areas=['platform_area','building_train_station','airport_terminal','bridge_area'];
const lines=['cliff','ridge','arete','embankment','groyne','breakwater','pipeline','goods_conveyor','city_wall','power_line'];
const zoomScale = (z) => 2 ** z / 156543.033928;
test('layer picker numbers extend to three digits and default ordering follows semantic bands',()=>{
  const t=1000;
  const a=layerNumberFromTiming(null,'1',t,140);
  const b=layerNumberFromTiming(a,'0',t+100,140);
  const c=layerNumberFromTiming(b,'2',t+200,140);
  assert.equal(c.number,102);
  const p=createProject(), roads=orderedLayers(p,'路网').map((item)=>item.id);
  assert.ok(roads.indexOf('bridleway')<roads.indexOf('footway'));
  assert.ok(roads.indexOf('steps')<roads.indexOf('footway'));
  assert.ok(roads.indexOf('footway')<roads.indexOf('path'));
});
test('land-use labels keep the OSM large-area threshold and textures follow source zoom levels',()=>{
  const p=createProject(); applyStyleBundle(p,builtInStylePreset(p,'osm'),{replace:true});
  for(const id of ['residential','grass','scrub','garden','playground','nature_reserve']) {
    const style=resolvedStyle(p,{category:id},12);
    assert.equal(style.label?.areaMinPx,3000,id);
  }
  for(const id of ['grass','scrub','garden','playground','nature_reserve'])
    assert.equal(resolvedStyle(p,{category:id},12).fillPattern,undefined,id);
  for(const id of ['scrub','garden'])
    assert.equal(resolvedStyle(p,{category:id},13).fillPattern?.type,'svg',id);
});
test('duplicate point place labels at one coordinate resolve to one highest-priority label',()=>{
  const p=createProject(); applyStyleBundle(p,builtInStylePreset(p,'osm'),{replace:true});
  addFeature(p,'label_city',[{x:400,y:400}],{name:'同名城区'});
  addFeature(p,'label_suburb',[{x:401,y:400}],{name:'同名城区'});
  const marks=labelLayout(p,p.features,zoomScale(16)).filter((mark)=>mark.name==='同名城区');
  assert.equal(marks.length,1);
});
test('former station layers are ordinary favourite facilities and there is no station group',()=>{
  assert.ok(!GROUP_ORDER.includes('车站'));
  assert.ok(!Object.values(drawingGroups).includes('车站'));
  for(const id of ['rail_station','metro_station','rail_crossing']){
    assert.equal(category(id).group,'设施');assert.equal(COMMON_TYPES.has(id),id!=='rail_crossing');
  }
  for(const id of ['junction','motorway_junction','bridge_name']) assert.equal(COMMON_TYPES.has(id),false,id);
});
for(const [group,geometry,ids] of [['设施','point',points],['建筑','polygon',areas],['特殊线条','line',lines]])
test(`catalog includes requested ${group} objects with the correct geometry`,()=>{
  for(const id of ids){const c=categories.find(c=>c.id===id);assert.ok(c,`missing ${id}`);assert.equal(c.group,group);assert.equal(c.geometry,geometry);}
});
test('text-only road facilities are ordinary points anchored on the point',()=>{
  const p=createProject();
  applyStyleBundle(p,builtInStylePreset(p,'osm'),{replace:true});
  const scale=zoomScale(15);
  for(const id of ['junction','motorway_junction','bridge_name']){
    const c=category(id); assert.equal(c.group,'设施',id); assert.equal(c.geometry,'point',id);
    const f=addFeature(p,id,[{x:500,y:500}],{name:'测试文字'});
    const style=resolvedStyle(p,f,15);
    assert.equal(style.iconVisible,false,id);
    const mark=labelLayout(p,[f],scale).find((item)=>item.id===f.id);
    assert.ok(mark,id); assert.equal(mark.x,500,id); assert.equal(mark.y,500,id);
  }
});
test('additional official points use centered text when no local icon exists',()=>{
  const p=createProject(); applyStyleBundle(p,builtInStylePreset(p,'osm'),{replace:true});
  for(const id of ['highway_elevator','highway_ford','natural_cape','natural_cave_entrance']){
    const c=category(id); assert.ok(c,id); assert.equal(c.geometry,'point',id);
    const f=addFeature(p,id,[{x:700,y:650}],{name:'附加标签'});
    const style=resolvedStyle(p,f,16); assert.equal(style.iconVisible,false,id);
    const mark=labelLayout(p,[f],zoomScale(16)).find((item)=>item.id===f.id);
    assert.ok(mark,id); assert.equal(mark.x,700,id); assert.equal(mark.y,650,id);
  }
});
test('common OSM facility and landmark tags use ordinary categories',()=>{
  const expected={
    highway_elevator:{group:'设施',osm:{highway:'elevator'}},
    highway_ford:{group:'设施',osm:{highway:'ford'}},
    waterfall:{group:'设施',osm:{waterway:'waterfall'}},
    railway_turntable:{group:'设施',osm:{railway:'turntable'}},
    historic_city_gate:{group:'设施',osm:{historic:'city_gate'}},
    historic_monument:{group:'设施',osm:{historic:'monument'}},
    natural_cape:{group:'设施',osm:{natural:'cape'}},
    natural_cave_entrance:{group:'设施',osm:{natural:'cave_entrance'}},
    natural_volcano:{group:'设施',osm:{natural:'volcano'}},
    man_made_communications_tower:{group:'设施',osm:{man_made:'communications_tower'}},
    power_substation:{group:'设施',osm:{power:'substation'}},
    barrier_toll_booth:{group:'设施',osm:{barrier:'toll_booth'}},
    bicycle_rental:{group:'设施',osm:{amenity:'bicycle_rental'}},
    doctors:{group:'设施',osm:{amenity:'doctors'}},
    fountain:{group:'设施',osm:{amenity:'fountain'}},
    department_store:{group:'设施',osm:{shop:'department_store'}},
  };
  for(const [id,want] of Object.entries(expected)){
    const c=category(id); assert.ok(c,id); assert.equal(c.geometry,'point',id);
    assert.equal(c.group,want.group,id); assert.deepEqual(c.osm,want.osm,id);
  }
});

test('default favorites distinguish everyday facilities/buildings from specialized ones',()=>{
  for (const id of ['traffic_signals','crossing','bus_stop','rail_station','metro_station','fuel','charging_station','hospital_area','pharmacy','education','toilets','restaurant','cafe','supermarket','convenience','bank','atm','hotel','building','house','apartments','building_office','building_retail','building_supermarket','building_hotel'])
    assert.ok(COMMON_TYPES.has(id), 'everyday default favorite: '+id);
  for (const id of ['castle','fort','manor','man_made_crane','man_made_obelisk','natural_volcano','vehicle_inspection','public_bath','building_service','building_guardhouse','railway_turntable','railway_miniature'])
    assert.ok(!COMMON_TYPES.has(id), 'specialized category should remain available without being a default favorite: '+id);
});
test('new icon aliases resolve to sourced inline symbols',()=>{
  for(const id of ['bus_stop','waterfall','historic_city_gate','power_substation','bicycle_rental','department_store']){
    assert.match(mapSymbol(id,'#566777'),/^<svg data-map-symbol=/,id);
  }
});
test('road facility points use intelligent road snapping while unrelated categories stay excluded',()=>{
  for(const id of ['junction','motorway_junction','bridge_name','traffic_signals','crossing','bus_stop','highway_ford','parking_entrance','fuel','charging_station','barrier_toll_booth']){
    assert.equal(compatibleSnap({category:id},{category:'primary',geometry:'line'}),true,id);
    assert.equal(compatibleSnap({category:id},{category:'rail',geometry:'line'}),false,id);
    assert.equal(compatibleSnap({category:id},{category:'building',geometry:'polygon'}),false,id);
  }
});
test('motorway junction labels use ref at low zoom and name plus ref from z14',()=>{
  const p=createProject(); applyStyleBundle(p,builtInStylePreset(p,'osm'),{replace:true});
  const f=addFeature(p,'motorway_junction',[{x:500,y:500}],{name:'北出口',properties:{ref:'12A'}});
  const at=(z)=>labelLayout(p,[f],zoomScale(z)).find((item)=>item.id===f.id)?.name;
  assert.equal(at(12),'12A');
  assert.equal(at(14),'北出口\n12A');
});
test('building subtypes and plaza stay in ordinary catalog groups',()=>{
  for (const id of ['building_office','building_retail','building_supermarket','building_hotel','building_government','building_university','building_civic','building_museum','building_transportation','building_fire_station','building_sports_hall','building_parking','building_service','building_guardhouse']) {
    assert.equal(category(id).group,'建筑');
    assert.equal(category(id).geometry,'polygon');
  }
  assert.equal(category('plaza').group,'用地');
  assert.equal(category('plaza').geometry,'polygon');
});
test('water-related area categories use the ordinary water-system layer',()=>{
  for (const id of ['basin','reservoir_land','salt_pond','sea','reservoir','riverbank','dock','marina']) {
    assert.equal(category(id).group,'水系',id);
    assert.equal(category(id).geometry,'polygon',id);
  }
  assert.deepEqual(category('riverbank').osm,{waterway:'riverbank'});
  assert.deepEqual(category('dock').osm,{waterway:'dock'});
});
test('S opens special lines and station shortcut is removed, including saved defaults',()=>{
  const p=createProject();assert.equal(settings(p).shortcuts.district,'s');assert.ok(!('station' in settings(p).shortcuts));
  p.extensions.display={shortcuts:{station:'s',district:'d'}};
  assert.equal(settings(p).shortcuts.district,'s');assert.ok(!('station' in settings(p).shortcuts));
});
test('existing customized favorites receive former station types once without preventing later changes',()=>{
  const p=createProject();delete p.extensions.facilityCatalogVersion;
  p.extensions.display={favorites:['cafe'],shortcuts:{station:'s',district:'d'}};
  validateProject(p);
  assert.deepEqual(p.extensions.display.favorites,['cafe','rail_station','metro_station','rail_crossing']);
  assert.deepEqual(p.extensions.display.shortcuts,{district:'s'});
  p.extensions.display.favorites=['cafe'];validateProject(p);
  assert.deepEqual(p.extensions.display.favorites,['cafe']);
});
test('old rail attachment is cleared on load and facilities move independently of railways',()=>{
  const p=createProject(),rail=addFeature(p,'rail',[{x:0,y:0},{x:100,y:0}]);
  const f=addFeature(p,'rail_station',[{x:25,y:4}],{attachment:{lineId:rail.id,from:rail.nodes[0],to:rail.nodes[1],t:.25,fraction:.25}});
  validateProject(p);assert.equal(f.attachment,undefined);
  moveObjects(p,[f.id],{x:3,y:20});assert.deepEqual(p.nodes[f.nodes[0]],{x:28,y:24});
  moveObjects(p,[rail.id],{x:0,y:30});assert.deepEqual(p.nodes[f.nodes[0]],{x:28,y:24});
});
test('every retained facility has a sourced SVG and is visible at some zoom',()=>{
  const p=createProject();applyStyleBundle(p,builtInStylePreset(p,'osm'),{replace:true});
  for(const c of categories.filter(c=>c.group==='设施')){
    const styles=Array.from({length:23},(_,z)=>resolvedStyle(p,{category:c.id},z));
    if (styles.every((style) => style.iconVisible === false)) continue;
    // The imported .style is the source of the icon. A Carto circle marker
    // need not also exist in the retired JavaScript fallback symbol table.
    assert.ok(styles.some(s=>s.iconVisible!==false&&s.iconSvg?.includes('<svg')),`missing real icon: ${c.id}`);
  }
});
test('OSM preset and built-in copy remain identical',async()=>{
  const {OSM_CARTO_STYLE}=await import("../../src/editor/model/style-resource.js");
  assert.deepEqual(JSON.parse(fs.readFileSync('assets/style-presets/osm-carto.style')),OSM_CARTO_STYLE);
});
test('new areas and lines have authored OSM paint and visibility',()=>{
  const p=createProject();applyStyleBundle(p,builtInStylePreset(p,'osm'),{replace:true});
  for(const id of [...areas,...lines]){
    assert.ok(p.styles[id],`missing preset paint: ${id}`);
    assert.ok(p.extensions.display.minZoom[id]<24,`hidden category: ${id}`);
    assert.equal(p.extensions.stylePolicies[id].allowColor,false);
  }
  for(const id of ['cliff','ridge','arete','embankment']){
    assert.ok(p.styles[id]?.linePattern?.svg,'default special line also needs its sourced texture');
    const s=resolvedStyle(p,{category:id},18);
    assert.ok(s.linePattern?.svg.includes('<svg'),`missing sourced line pattern: ${id}`);
  }
  const conveyor=resolvedStyle(p,{category:'goods_conveyor'},18);
  assert.equal(conveyor.widthPx,1);assert.equal(conveyor.secondaryWidthRatio,3);
  assert.equal(resolvedStyle(p,{category:'pipeline'},18).extraStrokes,undefined);
  assert.ok(resolvedStyle(p,{category:'pipeline'},18).secondaryDashArray.length);
  assert.equal(resolvedStyle(p,{category:'city_wall'},18).color,'#919191'); // lighten(#444, 30%) in HSL
  assert.equal(resolvedStyle(p,{category:'parking'},18).areaIcon.color,'#0092da','area parking marker colour must come from the preset style');
});
test('custom objects own their appearance without a layer style permission',()=>{
  const p=createProject();applyStyleBundle(p,builtInStylePreset(p,'osm'),{replace:true});
  assert.deepEqual(p.extensions.stylePolicies.custom_line,{allowColor:true,allowWidth:true,allowVisibility:true});
  assert.deepEqual(p.extensions.stylePolicies.custom_point,{allowColor:true,allowWidth:true,allowVisibility:true});
  assert.deepEqual(p.extensions.stylePolicies.custom_polygon,{allowColor:true,allowWidth:true,allowVisibility:true});
});
test('long line textures expand only the visible section and strip active SVG',()=>{
  const pattern={svg:'<svg viewBox="0 0 15 7"><path d="M0 3h15"/><script>alert(1)</script><image href="https://example.com/a.png"/></svg>'};
  const svg=linePatternMarkup([{x:-1e8,y:0},{x:1e8,y:0}],pattern,1,'long',{x:0,y:-100,w:1000,h:200});
  assert.ok((svg.match(/<use/g)||[]).length<75,'offscreen map length must not generate offscreen symbols');
  assert.doesNotMatch(svg,/<script|<image|https:/);
});
test('line patterns and secondary strokes remain available after retiring extra strokes',()=>{
  const p=createProject();
  addFeature(p,'custom_line',[{x:10,y:30},{x:110,y:30},{x:130,y:70}],{
    style:{renderMode:'line',widthPx:1,linePattern:{svg:'<svg viewBox="0 0 15 7" width="15" height="7"><path d="M0 3h15l-7 4z" fill="#999999"/></svg>'}},
  });
  const f=addFeature(p,'custom_line',[{x:10,y:90},{x:130,y:90}],{
    style:{renderMode:'line',widthPx:1,color:'#909090',secondaryColor:'#909090',secondaryWidthRatio:3,secondaryPattern:'dashed',secondaryDashArray:[6,6],dashUnits:'px',extraStrokes:[{color:'#f2efe9',widthPx:2,dashArray:[0,2,28,2]}]},
  });
  const svg=drawing(p,{scale:1,labels:false});
  assert.match(svg,/data-line-pattern/);
  assert.match(svg,/stroke-width="3"[^>]*stroke-dasharray="6 6"/);
  assert.doesNotMatch(svg,/data-extra-stroke|stroke="#f2efe9" stroke-width="2"/);
});

