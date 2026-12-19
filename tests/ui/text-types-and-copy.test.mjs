import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { createProject, addFeature, categories, category, validateProject } from '../../src/editor/model/model.js';
import {
  objectAppearanceFromCategory,
  applyObjectStyleEdit,
  applyLayerStyleEdit,
} from '../../src/editor/model/layer-style-edit.js';
import { resolvedTextStyle, resolvedStyle } from '../../src/editor/model/style-resolver.js';
import { zoomRangeDimensions } from '../../src/editor/ui/layer-style-editor.js';
import { drawing } from '../../src/editor/render/render.js';
import { mapSymbol } from '../../src/editor/render/map-symbols.js';
test('place text has the same icon dimensions as point symbols', () => {
  for (const c of categories.filter((c) => c.group === '标记' && c.type === 'text')) {
    assert.ok(zoomRangeDimensions(c).some(([key]) => key === 'iconSizePx'));
  }
  assert.equal(category('custom_text')?.type, 'text');
  const waterfall = category('waterfall');
  assert.equal(waterfall.group, '设施');
  assert.equal(waterfall.type, 'point');
  assert.ok(zoomRangeDimensions(waterfall).some(([key]) => key === 'iconSizePx'));
});
test('all icon-backed point appearances carry their shape to custom points', () => {
  const p = createProject();
  const failures = [];
  for (const c of categories.filter((c) => c.geometry === 'point' && c.group !== '标记' && c.group !== '自定义')) {
    const appearance = objectAppearanceFromCategory(p, c.id);
    if (mapSymbol(c.id, appearance.style.color) && !appearance.style.iconSvg) failures.push(c.id);
    const f = addFeature(p, 'custom_point', [{ x: 100, y: 100 }]);
    applyObjectStyleEdit(f, appearance);
    validateProject(p);
    p.features = [];
  }
  assert.deepEqual(failures, [], 'category-only renderer icons must be included in copied appearance');
});
test('a text layer can set text color independently of the icon color at a zoom range', () => {
  const p = createProject(),
    f = addFeature(p, 'label_suburb', [{ x: 200, y: 200 }], { name: '文字' });
  const ranges = [{ minZoom: 15, maxZoom: 18, style: { color: '#ff2200', label: { color: '#000000', sizePx: 20 } } }];
  applyLayerStyleEdit(p, 'label_suburb', {
    style: { color: '#ff2200', label: { color: '#000000' } },
    styleRanges: ranges,
    minZoom: 0,
    policies: { allowColor: false },
  });
  assert.equal(resolvedTextStyle(p, f, 16).color, '#000000');
  assert.equal(resolvedStyle(p, f, 16).color, '#ff2200');
});
test('custom text draws text only, saves and retains text style independently', () => {
  const p = createProject(),
    f = addFeature(p, 'custom_text', [{ x: 200, y: 200 }], {
      name: '自定义文本',
      style: { color: '#af1234', label: { sizePx: 22, color: '#000000' } },
    });
  validateProject(p);
  assert.equal(resolvedTextStyle(p, f, 18).color, '#000000');
  const svg = drawing(p, { scale: 1 });
  assert.match(svg, /自定义文本/);
  assert.doesNotMatch(svg, new RegExp('data-id="' + f.id + '"'));
  assert.equal(resolvedStyle(p, f, 18).color, '#af1234');
});
test('applying a custom point text style overrides stale label paint while retaining unrelated placement', () => {
  const p = createProject(),
    f = addFeature(p, 'custom_point', [{ x: 200, y: 200 }], {
      name: '名字',
      label: { color: '#ff0000', sizePx: 30, angle: 17 },
    });
  applyObjectStyleEdit(f, { style: { color: '#334455', label: { color: '#000000', sizePx: 12 } } });
  assert.equal(resolvedTextStyle(p, f, 18).sizePx, 12);
  assert.equal(resolvedTextStyle(p, f, 18).color, '#000000');
  assert.equal(resolvedTextStyle(p, f, 18).angle, 17);
});
test('new custom points remember the complete appearance, without affecting explicit imported styles', () => {
  const p = createProject(),
    first = addFeature(p, 'custom_point', [{ x: 100, y: 100 }], {
      style: { color: '#112233' },
      label: { sizePx: 21 },
      styleRanges: [{ minZoom: 15, maxZoom: 24, style: { iconSizePx: 30 } }],
      display: { minZoom: 10 },
    });
  const next = addFeature(p, 'custom_point', [{ x: 200, y: 200 }]);
  assert.deepEqual(next.styleRanges, first.styleRanges);
  assert.deepEqual(next.label, first.label);
  assert.deepEqual(next.display, first.display);
  next.styleRanges[0].style.iconSizePx = 12;
  assert.equal(first.styleRanges[0].style.iconSizePx, 30);
  const imported = addFeature(p, 'custom_point', [{ x: 300, y: 300 }], { style: { color: '#abcdef' } });
  assert.equal(imported.styleRanges, undefined);
});
test('copied point zoom icons retain their authored colors but follow later object color edits', () => {
  const p = createProject();
  for (const id of ['atm', 'rail_station', 'metro_station']) {
    const appearance = objectAppearanceFromCategory(p, id);
    const original = p.extensions.display.styleRanges[id];
    assert.deepEqual(
      appearance.styleRanges.map((r) => r.style.color),
      original.map((r) => r.style.color),
    );
    for (const range of appearance.styleRanges.filter((r) => r.style.iconSvg))
      assert.match(range.style.iconSvg, /currentColor/, id);
  }
});
test('legacy place object colors and zoom colors survive the text type migration', () => {
  const p = createProject();
  delete p.extensions.display.pointTextStyleVersion;
  p.extensions.stylePolicies.label_suburb = { allowColor: true, allowStyle: true };
  const f = addFeature(p, 'label_suburb', [{ x: 100, y: 100 }], {
    name: '旧颜色',
    style: { label: { color: '#112233' } },
    label: { color: '#445566' },
    styleRanges: [{ minZoom: 15, maxZoom: 17, style: { label: { color: '#778899' } } }],
  });
  validateProject(p);
  assert.equal(resolvedTextStyle(p, f, 14).color, '#445566');
  assert.equal(resolvedTextStyle(p, f, 16).color, '#778899');
  assert.equal(f.label.color, undefined);
});
