import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { createProject, addFeature, categories } from '../../src/editor/model/model.js';
import { stylePreset } from '../../src/editor/model/style-resource.js';
import { readStyleFile } from '../../src/editor/model/style-package.js';
import { HistoryCodec } from '../../src/editor/state/history-codec.js';
import { rememberCustomAppearance } from '../../src/editor/model/properties.js';
import { withoutImportedAssets } from '../../scripts/audit/strip-project-assets.mjs';
import {
  applyLayerStyleEdit,
  applyObjectStyleEdit,
  recolorLayer,
} from '../../src/editor/model/layer-style-edit.js';
import { resolvedStyle } from '../../src/editor/model/style-resolver.js';
import { recentColors, rememberColor } from '../../src/editor/model/color-memory.js';

test('layer recoloring retains multicolor details while replacing the former primary SVG paint', () => {
  const p = createProject();
  p.styles.custom_point = {
    color: '#123456',
    iconSvg: '<svg><circle fill="#123456"/><path fill="white"/></svg>',
  };
  applyLayerStyleEdit(p, 'custom_point', {
    style: { ...p.styles.custom_point, color: '#ff00aa' },
    styleRanges: [],
    policies: { allowColor: true },
    minZoom: 0,
  });
  assert.match(p.styles.custom_point.iconSvg, /fill="currentColor"/);
  assert.match(p.styles.custom_point.iconSvg, /fill="white"/);
});
test('recent colors normalize, deduplicate, cap at thirty and reject malformed stored memory', () => {
  const p = createProject();
  p.extensions.display.recentColors = ['#ABC', '#aabbcc', 'broken', null];
  assert.deepEqual(recentColors(p), ['#aabbcc']);
  for (let i = 0; i < 40; i++) rememberColor(p, '#' + i.toString(16).padStart(6, '0'));
  assert.equal(recentColors(p).length, 30);
  assert.equal(recentColors(p)[0], '#000027');
  assert.equal(rememberColor(p, 'invalid'), false);
  assert.equal(recentColors(p).length, 30);
});

test('editing an allowed object style cannot erase its dormant locked colour and width', () => {
  const p = createProject(),
    f = addFeature(
      p,
      'rail',
      [
        { x: 10, y: 10 },
        { x: 50, y: 10 },
      ],
      { style: { color: '#33aa66', widthM: 7 }, label: { color: '#224466' } },
    );
  p.extensions.stylePolicies.rail = {
    allowStyle: true,
    allowColor: false,
    allowWidth: false,
    allowLabelColor: false,
  };
  applyObjectStyleEdit(
    f,
    {
      style: { color: '#ff00aa', widthM: 33, pattern: 'dotted', label: { color: '#ff0000' } },
      styleRanges: [],
      minZoom: 0,
    },
    p,
  );
  assert.equal(f.style.color, '#33aa66');
  assert.equal(f.style.widthM, 7);
  assert.equal(f.style.pattern, 'dotted');
  assert.equal(f.label.color, '#224466');
});

test('texture background follows an editable object fill while the pattern and its ink remain uniform', () => {
  const p = createProject();
  p.styles.forest = {
    color: '#123456',
    fillPattern: { type: 'dots', background: '#123456', color: '#222222' },
  };
  p.extensions.display.styleRanges.forest = [];
  p.extensions.stylePolicies.forest = { allowColor: true, allowStyle: false };
  const f = addFeature(
    p,
    'forest',
    [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
    ],
    { style: { color: '#ff00aa' } },
  );
  const style = resolvedStyle(p, f, 18);
  assert.equal(style.fillPattern.background, '#ff00aa');
  assert.equal(style.fillPattern.color, '#222222');
  assert.equal(p.styles.forest.fillPattern.background, '#123456');
  const plain = {
    color: '#123456',
    structureStyles: { ground: { color: '#123456' }, tunnel: { pattern: 'dashed' } },
  };
  recolorLayer(plain, [], 'color', '#ff00aa');
  assert.equal(plain.fillPattern, undefined);
  assert.equal(plain.structureStyles.fillPattern, undefined);
  assert.equal(plain.structureStyles.tunnel.fillPattern, undefined);
});

test('style import recovers each missing/corrupt layer from the actual OSM resource', () => {
  const incoming = stylePreset('gray'),
    osm = stylePreset('osm');
  delete incoming.styles.rail;
  incoming.styles.primary.color = 'broken';
  incoming.display.styleRanges.metro = [{ minZoom: 20, maxZoom: 10, style: { color: '#123456' } }];
  const keep = structuredClone(incoming.styles.water);
  const actual = readStyleFile(new TextEncoder().encode(JSON.stringify(incoming)));
  for (const id of ['rail', 'primary', 'metro']) {
    assert.deepEqual(actual.styles[id], osm.styles[id], id);
    assert.deepEqual(actual.display.styleRanges[id], osm.display.styleRanges[id], id + ' ranges');
    assert.deepEqual(actual.policies[id], osm.policies[id], id + ' permissions');
  }
  assert.deepEqual(actual.styles.water, keep, 'valid authored layers must survive');
});

test('corrupt typography, icon markup and optional paint cannot silently survive layer recovery', () => {
  for (const patch of [
    { label: { color: '#invalid' } },
    { label: { sizePx: -2 } },
    { label: { haloPx: -3 } },
    { iconSvg: 'not an SVG' },
    { iconStrokeWidthPx: -1 },
    { iconSizePx: null },
    { iconVisible: 'false' },
    { label: { opacity: true } },
    { fillPattern: { type: 'dots', size: -4 } },
  ]) {
    const input = stylePreset('gray');
    Object.assign(input.styles.fuel, patch);
    const actual = readStyleFile(new TextEncoder().encode(JSON.stringify(input)));
    assert.deepEqual(actual.styles.fuel, stylePreset('osm').styles.fuel, JSON.stringify(patch));
    assert.ok(actual.recoveredLayers.includes('fuel'));
  }
});
test('remembered custom appearance survives deletion, save/reopen and history without aliases', () => {
  for (const id of ['custom_point', 'custom_line', 'custom_polygon', 'custom_text']) {
    const p = createProject(),
      f = addFeature(
        p,
        id,
        [
          { x: 10, y: 10 },
          { x: 50, y: 30 },
          { x: 40, y: 60 },
        ],
        {
          style: { color: '#bb2200', iconSizePx: 17 },
          styleRanges: [{ minZoom: 15, style: { color: '#123456' } }],
          display: { minZoom: 12 },
          label: { angle: 17 },
        },
      );
    rememberCustomAppearance(p, f);
    p.features = [];
    const codec = new HistoryCodec(),
      restored = codec.restore(codec.capture(p));
    const next = addFeature(restored, id, [
      { x: 100, y: 100 },
      { x: 200, y: 100 },
      { x: 150, y: 200 },
    ]);
    assert.deepEqual(next.style, f.style);
    assert.deepEqual(next.styleRanges, f.styleRanges);
    assert.deepEqual(next.display, f.display);
    next.style.color = '#000000';
    assert.equal(restored.defaults[id].appearance.style.color, '#bb2200');
  }
});
test('asset-free copy preserves all reference guides and ordinary object coordinates', () => {
  const p = createProject(),
    f = addFeature(p, 'street', [
      { x: 1, y: 2 },
      { x: 5, y: 9 },
    ]);
  p.features.push({
    id: 'svg',
    category: 'svg_path',
    nodes: ['svg-node'],
    extensions: { svgSource: { refId: 'image' } },
  });
  p.nodes['svg-node'] = { x: 10, y: 10 };
  p.references = [{ id: 'image', kind: 'vector', data: 'SVG including an embedded image' }];
  p.extensions.engineeringGuides = {
    road: [{ id: 'road', type: 'line', a: { x: 3, y: 4 }, b: { x: 7, y: 8 } }],
    rail: [{ id: 'rail', type: 'circle', center: { x: 10, y: 20 }, radius: 30 }],
  };
  const cleaned = withoutImportedAssets(p);
  assert.deepEqual(cleaned.features, [f]);
  assert.equal(cleaned.references.length, 0);
  assert.deepEqual(cleaned.extensions.engineeringGuides, p.extensions.engineeringGuides);
  assert.equal(p.features.length, 2);
});
