import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { createProject, addFeature, validateProject } from '../../src/editor/model/model.js';
import { applyStyleBundle, builtInStylePreset, validateStyleBundle } from '../../src/editor/model/style-io.js';
import { normalizeProjectLineStyles } from '../../src/editor/model/line-style-schema.js';
import { resolvedStyle } from '../../src/editor/model/style-resolver.js';
import { drawing, lineWidth } from '../../src/editor/render/render.js';
import { roadScreenFloor } from '../../src/editor/render/road-width.js';
import { displayedRoadPixels, metricWidthFloor, metricWidthMode, ROAD_WIDTH_PRESETS, widthRuleFloor } from '../../src/editor/render/road-width-presets.js';
import { SCATTER_TYPES, scatterFacilities } from '../../src/editor/scatter/generator.js';
import { zoomRangeDimensions } from '../../src/editor/ui/layer-style-editor.js';
import { VectorTileCache } from '../../src/editor/render/tiles.js';
const scale = (z) => 2 ** z / 156543.033928;
test('the overview coefficient changes actual metric road paint, subject to the floor and zoom', () => {
  const widths = widthFactor => {
    const p = createProject();
    Object.assign(p.styles.primary, { widthUnits: 'm', roadWidthPreset: 'road', screenFloorPx: .5, widthFactor });
    p.extensions.display.styleRanges.primary = [];
    const f = addFeature(p, 'primary', [{ x: 0, y: 200 }, { x: 650, y: 200 }], { style: { widthM: 30 } });
    return [10, 12, 16].map(z => Math.round(lineWidth(p, f, scale(z)) * scale(z) * 100) / 100);
  };
  assert.deepEqual(widths(0), [.5, .78, 12.56]);
  assert.deepEqual(widths(3), [.77, .89, 12.56]);
});
for (const theme of ['osm', 'gray', 'dark', 'bright'])
  test(theme + ': explicit line units and patterns survive all load/save paths', () => {
    const p = createProject();
    applyStyleBundle(p, builtInStylePreset(p, theme), { replace: true });
    const before = JSON.stringify({ styles: p.styles, ranges: p.extensions.display.styleRanges });
    normalizeProjectLineStyles(p);
    assert.equal(JSON.stringify({ styles: p.styles, ranges: p.extensions.display.styleRanges }), before);
    const loaded = validateProject(JSON.parse(JSON.stringify(p)));
    assert.equal(JSON.stringify(loaded.styles), JSON.stringify(p.styles));
    for (const [id, s] of Object.entries(p.styles))
      if (s.widthUnits) {
        assert.ok(['m', 'px'].includes(s.widthUnits));
        assert.equal(s.renderMode, undefined, id);
        assert.ok(s.pattern, id);
        for (const r of p.extensions.display.styleRanges[id] || [])
          for (const own of [r.style, ...Object.values(r.style.structureStyles || {})]) {
            assert.equal(own.renderMode, undefined, id);
            for (const k of ['dashLength', 'dashGap', 'casingDashLength', 'casingDashGap'])
              assert.equal(own[k], undefined, id);
          }
      }
    const rail = addFeature(
      p,
      'rail',
      [
        { x: 10, y: 50 },
        { x: 900, y: 50 },
      ],
      { structure: 'bridge' },
    );
    assert.equal(p.styles.rail.pattern, { osm: 'sleepers', gray: 'solid', dark: 'solid', bright: 'solid' }[theme]);
    const low = resolvedStyle(p, rail, 10);
    assert.equal(low.pattern, 'solid');
    assert.equal(low.casingWidthPx, undefined, 'inactive bridge cannot advertise an unused 6.5 px casing');
    const high = resolvedStyle(p, rail, 18);
    assert.equal(high.pattern, p.styles.rail.pattern);
    if (theme === 'osm') {
      assert.equal(high.casingPattern, 'solid');
      assert.equal(high.casingWidthPx, undefined);
      assert.ok(high.edgeWidthPx > 0);
    } else if (theme === 'bright') {
      assert.deepEqual([high.casingPattern, high.secondaryPattern, high.secondaryColor], ['none', 'dashed', '#9b9d9d']);
      const tunnel = resolvedStyle(p, { ...rail, structure: 'tunnel' }, 18);
      assert.equal(tunnel.casingPattern, 'none');
      assert.deepEqual(tunnel.dashArray, [4, 3]);
    } else {
      assert.deepEqual([high.widthPx, high.casingPattern, high.edgeWidthPx, high.edgeColor],
        [1.5, 'solid', .5, theme === 'dark' ? p.extensions.styleTheme.background : '#ffffff']);
    }
  });
test('road width no longer depends on another category or a retained object pixel width', () => {
  const p = createProject(),
    f = addFeature(
      p,
      'secondary',
      [
        { x: 0, y: 0 },
        { x: 300, y: 0 },
      ],
      { style: { widthM: 18 } },
    );
  const before = lineWidth(p, f, scale(10));
  p.styles.primary.roadWidthPreset = 'raceway';
  p.styles.primary.screenFloorPx = 99;
  assert.equal(lineWidth(p, f, scale(10)), before);
  p.styles.secondary.roadWidthPreset = 'residential';
  assert.equal(roadScreenFloor(p, f, scale(10)), 1.1, 'a zoom rule retains its explicit minimum');
  assert.equal(roadScreenFloor(p, f, scale(12)), 0.5);
  p.extensions.stylePolicies.secondary.allowWidth = true;
  f.style.widthPx = 999;
  assert.equal(lineWidth(p, f, scale(12)) * scale(12), 0.5, 'm unit cannot be overridden by a stale px width');
});
test('importing a legacy custom width floor preserves its authored value', () => {
  const p = createProject();
  p.styles.primary = { color: '#ffffff', screenFloorPx: 3.25 };
  p.extensions.display.styleRanges.primary = [];
  normalizeProjectLineStyles(p);
  assert.equal(p.styles.primary.screenFloorPx, 3.25);
  assert.equal(roadScreenFloor(p, { category: 'primary', style: {} }, scale(10)), 3.25);
});
test('explicit px lines and sleeper sequences match their authored values at every zoom', () => {
  const p = createProject();
  p.extensions.display.lodEnabled = false;
  const f = addFeature(
    p,
    'custom_line',
    [
      { x: 100, y: 100 },
      { x: 900, y: 100 },
    ],
    {
      style: {
        widthUnits: 'px',
        widthPx: 3,
        lineFamily: 'plain',
        pattern: 'sleepers',
        casingPattern: 'none',
        dashUnits: 'px',
        dashArray: [4, 2],
        color: '#444444',
        sleeperColor: '#ffffff',
        innerWidthRatio: 0.5,
      },
    },
  );
  for (const z of [8, 12, 16, 20]) {
    const s = scale(z);
    assert.equal(lineWidth(p, f, s) * s, 3);
    const svg = drawing(p, { scale: s, labels: false });
    assert.ok(svg.includes(`stroke-dasharray="${4 / s} ${2 / s}"`));
  }
});
test('three conversion modes keep legacy road floors and expose continuous road widening', () => {
  assert.deepEqual(ROAD_WIDTH_PRESETS.map(([id]) => id), ['road', 'water', 'metric']);
  assert.equal(metricWidthMode('motorway'), 'road');
  assert.equal(metricWidthFloor({ roadWidthPreset: 'service' }, 14), 2);
  assert.ok(Math.abs(metricWidthFloor({ roadWidthPreset: 'service' }, 15) - 0.9) < 1e-10);
  assert.equal(metricWidthFloor({ roadWidthPreset: 'road', screenFloorPx: 0.8 }, 14), 0.8);
  assert.equal(metricWidthFloor({ roadWidthPreset: 'metric', screenFloorPx: 9 }, 14), 0);
  assert.equal(displayedRoadPixels(20, 0.01, 0, 'road', 3, 0), 0.2);
  assert.ok(displayedRoadPixels(20, 0.01, 0, 'road', 3, 2) > displayedRoadPixels(20, 0.01, 0, 'road'));
  assert.equal(displayedRoadPixels(20, 0.04, 0, 'road', 3, 2), 0.8);
  assert.equal(widthRuleFloor('primary', 10), 1.8);
  assert.equal(widthRuleFloor('residential', 10), 0.5);
});
test('tree and fountain remain manual facilities but cannot be scattered', () => {
  const p = createProject();
  for (const id of ['tree', 'fountain']) {
    assert.ok(p.styles[id]);
    assert.ok(!SCATTER_TYPES.includes(id));
    assert.throws(
      () => scatterFacilities({ snapshot: { features: [], extent: p.extent }, rings: [], category: id }),
      /尚无/,
    );
  }
});
test('canonical style editing never exposes retired rendering and split dash controls', () => {
  const editor = fs.readFileSync(new URL('../../src/editor/ui/layer-style-editor.js', import.meta.url), 'utf8'),
    ranges = fs.readFileSync(new URL('../../src/editor/ui/style-range-controls.js', import.meta.url), 'utf8');
  assert.ok(!editor.includes("bind('renderMode'"));
  assert.ok(!ranges.includes("choice('renderMode'"));
  assert.ok(!editor.includes("number('dashLength'"));
  assert.ok(!ranges.includes("choice('dashLength'"));
});
test('structured retained fragments reconstruct the full geometry exactly across theme and zoom changes', () => {
  const p = createProject(),
    cache = new VectorTileCache();
  for (const [id, y] of [
    ['primary', 100],
    ['rail', 200],
    ['river', 300],
  ])
    addFeature(
      p,
      id,
      [
        { x: 10, y },
        { x: 250, y: y + 40 },
        { x: 490, y },
      ],
      { structure: id === 'rail' ? 'bridge' : 'ground', extensions: { smartRoad: { enabled: false } } },
    );
  for (let i = 0; i < 20; i++)
    addFeature(p, i % 3 ? 'building' : 'park', [
      { x: 10 + i * 22, y: 400 },
      { x: 25 + i * 22, y: 400 },
      { x: 25 + i * 22, y: 430 },
      { x: 10 + i * 22, y: 430 },
    ]);
  for (const theme of ['osm', 'gray', 'dark']) {
    applyStyleBundle(p, builtInStylePreset(p, theme), { replace: true });
    for (const z of [8, 12, 16, 20])
      for (const background of [false, true]) {
        let captured;
        drawing(p, {
          scale: scale(z),
          labels: false,
          background,
          cache,
          revision: theme + z + background,
          sceneParts: (parts) => (captured = parts),
        });
        assert.ok(captured.geometryPlan);
        assert.equal(
          captured.geometryPlan.prefix +
            '<g stroke-linecap="round" stroke-linejoin="round">' +
            captured.geometryPlan.items.map((p) => p.markup).join('') +
            '</g>',
          captured.geometry,
        );
      }
  }
});
