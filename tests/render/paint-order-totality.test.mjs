import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
globalThis.crypto??=webcrypto;
import {createProject,addFeature,categories} from '../../src/editor/model/model.js';
import {comparePaint,paintClass,preparedPaintOrder} from '../../src/editor/geometry/paint-order.js';
import {applyStyleBundle,builtInStylePreset}from'../../src/editor/model/style-io.js';
import {withStyleResolutionCache}from'../../src/editor/model/style-resolver.js';
import {drawing} from '../../src/editor/render/render.js';

test('background surfaces and physical grades form a transitive painter order',()=>{
  const features=[];
  for(const category of ['park','water','primary','building','rail','custom_line'])
    for(const structure of ['ground','tunnel','bridge'])for(const level of [-2,0,2])
      features.push({category,geometry:['park','water','building'].includes(category)?'polygon':'line',structure,level});
  for(const a of features)for(const b of features)if(comparePaint(a,b)<0)
    for(const c of features)if(comparePaint(b,c)<0)
      assert.ok(comparePaint(a,c)<=0,JSON.stringify({a,b,c}));
});

test('prepared painter ordering is identical across all presets, remapped planes and physical grades',()=>{
 const p=createProject(),features=[];
 for(const category of ['park','water','primary','building','rail','custom_line','boundary_level_6','label_city'])for(const structure of ['ground','bridge','tunnel']){
  const c=categories.find(c=>c.id===category);if(!c)continue;
  features.push({category,geometry:c.geometry,structure,level:features.length%3-1,style:category==='custom_line'?{paintClass:features.length%2?'administrative':'land'}:{}});
 }
 for(const preset of ['osm','gray','dark']){applyStyleBundle(p,builtInStylePreset(p,preset),{replace:true});for(const z of [9,14,19])withStyleResolutionCache(()=>{
  const compare=preparedPaintOrder(p,z);for(const a of features)for(const b of features)assert.equal(Math.sign(compare(a,b)),Math.sign(comparePaint(a,b,p,z)),`${preset} z${z} ${a.category}/${b.category}`);
 });}
});

test('water cannot paint over roads through a mixed-grade land-use sort cycle',()=>{
  const p=createProject();p.extensions.display.lodEnabled=false;
  const road=addFeature(p,'primary',[{x:0,y:100},{x:1000,y:100}]);
  const land=addFeature(p,'park',[{x:0,y:0},{x:1000,y:0},{x:1000,y:500},{x:0,y:500}],{level:2});
  const water=addFeature(p,'water',[{x:200,y:0},{x:700,y:0},{x:700,y:500},{x:200,y:500}]);
  for(const features of [[road,land,water],[water,road,land],[land,water,road]]) {
    p.features=features;
    const svg=drawing(p,{scale:1,labels:false,references:false});
    assert.ok(svg.indexOf(`data-id="${water.id}"`)<svg.indexOf(`data-id="${road.id}"`),'water must be painted before the road in every insertion order');
  }
});

test('a road batch cannot pull high roads underneath an intervening building',()=>{
  const p=createProject();p.extensions.display.lodEnabled=false;
  const low=addFeature(p,'primary',[{x:0,y:100},{x:1000,y:100}],{level:-1});
  const high=addFeature(p,'primary',[{x:0,y:200},{x:1000,y:200}],{level:1});
  const building=addFeature(p,'building',[{x:100,y:0},{x:700,y:0},{x:700,y:500},{x:100,y:500}],{level:0});
  const svg=drawing(p,{scale:1,labels:false});
  assert.ok(svg.indexOf(`data-id="${low.id}"`)<svg.indexOf(`data-id="${building.id}"`));
  assert.ok(svg.indexOf(`data-id="${building.id}"`)<svg.indexOf(`data-id="${high.id}"`));
});

test('railway editing uses the normal top plane above icons and below labels', () => {
  const p = createProject();
  p.extensions.display.lodEnabled = false;
  for (const category of ['rail', 'traffic_signals', 'building']) p.extensions.display.styleRanges[category] = [];
  p.styles.rail.paintClass = 'entity';
  p.styles.traffic_signals.paintClass = 'marker';
  const rail = addFeature(p, 'rail', [{ x: 0, y: 100 }, { x: 1000, y: 100 }]);
  const icon = addFeature(p, 'traffic_signals', [{ x: 420, y: 100 }]);
  const label = addFeature(p, 'label_city', [{ x: 650, y: 100 }], { name: 'Proof' });
  const building = addFeature(p, 'building', [{ x: 100, y: 0 }, { x: 700, y: 0 }, { x: 700, y: 500 }, { x: 100, y: 500 }], { level: 2 });
  const context = { railwayEditing: true };
  assert.equal(paintClass(rail, p, 19), 'entity');
  assert.equal(paintClass(rail, p, 19, context), 'top');
  for (const feature of [icon, building]) {
    assert.ok(comparePaint(rail, feature, p, 19) < 0);
    assert.ok(comparePaint(rail, feature, p, 19, context) > 0);
  }
  const svg = drawing(p, { scale: 4, ...context });
  const top = svg.indexOf('data-top-paint');
  const indexOf = (feature, attribute = 'data-id') => svg.indexOf(`${attribute}="${feature.id}"`);
  assert.ok(indexOf(icon) >= 0 && indexOf(icon) < top);
  assert.ok(indexOf(building) >= 0 && indexOf(building) < top);
  assert.ok(top >= 0 && indexOf(rail) > top);
  assert.ok(indexOf(label, 'data-label') > indexOf(rail));
  assert.equal(p.styles.rail.paintClass, 'entity', 'edit mode only affects the view');
});

test('every catalog layer uses the same background surface rule at all physical grades',()=>{
  const water={category:'water',geometry:'polygon',structure:'bridge',level:20},
    land={category:'park',geometry:'polygon',structure:'bridge',level:20};
  for(const c of categories)for(const structure of ['ground','bridge','tunnel'])for(const level of [-20,0,20]) {
    const f={category:c.id,geometry:c.geometry,structure,level};
    if(!['水系','用地'].includes(c.group))assert.ok(comparePaint(water,f)<0,`${c.id} ${structure}/${level} is behind water`);
    if(c.group!=='用地')assert.ok(comparePaint(land,f)<0,`${c.id} ${structure}/${level} is behind land`);
  }
});
