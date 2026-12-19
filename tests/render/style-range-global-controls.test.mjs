import test from 'node:test';
import assert from 'node:assert/strict';
import { authoredRangeChoices, rangeChoicesFromControls, styleOpacityLabel } from '../../src/editor/ui/style-range-controls.js';

test('the range menu follows the global control order, types and bounds', () => {
  const sections = [
    [
      { id: 'paintClass', label: '遮挡优先级', options: [['land', '用地']] },
      { id: 'opacity', label: '不透明度 / %', type: 'number', min: 0, max: 100 },
    ],
    [
      { id: 'texture', label: '纹理', options: [['solid', '纯色'], ['svg', '自定义纹理'], ['hatch', '水平线']] },
      { id: 'textureSvg', label: 'SVG 纹理', type: 'textarea' },
      { id: 'textureWidth', label: '平铺宽度 / px', type: 'number', min: 0.01 },
    ],
    [
      { id: 'refSize', label: '编号字号 / px', type: 'number' },
      { id: 'labelWeight', label: '文字粗细', options: [['400', '常规'], ['700', '粗体']] },
    ],
  ];
  const bindings = [
    { key: 'paintClass', path: ['paintClass'] },
    { key: 'opacity', path: ['opacity'] },
    { key: 'textureWidth', path: ['fillPattern', 'width'] },
    { key: 'refSize', path: ['roadRef', 'sizePx'] },
    { key: 'labelWeight', path: ['label', 'weight'] },
  ];
  const choices = rangeChoicesFromControls(sections, bindings);
  assert.deepEqual(choices.map(([path, , type]) => [path, type]), [
    ['opacity', 'percent'], ['fillPattern.type', 'select'], ['fillPattern.width', 'number'],
    ['label.weight', 'select-number'],
  ]);
  assert.deepEqual(choices[1][3].map(([id]) => id), ['solid', 'hatch']);
  assert.equal(choices[2][4].min, 0.01);
  assert.equal(choices[0][4].max, 100);
});

test('a range path shared by two global controls is offered once', () => {
  const fields = [[{ id: 'offset', label: '距离' }, { id: 'labelOffset', label: '偏移' }]];
  const bindings = fields.flat().map(({ id }) => ({ key: id, path: ['label', 'offsetPx'] }));
  assert.deepEqual(rangeChoicesFromControls(fields, bindings).map(([key, label]) => [key, label]),
    [['label.offsetPx', '距离']]);
});

test('global-only road reference fields stay hidden from legacy ranges', () => {
  const range = {
    style: {
      roadRef: { sizePx: 8 },
      structureStyles: { bridge: { customMetric: { active: true } } },
    },
  };
  const regular = authoredRangeChoices(range, '');
  const bridge = authoredRangeChoices(range, 'bridge');
  assert.deepEqual(regular, []);
  assert.deepEqual(bridge.map(([key]) => key), ['customMetric.active']);
});

test('all opacity paths have the same percent presentation in global and range controls', () => {
  const paths = ['opacity', 'areaStrokeOpacity', 'casingOpacity', 'label.opacity', 'areaIcon.opacity',
    'fillPattern.opacity', 'fillPattern.backgroundOpacity'];
  const bindings = paths.map(path => ({ key: path, path: path.split('.') }));
  const fields = paths.map(path => ({ id: path, type: 'number', label: styleOpacityLabel(path), min: 0, max: 100 }));
  const style = { opacity: .26, areaStrokeOpacity: .27, casingOpacity: .28, label: { opacity: .3 },
    areaIcon: { opacity: .2 }, fillPattern: { opacity: .4, backgroundOpacity: .5 } };
  for (const choices of [rangeChoicesFromControls([fields], bindings), authoredRangeChoices({ style }, '')]) {
    assert.equal(choices.length, paths.length);
    for (const [path, label, type] of choices) {
      assert.ok(paths.includes(path));
      assert.match(label, /不透明度 \/ %$/);
      assert.equal(type, 'percent');
    }
  }
});
