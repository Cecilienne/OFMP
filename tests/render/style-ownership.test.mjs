import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { createProject, addFeature, validateProject, category } from "../../src/editor/model/model.js";
import { resolvedStyle, resolvedTextStyle, objectPropertyAllowed } from "../../src/editor/model/style-resolver.js";
import { applyLayerStyleEdit } from "../../src/editor/model/layer-style-edit.js";
import { labelLayout, labelVisibleAtZoom } from "../../src/editor/render/tiles.js";
import { roadScreenFloor } from '../../src/editor/render/road-width.js';

test('place display thresholds survive load and override only that place', () => {
  const p = createProject();
  const a = addFeature(p, 'label_city', [{x:100,y:100}], {name:'单独设置'});
  const b = addFeature(p, 'label_city', [{x:200000,y:100}], {name:'图层默认'});
  p.styles.label_city = {label:{minZoom:6,maxZoom:20}};
  a.display = {minZoom:10,maxZoom:12};
  const loaded = validateProject(JSON.parse(JSON.stringify(p)));
  const place = loaded.features.find(f=>f.id===a.id);
  assert.deepEqual(place.display,{minZoom:10,maxZoom:12});
  assert.equal(resolvedTextStyle(loaded,place,11).minZoom,10);
  assert.equal(resolvedTextStyle(loaded,place,11).maxZoom,12);
  assert.equal(resolvedTextStyle(loaded,loaded.features.find(f=>f.id===b.id),11).minZoom,6);
  for(const z of [9,11,13]) {
    const ids=labelLayout(loaded,loaded.features,2**z/156543.033928).map(f=>f.id);
    assert.equal(ids.includes(a.id),z===11,'place range at z'+z);
  }
});

function fixture(policy = {}) {
  const p = createProject();
  const f = addFeature(p, 'primary', [{ x: 0, y: 0 }, { x: 300, y: 0 }]);
  p.styles.primary = { widthUnits:'m',roadWidthPreset:'primary',color: '#ff8800', edgeColor: '#aa6600', pattern: 'solid',
    structureStyles: { bridge: { color: '#ffaa00', edgeColor: '#000000' } },
    label: { sizePx: 11, color: '#444444', spacingPx: 250, offsetPx: 0, angle: 0, allowOverlap: false } };
  p.extensions.stylePolicies = { primary: policy };
  p.extensions.display ??= {};
  return { p, f };
}

test('uniform paint does not remove object endpoint controls absent from the layer style', () => {
  const { p, f } = fixture({ allowStyle: false, allowColor: false, allowWidth: true });
  f.style = { startCap: 'square', endCap: 'butt', widthM: 28 };
  assert.equal(objectPropertyAllowed(p, f, 'startCap'), true);
  assert.equal(objectPropertyAllowed(p, f, 'endCap'), true);
  assert.equal(resolvedStyle(p, f).startCap, 'square');
  assert.equal(resolvedStyle(p, f).endCap, 'butt');
  assert.equal(resolvedStyle(p, f).widthM, 28);
  p.styles.primary.startCap = 'round';
  assert.equal(objectPropertyAllowed(p, f, 'startCap'), true);
  assert.equal(resolvedStyle(p, f).startCap, 'square');
});

test('cartographic floors belong to uniform paint, independently of editable metric width', () => {
  const {p,f}=fixture({allowStyle:false,allowWidth:true});
  f.style={widthM:28,screenFloorPx:.7,structureStyles:{tunnel:{screenFloorPx:.4}}};
  assert.equal(objectPropertyAllowed(p,f,'widthM'),true);
  assert.equal(objectPropertyAllowed(p,f,'screenFloorPx'),false);
  assert.equal(resolvedStyle(p,f,12).widthM,28);
  assert.equal(resolvedStyle(p,f,12).roadWidthPreset,'primary');
  assert.equal(roadScreenFloor(p,f,2**12/156543.033928),1.8);
  p.styles.primary.screenFloorPx=2;
  assert.equal(resolvedStyle(p,f,12).screenFloorPx,2);
  f.structure='tunnel';
  assert.equal(resolvedStyle(p,f,12).screenFloorPx,2);
  const custom = addFeature(p, 'custom_line', [{ x: 0, y: 10 }, { x: 300, y: 10 }], {
    structure: 'tunnel', style: { structureStyles: { tunnel: { screenFloorPx: .4 } } },
  });
  assert.equal(resolvedStyle(p,custom,12).screenFloorPx,.4);
});

test('independent colour permission survives locked line style', () => {
  const { p, f } = fixture({ allowStyle: false, allowColor: true });
  f.style = { color: '#009900', pattern: 'dashed' };
  assert.equal(resolvedStyle(p, f).color, '#009900');
  assert.equal(resolvedStyle(p, f).pattern, 'solid');
});

for (const key of ['color', 'edgeColor', 'innerColor', 'secondaryColor', 'sleeperColor', 'haloColor']) {
  test(`uniform colour applies inside object structure branch: ${key}`, () => {
    const { p, f } = fixture({ allowColor: false, allowStyle: true });
    f.structure = 'bridge';
    p.styles.primary.structureStyles.bridge[key] = '#123456';
    f.style = { structureStyles: { bridge: { [key]: '#ff0000' } } };
    assert.equal(resolvedStyle(p, f)[key], '#123456');
  });
}

test('independent colour permission covers the object but cannot enable hidden structure overrides', () => {
  const { p, f } = fixture({ allowColor: true });
  f.structure = 'bridge';
  f.style = { structureStyles: { bridge: { color: '#00aa00', pattern: 'dotted' } } };
  assert.equal(objectPropertyAllowed(p, f, 'color', { structure: 'bridge' }), false);
  assert.equal(resolvedStyle(p, f).color, '#ffaa00');
  f.style.color = '#00bb00';
  assert.equal(resolvedStyle(p, f).color, '#00bb00');
  assert.equal(resolvedStyle(p, f).pattern, 'solid');
  const custom = addFeature(p, 'custom_line', [{ x: 0, y: 10 }, { x: 300, y: 10 }], { structure: 'bridge', style: f.style });
  assert.equal(resolvedStyle(p, custom).color, '#00aa00');
});

for (const key of ['spacingPx', 'offsetPx', 'angle', 'allowOverlap']) {
  test(`locked label layout ignores stale object override: ${key}`, () => {
    const { p, f } = fixture({ allowStyle: false });
    f.label = { [key]: key === 'allowOverlap' ? true : 999 };
    assert.equal(resolvedTextStyle(p, f)[key], p.styles.primary.label[key]);
  });
}

test('label priority switches scope without unlocking other text paint', () => {
  const { p, f } = fixture({ allowColor: true });
  const policy = p.extensions.stylePolicies.primary;
  p.styles.primary.rangeInheritance = 'defaults';
  p.styles.primary.label.priority = 39;
  p.extensions.display.styleRanges.primary = [{
    minZoom: 15, maxZoom: 18, style: { label: { priority: 66, spacingPx: 180, offsetPx: -8 } },
  }];
  f.label = { color: '#ff0000', sizePx: 20, priority: 93, spacingPx: 300, offsetPx: 50 };
  assert.equal(resolvedTextStyle(p, f, 13).priority, 39);
  assert.equal(resolvedTextStyle(p, f, 17).priority, 66);
  policy.allowLabelPriority = true;
  for (const zoom of [13, 17]) assert.equal(resolvedTextStyle(p, f, zoom).priority, 93);
  const style = resolvedTextStyle(p, f, 17);
  assert.equal(style.sizePx, 11);
  assert.equal(style.color, '#444444');
  assert.equal(style.spacingPx, 180);
  assert.equal(style.offsetPx, -8);
  const loaded = validateProject(structuredClone(p));
  assert.equal(resolvedTextStyle(loaded, loaded.features.find(item => item.id === f.id), 17).priority, 93);
  const neighbour = addFeature(p, 'primary', [{ x: 0, y: 10 }, { x: 300, y: 10 }], { label: {} });
  assert.equal(resolvedTextStyle(p, neighbour, 13).priority, resolvedTextStyle(p, neighbour, 17).priority);
  assert.notEqual(resolvedTextStyle(p, neighbour, 17).priority, 66);
  policy.allowLabelPriority = false;
  assert.equal(resolvedTextStyle(p, f, 17).priority, 66);
});

test('changing collision priority does not change a name visibility threshold', () => {
  const { p, f } = fixture({ allowLabelPriority: true });
  f.name = '道路';
  f.label = { priority: 0 };
  const zooms = [2, 4, 6, 8, 10, 12, 14, 16, 18, 20];
  const before = zooms.map(zoom => labelVisibleAtZoom(p, f, zoom));
  assert.ok(before.some(Boolean) && !before.every(Boolean));
  f.label.priority = 100;
  assert.deepEqual(zooms.map(zoom => labelVisibleAtZoom(p, f, zoom)), before);
});

test('unbounded style range works at fractional zoom', () => {
  const { p, f } = fixture({ allowStyle: false });
  p.extensions.display.styleRanges = { primary: [{ minZoom: 15, style: { color: '#009900' } }] };
  assert.equal(resolvedStyle(p, f, 15.5).color, '#009900');
});

test('final label layout honours uniform size despite stale feature label', () => {
  const { p, f } = fixture({ allowStyle: false });
  f.name = '主干路'; f.label = { sizePx: 30, spacingPx: 60 };
  p.extensions.display.lodEnabled = false;
  const labels = labelLayout(p, [f], 1);
  assert.ok(labels.length);
  assert.equal(labels[0].size, 11);
});

test('changing paint on any layer keeps its active zoom text rule', () => {
  const p = createProject();
  // Use the real preset already loaded by createProject.  These three cases
  // cover a line, a point facility and a place label; each has a range label
  // that differs from the base layer label.
  for (const [id, points, zoom] of [
    ['primary', [{ x: 0, y: 0 }, { x: 5000, y: 0 }], 17],
    ['rail_station', [{ x: 100, y: 100 }], 15],
    ['label_city', [{ x: 200, y: 200 }], 10],
  ]) {
    const feature = addFeature(p, id, points, { name: id });
    const before = resolvedTextStyle(p, feature, zoom);
    const values = {
      style: structuredClone(p.styles[id]),
      styleRanges: structuredClone(p.extensions.display.styleRanges?.[id] || []),
      minZoom: p.extensions.display.minZoom?.[id],
      maxZoom: p.extensions.display.maxZoom?.[id],
      policies: structuredClone(p.extensions.stylePolicies?.[id] || {}),
    };
    values.style.color = '#123456';
    applyLayerStyleEdit(p, id, values);
    const after = resolvedTextStyle(p, feature, zoom);
    assert.equal(after.sizePx, before.sizePx, `${id} size changed after a paint-only edit`);
    assert.equal(after.minZoom, before.minZoom, `${id} min zoom changed after a paint-only edit`);
  }
});

test('the same text precedence survives project save and reload', () => {
  const original = createProject();
  const feature = addFeature(original, 'primary', [{ x: 0, y: 0 }, { x: 5000, y: 0 }], { name: '重载道路' });
  const loaded = validateProject(JSON.parse(JSON.stringify(original)));
  const before = resolvedTextStyle(loaded, loaded.features[0], 17);
  const values = {
    style: structuredClone(loaded.styles.primary),
    styleRanges: structuredClone(loaded.extensions.display.styleRanges.primary),
    minZoom: loaded.extensions.display.minZoom.primary,
    policies: structuredClone(loaded.extensions.stylePolicies.primary),
  };
  values.style.color = '#654321';
  applyLayerStyleEdit(loaded, 'primary', values);
  const after = resolvedTextStyle(loaded, loaded.features[0], 17);
  assert.equal(after.sizePx, before.sizePx);
  assert.equal(after.minZoom, before.minZoom);
  assert.equal(feature.name, '重载道路');
});

test('all authored text ranges resolve through the same precedence path', () => {
  const p = createProject();
  for (const id of Object.keys(p.extensions.display.styleRanges || {})) {
    const ranges = p.extensions.display.styleRanges[id];
    if (!Array.isArray(ranges) || !ranges.some((range) => range?.style?.label)) continue;
    const c = category(id);
    if (!c) continue;
    const points = c.geometry === 'point'
      ? [{ x: 0, y: 0 }]
      : c.geometry === 'line'
        ? [{ x: 0, y: 0 }, { x: 5000, y: 0 }]
        : [{ x: 0, y: 0 }, { x: 5000, y: 0 }, { x: 5000, y: 5000 }, { x: 0, y: 5000 }];
    const feature = addFeature(p, id, points, { name: id });
    for (const range of ranges) {
      if (!range?.style?.label || range.minZoom == null || range.maxZoom == null) continue;
      const zoom = (Number(range.minZoom) + Math.min(24, Number(range.maxZoom))) / 2;
      const resolved = resolvedTextStyle(p, feature, zoom);
      for (const [key, value] of Object.entries(range.style.label))
        assert.deepEqual(resolved[key], value, `${id} z${zoom} text ${key}`);
    }
  }
});

test('an explicit text edit remains an override without affecting other range fields', () => {
  const p = createProject();
  const feature = addFeature(p, 'primary', [{ x: 0, y: 0 }, { x: 5000, y: 0 }], { name: '自定义道路' });
  const values = {
    style: structuredClone(p.styles.primary),
    styleRanges: structuredClone(p.extensions.display.styleRanges.primary),
    minZoom: p.extensions.display.minZoom.primary,
    policies: structuredClone(p.extensions.stylePolicies.primary),
  };
  values.style.label = { ...values.style.label, sizePx: 19 };
  applyLayerStyleEdit(p, 'primary', values);
  const resolved = resolvedTextStyle(p, feature, 17);
  assert.equal(resolved.sizePx, 19);
  assert.equal(resolved.spacingPx, 300);
  const loaded = validateProject(JSON.parse(JSON.stringify(p)));
  const loadedFeature = loaded.features.find((item) => item.id === feature.id);
  assert.equal(resolvedTextStyle(loaded, loadedFeature, 17).sizePx, 19);
});

test('custom text owns its label style independently from its layer', () => {
  const p = createProject();
  const feature = addFeature(p, 'custom_text', [{ x: 0, y: 0 }], { name: '自定义文字' });
  feature.style = { label: { sizePx: 21, color: '#123456' } };
  p.extensions.display.styleRanges.custom_text = [{ minZoom: 15, maxZoom: 18, style: { label: { sizePx: 9 } } }];
  const resolved = resolvedTextStyle(p, feature, 17);
  assert.equal(resolved.sizePx, 21);
  assert.equal(resolved.color, '#123456');
});
