import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { createProject, addFeature } from '../../src/editor/model/model.js';
import { resolvedStyle, resolvedTextStyle, withStyleResolutionCache } from '../../src/editor/model/style-resolver.js';
import { settings } from '../../src/editor/state/settings.js';
import { describeChange } from '../../src/editor/state/history-labels.js';
import { drawing } from '../../src/editor/render/render.js';
import { VectorTileCache } from '../../src/editor/render/tiles.js';

test('history additions use linear identity lookup, not a scan of every other feature', () => {
  const features = Array.from({length: 1800}, (_, i) => ({id: 'f'+i, nodes: []}));
  const before = JSON.stringify({features}), after = JSON.stringify({features: [...features, {id: 'new', nodes: []}]});
  const original = Array.prototype.some; let visits = 0;
  Array.prototype.some = function (predicate, receiver) {
    return original.call(this, (...args) => { visits++; return predicate.apply(receiver, args); });
  };
  try {
    assert.equal(describeChange(before, after), '新增 1 个对象');
    assert.ok(visits < features.length * 3, 'quadratic comparison visited '+visits+' features');
  } finally { Array.prototype.some = original; }
});

test('one render shares authored layer resolution across all objects, then observes the next edit', () => {
  const p = createProject(), layer = p.styles.primary;
  let reads = 0;
  Object.defineProperty(p.styles, 'primary', {configurable: true, get() { reads++; return layer; }});
  const features = Array.from({length: 120}, (_, i) => addFeature(p, 'primary', [{x:i,y:0},{x:i,y:100}], {name:'道路'+i}));
  reads = 0;
  const expected = features.map(f => ({paint: resolvedStyle(p,f,16), text: resolvedTextStyle(p,f,16)}));
  reads = 0;
  const actual = withStyleResolutionCache(() => features.map(f => ({paint: resolvedStyle(p,f,16), text: resolvedTextStyle(p,f,16)})));
  assert.deepEqual(actual, expected, 'sharing must preserve every resolved property');
  assert.ok(reads < 30, 'same layer was read '+reads+' times in one frame');
  layer.color = '#123456'; layer.label.color = '#654321';
  const next = withStyleResolutionCache(() => ({paint: resolvedStyle(p,features[0],16), text:resolvedTextStyle(p,features[0],16)}));
  assert.equal(next.paint.color, '#123456'); assert.equal(next.text.color, '#654321');
});

test('settings are shared only within a synchronous render, including derived project views', () => {
  const p = createProject(), view = {...p};
  withStyleResolutionCache(() => {
    assert.strictEqual(settings(p), settings(p));
    assert.strictEqual(settings(p), settings(view));
  });
  p.extensions.display.arrowMinZoom = 15;
  assert.equal(withStyleResolutionCache(() => settings(p)).arrowMinZoom, 15);
  p.extensions.display.arrowMinZoom = 19;
  assert.equal(withStyleResolutionCache(() => settings(p)).arrowMinZoom, 19);
});

test('point and text edits reuse geometry while collision layout and icons stay identical to a full render', () => {
  const p=createProject(), cache=new VectorTileCache();
  addFeature(p,'primary',[{x:0,y:100},{x:2000,y:100}],{name:'主路'});
  addFeature(p,'water',[{x:0,y:0},{x:2000,y:0},{x:2000,y:500},{x:0,y:500}]);
  let parts; const options={scale:2,cache,geometryRevision:1,sceneParts:value=>parts=value};
  drawing(p,{...options,revision:1});
  assert.ok(parts?.geometry,'renderer exposes retained geometry separately from decorations');
  const geometry=parts.geometry;
  const point=addFeature(p,'custom_point',[{x:200,y:100}],{name:'新设施'});
  for(const name of ['新设施','改名','']) {
    point.name=name;
    const html=drawing(p,{...options,revision:name||3});
    assert.equal(html,drawing(p,{scale:2}), 'retained painting must preserve all labels, collisions and paint order');
    assert.equal(parts.geometry,geometry, 'a point edit cannot require rebuilding roads or polygons');
  }
  assert.equal(cache.stats.paintBuilds,1);
  p.nodes[p.features[0].nodes[0]].x=80;
  const updated=drawing(p,{...options,revision:4,geometryRevision:2});
  assert.equal(updated,drawing(p,{scale:2}));
  assert.equal(cache.stats.paintBuilds,2,'geometry changes must invalidate retained paint');
});

test('icon-only point appends retain the exact label layout and named appends rebuild it', () => {
  const p = createProject(), cache = new VectorTileCache();
  p.extensions.display.lodEnabled = false;
  addFeature(p, 'primary', [{ x: 10, y: 100 }, { x: 500, y: 100 }], { name: 'Main Road' });
  const options = { scale: 2, viewport: { x: 0, y: 0, w: 700, h: 400 }, geometryRevision: 1 };
  drawing(p, { ...options, cache, revision: 1 });
  const original = cache.retainedLabels.decorations;
  addFeature(p, 'custom_point', [{ x: 180, y: 100 }]);
  assert.equal(cache.appendSourcePoints(p, 2), true);
  const updated = drawing(p, { ...options, cache, revision: 2, appendingPoints: true });
  assert.equal(cache.retainedLabels.decorations, original);
  assert.equal(updated, drawing(p, { ...options, cache: new VectorTileCache(), revision: 2 }));
  addFeature(p, 'bridge_name', [{ x: 190, y: 110 }], { name: 'Bridge' });
  assert.equal(cache.appendSourcePoints(p, 3), true);
  const named = drawing(p, { ...options, cache, revision: 3, appendingPoints: true });
  assert.notEqual(cache.retainedLabels.decorations, original);
  assert.equal(named, drawing(p, { ...options, cache: new VectorTileCache(), revision: 3 }));
});

test('point insertion retains the source tree and updates point ownership and candidates', () => {
  const p=createProject(),cache=new VectorTileCache(),viewport={x:0,y:0,w:1000,h:1000};
  addFeature(p,'primary',[{x:0,y:100},{x:2000,y:100}]);
  cache.sourceView(p,1,1,viewport); const tree=cache.sourceIndex;
  const point=addFeature(p,'custom_point',[{x:200,y:100}]);
  assert.equal(typeof cache.appendSourcePoints,'function');
  assert.equal(cache.appendSourcePoints(p,2),true);
  const next=cache.sourceView(p,2,1,viewport);
  assert.strictEqual(cache.sourceIndex,tree);
  assert.ok(next.project.features.includes(point));
  assert.ok(cache.sourceNodeOwners.get(point.nodes[0]).has(point.id));
  assert.equal(cache.sourceById.get(point.id),point);
  const line=addFeature(p,'primary',[{x:0,y:0},{x:100,y:100}]);
  assert.equal(cache.appendSourcePoints(p,3),false,'non-point geometry must use complete source invalidation');
  assert.ok(line);
});

test('pointer hit queries build the source index without assembling a render tile', () => {
  const p = createProject(), cache = new VectorTileCache();
  p.extensions.display.lodEnabled = false;
  const sea = addFeature(p, 'sea', [{ x: 0, y: 0 }, { x: 500, y: 0 }, { x: 500, y: 500 }, { x: 0, y: 500 }]);
  const query = { x: 30, y: -4, x2: 40, y2: 4 };
  assert.deepEqual(cache.querySource(p, 1, 2, query), [sea]);
  assert.ok(cache.sourceIndex);
  assert.equal(cache.sourceViews.size, 0);
  assert.ok(cache.sourceView(p, 1, 2, { x: 0, y: 0, w: 80, h: 80 }).project.features.includes(sea));
  assert.equal(cache.sourceViews.size, 1);
});

test('arrow avoidance indexes are constructed only when arrows can be drawn', () => {
  const p=createProject(),cache=new VectorTileCache();
  addFeature(p,'primary',[{x:0,y:0},{x:2000,y:0}],{direction:1});
  const entry=cache.layout(p,1,2**14/156543.033928);
  assert.equal(entry.roadIndex,null,'hidden arrows must not build their index');
  cache.query(entry,null,2**18/156543.033928);
  assert.ok(entry.roadIndex,'crossing the arrow threshold must build the ordinary avoidance index');
});

test('a draft text outside its icon range stays visible without changing the source project', () => {
  const p=createProject();
  const f=addFeature(p,'custom_text',[{x:200,y:200}],{name:'',display:{minZoom:19},label:{minZoom:0}});
  const options={scale:2**14/156543.033928,viewport:{x:0,y:0,w:2000,h:2000}};
  const expected=drawing({...p,features:[{...f,name:'输入中'}]},options);
  const actual=drawing(p,{...options,labelDraft:{id:f.id,name:'输入中'}});
  assert.equal(actual,expected);
  assert.equal(f.name,'','transient text must stay outside history and saved data');
});

test('arrow painting and lazy avoidance work use the same configurable zoom threshold',()=>{
  const p=createProject();
  addFeature(p,'primary',[{x:0,y:0},{x:12000,y:0}],{properties:{oneway:'yes'}});
  const scale=2**15/156543.033928;
  p.extensions.display.arrowMinZoom=15;
  assert.match(drawing(p,{scale,labels:false}),/data-direction=/);
  p.extensions.display.arrowMinZoom=17;
  assert.doesNotMatch(drawing(p,{scale,labels:false}),/data-direction=/);
});
