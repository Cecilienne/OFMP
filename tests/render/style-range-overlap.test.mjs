import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { styleRange } from '../../src/editor/model/style-resolver.js';
import { compactRangeAppearance, normalizeStyleZoomRanges, removeRetiredAppearance, removeInvisibleZoomRules } from '../../src/editor/model/style-range-authoring.js';

const projectWith = (ranges) => ({ styles: { sample: {} }, extensions: { display: { styleRanges: { sample: ranges } } } });

test('invisible rules are removed while independent text and road numbering rules survive', () => {
  const styles = { sample: { label: { minZoom: 12 }, roadRef: { minZoom: 13 } } };
  const ranges = [
    { minZoom: 0, maxZoom: 15, style: { color: '#ffffff' } },
    { minZoom: 0, maxZoom: 11, style: { label: { sizePx: 9 } } },
    { minZoom: 0, maxZoom: 15, style: { label: { sizePx: 11 } } },
    { minZoom: 0, maxZoom: 15, style: { roadRef: { sizePx: 11 } } },
    { minZoom: 15, maxZoom: 16, style: { color: '#000000' } },
  ];
  const keep = ranges.slice(2);
  const display = { minZoom: { sample: 16 }, styleRanges: { sample: ranges } };
  removeInvisibleZoomRules(styles, display);
  assert.deepEqual(ranges, keep);
});

test('an overlapping icon rule can explicitly restore the global icon shape and minimum area', () => {
  const style = { iconShape: 'custom', areaIcon: { minAreaPx: 0 } };
  const ranges = [
    { minZoom: 0, maxZoom: 16, style: { iconShape: 'square', areaIcon: { minAreaPx: 750 } } },
    { minZoom: 15, maxZoom: 15, style: { iconShape: 'custom', areaIcon: { minAreaPx: 0 } } },
  ];
  compactRangeAppearance(style, ranges);
  assert.deepEqual(styleRange(projectWith(ranges), 'sample', 15), style);
});

test('a legacy inline texture is visible to the graphical SVG controls', () => {
  const svg = '<svg viewBox="0 0 1 1"><path d="M0 0L1 1"/></svg>';
  for (const fillPattern of [svg, { markup: svg, units: 'world' }]) {
    const style = { fillPattern, extraStrokes: [{ color: '#ffffff' }] };
    removeRetiredAppearance(style, 'polygon');
    assert.deepEqual(style, { fillPattern: { type: 'svg', svg } });
  }
});

test('integer zoom interval endpoints are inclusive and overlapping range properties accumulate in declaration order', () => {
  const project = projectWith([
    { minZoom: 5, maxZoom: 9, style: { color: '#aa0000', label: { sizePx: 10, haloPx: 1 }, structureStyles: { bridge: { color: '#111111' } } } },
    { minZoom: 6, maxZoom: 8, style: { opacity: 0.5, label: { sizePx: 14 }, structureStyles: { bridge: { widthPx: 3 } } } },
    { minZoom: 7, maxZoom: 7, style: { color: '#00aa00' } },
  ]);
  assert.equal(styleRange(project, 'sample', 5).color, '#aa0000');
  assert.equal(styleRange(project, 'sample', 9).color, '#aa0000');
  assert.deepEqual(styleRange(project, 'sample', 6), {
    color: '#aa0000', opacity: 0.5,
    label: { sizePx: 14, haloPx: 1 },
    structureStyles: { bridge: { color: '#111111', widthPx: 3 } },
  });
  assert.equal(styleRange(project, 'sample', 7).color, '#00aa00');
  assert.equal(styleRange(project, 'sample', 8).color, '#aa0000');
  assert.equal(styleRange(project, 'sample', 10), null);
});

test('legacy fractional max zooms remain compatible with their integer bands', () => {
  const project = projectWith([{ minZoom: 5, maxZoom: 7.999999, style: { color: '#123456' } }]);
  assert.equal(styleRange(project, 'sample', 7.99).color, '#123456');
  assert.equal(styleRange(project, 'sample', 8), null);
});

test('range normalization removes empty entries and combines same-band bridge/tunnel rules', () => {
  const ranges = [
    { minZoom: 5, maxZoom: 7, style: {} },
    { minZoom: 5, maxZoom: 7, style: { structureStyles: { bridge: { color: '#111111' } } } },
    { minZoom: 5, maxZoom: 7, style: { structureStyles: { tunnel: { color: '#222222' } } } },
  ];
  normalizeStyleZoomRanges(ranges);
  assert.equal(ranges.length, 1);
  assert.deepEqual(ranges[0].style, {
    structureStyles: { bridge: { color: '#111111' }, tunnel: { color: '#222222' } },
  });
});

test('normalization joins adjacent rules with identical properties without reordering overlaps', () => {
  const ranges = [
    { minZoom: 5, maxZoom: 6, style: { opacity: 0.5 } },
    { minZoom: 7, maxZoom: 8, style: { opacity: 0.5 } },
    { minZoom: 6, maxZoom: 7, style: { color: '#ff0000' } },
  ];
  normalizeStyleZoomRanges(ranges);
  assert.deepEqual(ranges, [
    { minZoom: 5, maxZoom: 8, style: { opacity: 0.5 } },
    { minZoom: 6, maxZoom: 7, style: { color: '#ff0000' } },
  ]);
});

test('all stock style ranges use integer bounds and dark forest exposes its hidden area label threshold', () => {
  for (const file of ['osm-carto.style', 'gray.style', 'dark.style']) {
    const preset = JSON.parse(fs.readFileSync(`assets/style-presets/${file}`, 'utf8'));
    for (const ranges of Object.values(preset.display.styleRanges))
      for (const range of ranges)
        for (const key of ['minZoom', 'maxZoom'])
          if (range[key] !== undefined && range[key] !== null) assert.equal(Number.isInteger(range[key]), true, `${file} ${key}`);
    if (file === 'dark.style') {
      const forest = preset.display.styleRanges.forest;
      assert.equal(preset.display.styleRanges.forest.some((r) => r.minZoom <= 8 && r.maxZoom >= 8), false, 'a redundant inherited z8 rule is omitted');
      assert.equal(preset.styles.forest.label.areaMinPx, 3000, 'z8 inherits the global area threshold when no later rule overrides it');
    }
  }
});
