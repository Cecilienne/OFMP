import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { createProject } from '../../src/editor/model/model.js';
import { category } from '../../src/editor/model/model.js';
import { builtInStylePreset, applyStyleBundle } from '../../src/editor/model/style-io.js';
import { resolvedStyle, resolvedTextStyle } from '../../src/editor/model/style-resolver.js';
import { readCarto, properties } from '../../scripts/audit/osm-carto-source.mjs';
import { readStyleFile } from '../../src/editor/model/style-package.js';

const files = ['osm-carto.style', 'gray.style', 'dark.style'];
const containsRoadRef = (value) => {
  if (!value || typeof value !== 'object') return false;
  if (Object.hasOwn(value, 'roadRef')) return true;
  return Object.values(value).some(containsRoadRef);
};
const equalValue = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const repeatedGlobalValues = (range, base, prefix = '', matches = []) => {
  for (const [key, value] of Object.entries(range || {})) {
    const path = prefix ? `${prefix}.${key}` : key;
    const inherited = base?.[key];
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      if (inherited && typeof inherited === 'object' && !Array.isArray(inherited))
        repeatedGlobalValues(value, inherited, path, matches);
    } else if (inherited !== undefined && equalValue(value, inherited)) matches.push(path);
  }
  return matches;
};
const flattenLeaves = (value, prefix = '', output = {}) => {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [key, child] of Object.entries(value))
      flattenLeaves(child, prefix ? `${prefix}.${key}` : key, output);
  } else output[prefix] = value;
  return output;
};
const authoredAt = (ranges, zoom, structure, path) => ranges.some((range) => {
  if (zoom < range.minZoom || zoom > range.maxZoom) return false;
  return Object.hasOwn(flattenLeaves(range.style || {}), path);
});

test('road-reference settings are authored once per layer, never inside zoom rules', () => {
  for (const file of files) {
    const preset = JSON.parse(fs.readFileSync(new URL(`../../assets/style-presets/${file}`, import.meta.url), 'utf8'));
    for (const [id, ranges] of Object.entries(preset.display.styleRanges || {})) {
      assert.equal(containsRoadRef(ranges), false, `${file} ${id} has range-specific road numbering`);
      for (const range of ranges) {
        assert.ok(Object.keys(range.style || {}).length, `${file} ${id} has an empty range`);
        assert.deepEqual(
          repeatedGlobalValues(range.style, preset.styles[id]),
          [],
          `${file} ${id} z${range.minZoom}-${range.maxZoom} repeats a global layer value`,
        );
      }
      for (let i = 1; i < ranges.length; i++) {
        const before = ranges[i - 1], current = ranges[i];
        assert.equal(
          before.maxZoom + 1 === current.minZoom && JSON.stringify(before.style) === JSON.stringify(current.style),
          false,
          `${file} ${id} contains adjacent duplicate ranges`,
        );
      }
    }
  }
});

test('every isolated effective change in every preset has an authored rule at that zoom', () => {
  for (const file of files) {
    const preset = JSON.parse(fs.readFileSync(new URL(`../../assets/style-presets/${file}`, import.meta.url), 'utf8'));
    const project = { styles: preset.styles, extensions: { display: preset.display } };
    for (const [id, base] of Object.entries(preset.styles)) {
      const ranges = preset.display.styleRanges?.[id] || [];
      const featureMinZoom = Number(preset.display.minZoom?.[id] ?? 0);
      for (const structure of ['ground', 'bridge', 'tunnel']) {
        const paints = [], labels = [];
        for (let zoom = 0; zoom <= 24; zoom++) {
          const feature = { category: id, geometry: category(id)?.geometry || 'line', structure };
          paints.push(flattenLeaves(resolvedStyle(project, feature, zoom)));
          labels.push(flattenLeaves(resolvedTextStyle(project, feature, zoom)));
        }
        for (let zoom = 1; zoom < 24; zoom++) {
          for (const [values, name] of [[paints, 'paint'], [labels, 'label']]) {
            const effectiveMinZoom = name === 'label'
              ? Math.max(featureMinZoom, Number(values[zoom].minZoom ?? featureMinZoom))
              : featureMinZoom;
            if (zoom - 1 < effectiveMinZoom) continue;
            const paths = new Set([...Object.keys(values[zoom - 1]), ...Object.keys(values[zoom]), ...Object.keys(values[zoom + 1])]);
            for (const path of paths) {
              if (equalValue(values[zoom - 1][path], values[zoom + 1][path]) &&
                  !equalValue(values[zoom][path], values[zoom - 1][path])) {
                assert.equal(
                  authoredAt(ranges, zoom, structure, name === 'label' ? `label.${path}` : path),
                  true,
                  `${file} ${id} ${structure} z${zoom} isolated ${name} change ${path} has no authored rule`,
                );
              }
            }
          }
        }
      }
    }
  }
});

test('OSM Carto residential tunnel casing applies continuously from z13 through z24', () => {
  const carto = readCarto('test-fixtures/osm-carto-source');
  const project = createProject();
  applyStyleBundle(project, builtInStylePreset(project, 'osm'), { replace: true });
  const feature = { category: 'street', geometry: 'line', structure: 'tunnel' };
  for (let zoom = 13; zoom <= 24; zoom++) {
    const upstream = properties(carto, { feature: 'highway_residential', zoom }, '#tunnels').result;
    assert.equal(upstream['line-dasharray'], '4,2', `upstream tunnel rule at z${zoom}`);
    const style = resolvedStyle(project, feature, zoom);
    assert.equal(style.casingPattern, 'dashed', `editor tunnel casing at z${zoom}`);
    assert.deepEqual(style.casingDashArray, [4, 2], `editor tunnel dash at z${zoom}`);
    assert.equal(style.edgeColor, '#808080', `editor tunnel casing colour at z${zoom}`);
  }
});

test('the built-in OSM style carries the corrected layer numbering and continuous tunnel rule', async () => {
  const bytes = fs.readFileSync(new URL('../../assets/style-presets/osm-carto.style', import.meta.url));
  const bundle = await readStyleFile(bytes);
  assert.equal(containsRoadRef(bundle.display.styleRanges.street), false);
  const project = createProject();
  applyStyleBundle(project, bundle, { replace: true });
  for (const zoom of [20, 21, 22]) {
    const style = resolvedStyle(project, { category: 'street', geometry: 'line', structure: 'tunnel' }, zoom);
    assert.equal(style.casingPattern, 'dashed');
    assert.deepEqual(style.casingDashArray, [4, 2]);
  }
  for (const category of ['motorway_link', 'trunk_link', 'primary_link', 'secondary_link',
    'tertiary_link', 'service', 'track']) {
    for (let zoom = 18; zoom <= 24; zoom++) {
      const at = structure => resolvedStyle(project, { category, geometry: 'line', structure }, zoom);
      assert.equal(at('bridge').edgeColor, '#000000', `${category} bridge at z${zoom}`);
      const tunnel = at('tunnel');
      assert.equal(tunnel.edgeColor, '#808080', `${category} tunnel at z${zoom}`);
      assert.equal(tunnel.casingPattern, 'dashed', `${category} tunnel at z${zoom}`);
      assert.deepEqual(tunnel.casingDashArray, [4, 2], `${category} tunnel at z${zoom}`);
    }
  }
});

test('OSM road, path and monorail structure paint has no z21 fallback gap', () => {
  const preset = JSON.parse(fs.readFileSync(new URL('../../assets/style-presets/osm-carto.style', import.meta.url), 'utf8'));
  const project = { styles: preset.styles, extensions: { display: preset.display } };
  const roadLayers = [
    'motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified',
    'living_street', 'pedestrian', 'road', 'construction',
    'motorway_link', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link', 'service', 'track',
  ];
  for (const id of roadLayers) {
    const at = (zoom, structure) => resolvedStyle(project, { category: id, geometry: 'line', structure }, zoom);
    for (const structure of ['bridge', 'tunnel']) {
      const before = at(18, structure);
      for (let zoom = 19; zoom <= 22; zoom++) {
        const actual = at(zoom, structure);
        for (const key of ['color', 'edgeColor', 'casingPattern', 'casingDashArray', 'pattern'])
          assert.deepEqual(actual[key], before[key], `${id} ${structure} ${key} changed at z${zoom}`);
      }
    }
  }
  const atMonorail = (zoom, structure) => resolvedStyle(project, { category: 'monorail', geometry: 'line', structure }, zoom);
  for (const structure of ['bridge', 'tunnel']) {
    const before = atMonorail(20, structure), actual = atMonorail(21, structure), after = atMonorail(22, structure);
    for (const key of ['color', 'edgeColor', 'casingPattern', 'casingDashArray', 'dashArray', 'pattern']) {
      assert.deepEqual(actual[key], before[key], `monorail ${structure} ${key} fell back at z21`);
      assert.deepEqual(actual[key], after[key], `monorail ${structure} ${key} changes only at z21`);
    }
  }
});
