import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { COMMON_TYPES } from '../../src/editor/model/catalog.js';
import { categories } from '../../src/editor/model/model.js';
import { orderedLayers } from '../../src/editor/ui/layer-picker.js';

test('catalog is an explicit, readable list without patch helpers', () => {
  const source = fs.readFileSync('src/editor/model/catalog.js', 'utf8');
  assert.doesNotMatch(source, /polygonSet\s*=/);
  assert.doesNotMatch(source, /const\s+area\s*=/);
  assert.doesNotMatch(source, /const\s+point\s*=/);
});

test('catalog contains metadata only; paint and display values belong to style files', () => {
  const source = fs.readFileSync('src/editor/model/catalog.js', 'utf8');
  assert.doesNotMatch(source, /\b(?:width|widthM|widthPx|minZoom|maxZoom|pattern|dash(?:Length|Gap|Array|Phase)|color|edgeColor|screenFloorPx)\s*:/);
  for (const item of categories) {
    for (const key of ['width', 'widthM', 'widthPx', 'minZoom', 'maxZoom', 'pattern', 'dashLength', 'dashGap', 'dashArray', 'dashPhase', 'color', 'edgeColor', 'screenFloorPx']) {
      assert.equal(Object.prototype.hasOwnProperty.call(item, key), false, `${item.id} still owns style key ${key}`);
    }
  }
});

test('rare railway facilities are not common defaults and major groups stay ordered', () => {
  assert.equal(COMMON_TYPES.has('railway_turntable'), false);
  assert.equal(COMMON_TYPES.has('railway_miniature'), false);
  const order = (id) => categories.find((item) => item.id === id)?.order;
  assert.ok(order('building') < order('platform_area'));
  assert.ok(order('junction') < order('platform_area'));
  assert.ok(order('plaza') < order('junction'));
});

test('the school land-use layer follows university with the same category id and OSM tag', () => {
  const layers = orderedLayers({ extensions: {} }, '用地');
  const university = layers.findIndex(layer => layer.id === 'university');
  assert.equal(layers[university + 1].name, '学校');
  assert.equal(layers[university + 1].id, 'education');
  assert.equal(layers[university + 1].osm.amenity, 'school');
});
