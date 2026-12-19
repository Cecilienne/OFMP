import test from 'node:test';import assert from 'node:assert/strict';import{webcrypto}from'node:crypto';globalThis.crypto??=webcrypto;
import{HistoryCodec}from'../../src/editor/state/history-codec.js';
import { createProject, addFeature } from '../../src/editor/model/model.js';
test('acknowledged history assets compress without discarding identities or content',()=>{
  const codec=new HistoryCodec(),values=Array.from({length:35},(_,i)=>JSON.stringify({version:i,points:Array.from({length:12000},(_,j)=>[j,j%31,i])})),ids=values.map(v=>codec.intern(v));
  const before=codec.stats();codec.acknowledge(ids);codec.compactAcknowledged();const after=codec.stats();
  assert.equal(after.assets,before.assets);assert.equal(after.compressedAssets,35);assert.ok(after.assetResidentBytes<before.assetResidentBytes*.35);
  for(let i=0;i<values.length;i++){assert.equal(codec.assets.get(ids[i]),values[i]);assert.equal(codec.intern(values[i]),ids[i]);}
  assert.equal(Object.keys(codec.unsent()).length,0);assert.equal(Object.fromEntries(codec.assets)[ids[0]],values[0]);codec.reset();assert.equal(codec.stats().assets,0);
});

test('point history reuses paths and restores escaped assets, new nodes and drawing defaults', () => {
  const project = createProject(), codec = new HistoryCodec();
  const note = ('地图"\\'.repeat(750));
  const line = addFeature(project, 'primary', [{ x: 10, y: 25 }, { x: 700, y: 25 }]);
  line.extensions.auditNote = note;
  const before = codec.capture(project);
  const point = addFeature(project, 'custom_point', [{ x: 43, y: 67 }]);
  point.name = note;
  project.defaults.custom_point = { name: '当前默认值' };
  const after = codec.capture(project, { pointOnly: true });
  assert.equal(codec.restore(before).features.length, 1);
  const restored = codec.restore(after);
  assert.deepEqual(restored.nodes[point.nodes[0]], project.nodes[point.nodes[0]]);
  assert.equal(restored.features[0].extensions.auditNote, note);
  assert.equal(restored.features[1].name, note);
  assert.deepEqual(restored.defaults.custom_point, project.defaults.custom_point);
});

test('successive road widths and point appends each restore their own geometry and drawing defaults', () => {
  const project = createProject(), codec = new HistoryCodec();
  const road = addFeature(project, 'primary', [{ x: 15, y: 25 }, { x: 550, y: 29 }]);
  const before = codec.capture(project);
  road.style = { ...road.style, widthM: 14 };
  project.defaults.primary = { style: { widthM: 14 } };
  const width = codec.capture(project, { styleFeatureIds: [road.id] });
  const point = addFeature(project, 'custom_point', [{ x: 43, y: 67 }]);
  const drawn = codec.capture(project, { pointOnly: true, appendOnly: true });
  assert.notEqual(codec.restore(before).features[0].style.widthM, 14);
  assert.equal(codec.restore(width).features[0].style.widthM, 14);
  assert.equal(codec.restore(width).features.length, 1);
  const restored = codec.restore(drawn);
  assert.equal(restored.features[0].style.widthM, 14);
  assert.equal(restored.defaults.primary.style.widthM, 14);
  assert.deepEqual(restored.nodes, project.nodes);
  assert.equal(restored.features[1].id, point.id);
});
