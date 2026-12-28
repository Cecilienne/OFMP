import test from 'node:test';
import {textCollides} from '../../src/editor/render/text-collision.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { createProject, addFeature, categories, validateProject } from '../../src/editor/model/model.js';
import { resolvedStyle, resolvedTextStyle } from '../../src/editor/model/style-resolver.js';
import { applyStyleBundle, validateStyleBundle } from '../../src/editor/model/style-io.js';
import { geometryPaintedAtZoom, labelLayout } from '../../src/editor/render/tiles.js';
import { labelLines } from '../../src/editor/model/label-layout.js';
const styleBundles = ['osm-carto', 'gray', 'dark'].map(name =>
  JSON.parse(fs.readFileSync(`assets/style-presets/${name}.style`, 'utf8')),
);

const bundle = JSON.parse(fs.readFileSync('assets/style-presets/osm-carto.style', 'utf8'));
const presetProject={styles:bundle.styles,extensions:{display:bundle.display,stylePolicies:bundle.policies}};
const presetAt=(id,z)=>{const f={category:id,style:{}};return{...resolvedStyle(presetProject,f,z),label:resolvedTextStyle(presetProject,f,z)};};
const buildingIds = categories.filter(c => c.geometry === 'polygon' && c.osm?.building && bundle.display.styleRanges[c.id] &&
  !['building_train_station', 'airport_terminal'].includes(c.id))
  .map(c => c.id);

test('every building category uses the official shared z14/z15 display rule and building text rule', () => {
  assert.ok(buildingIds.length >= 20);
  for (const id of buildingIds) {
    assert.equal(bundle.display.minZoom[id], 14, id);
    assert.equal(bundle.styles[id].edgeColor, '#b9a99c', id);
    assert.equal(bundle.styles[id].areaStrokeWidthPx, 0.75, id);
    assert.equal(presetAt(id,14).areaStrokeWidthPx,0,id);
    assert.equal(presetAt(id,15).areaStrokeWidthPx,0.75,id);
    assert.equal(presetAt(id,24).areaStrokeWidthPx,0.75,id);
    assert.equal(bundle.display.styleRanges[id].some(r => 'widthM' in r.style || 'edgeColor' in r.style), false, id);
    assert.equal(presetAt(id,15).label.areaMinPx,3000,id);
    assert.equal(presetAt(id,17).label.areaMinPx,0,id);
    assert.equal(bundle.styles[id].label.minZoom, 14, id);
    assert.equal(bundle.styles[id].label.sizePx, 11, id);
    assert.equal(bundle.styles[id].label.color, '#444444', id);
    assert.equal(bundle.styles[id].label.wrapWidthPx, 22, id);
  }
});

test('gray and dark building-group layers start at z15', () => {
  for (const preset of styleBundles.slice(1))
    for (const { id } of categories.filter(c => c.group === '建筑')) {
      assert.equal(preset.display.minZoom[id], 15, id);
      assert.ok((preset.styles[id].label?.minZoom ?? 16) >= 16, id);
    }
});

test('old polygon line widths are discarded while actual area borders survive import and project load', () => {
  const styles = { building: { widthM: 1, areaStrokeWidthPx: 0.75 }, rail: { widthPx: 3 } };
  const styleRanges = {
    building: [
      { minZoom: 14, maxZoom: 14, style: { widthM: 0, areaStrokeWidthPx: 0 } },
      { minZoom: 15, maxZoom: 16, style: { widthM: 0 } },
    ],
    rail: [{ minZoom: 14, maxZoom: 14, style: { widthPx: 2 } }],
  };
  const source = { format: 'ofmp-style', version: 2, styles, display: { styleRanges } };
  const imported = validateStyleBundle(structuredClone(source));
  const p = createProject();
  Object.assign(p.styles, structuredClone(styles));
  Object.assign(p.extensions.display.styleRanges, structuredClone(styleRanges));
  validateProject(p);
  for (const [paint, ranges] of [[imported.styles, imported.display.styleRanges], [p.styles, p.extensions.display.styleRanges]]) {
    assert.deepEqual(paint.building, { areaStrokeWidthPx: 0.75 });
    assert.deepEqual(ranges.building, [{ minZoom: 14, maxZoom: 14, style: { areaStrokeWidthPx: 0 } }]);
    assert.equal(ranges.rail[0].style.widthPx, 2);
  }
});

test('railway and subway stations keep independent upstream thresholds', () => {
  const rail = bundle.display.styleRanges.rail_station;
  const metro = bundle.display.styleRanges.metro_station;
  const at = presetAt;
  assert.equal(at('rail_station', 12).iconSizePx, 4);
  // OSM Carto declares the subway station symbol at z12, but does not give it
  // a marker width until z14.  A 1px substitute is still a visible symbol and
  // is not equivalent to the source rule: z12 and z13 must remain hidden.
  for (const z of [12, 13])
    assert.equal(geometryPaintedAtZoom(presetProject, { category: 'metro_station', geometry: 'point' }, z), false);
  assert.equal(at('rail_station', 14).label.minZoom, 14);
  assert.equal(at('metro_station', 14).label.minZoom, 15);
  assert.equal(at('metro_station', 15).label.minZoom, 15);
  for (const preset of styleBundles)
    for (const [id, ranges] of Object.entries(preset.display.styleRanges))
      for (const range of ranges)
        for (const key of ['minZoom', 'maxZoom'])
          assert.equal(range.style?.label?.[key], undefined, `${id} keeps its text threshold at layer level`);
  assert.equal(at('metro_station', 14).iconSizePx, 6);
  assert.equal(at('rail_station', 15).iconSizePx, 9);
  assert.equal(at('metro_station', 15).iconSizePx, 6);
  assert.equal(at('metro_station', 16).iconSizePx, 6);
});

test('subway entrances are a separate OSM feature with a later icon and text threshold', () => {
  const rows = bundle.display.styleRanges.subway_entrance;
  const at = z => presetAt('subway_entrance',z);
  assert.equal(geometryPaintedAtZoom(presetProject, { category: 'subway_entrance', geometry: 'point' }, 17), false);
  assert.equal(at(18).iconVisible, true);
  assert.equal(at(18).label.minZoom, 19);
  assert.equal(at(19).label.minZoom, 19);
  assert.match(at(18).iconSvg, /0092da/i);
});

test('every building polygon starts at the same official z14 level', () => {
  for (const c of categories.filter(c => c.geometry === 'polygon' && c.osm?.building && bundle.display.styleRanges[c.id])) {
    assert.equal(bundle.display.minZoom[c.id], 14, c.id);
    assert.equal(bundle.display.styleRanges[c.id][0].minZoom, 14, c.id);
  }
});

test('CJK labels remain a single line instead of being broken into vertical text', () => {
  assert.deepEqual(labelLines('大学教学楼', { sizePx: 11, wrapWidthPx: 22 }), ['大学教学楼']);
  assert.deepEqual(labelLines('X123m Y456m Z7', { sizePx: 11, wrapWidthPx: 22 }), ['X123m Y456m Z7']);
});

test('label collision prioritises the higher priority label and keeps line labels separated', () => {
  const p = createProject();
  p.extensions.display.lodEnabled = false;
  const high = addFeature(p, 'label_city', [{ x: 500, y: 500 }], { name: '中心城市', label: { priority: 100 } });
  const low = addFeature(p, 'label_village', [{ x: 500, y: 500 }], { name: '小村', label: { priority: 1 } });
  const marks = labelLayout(p, [low, high], 1);
  assert.deepEqual(marks.map(mark => mark.id), [high.id]);
  const roadA = addFeature(p, 'primary', [{ x: 0, y: 1000 }, { x: 2000, y: 1000 }], { name: '道路甲' });
  const roadB = addFeature(p, 'primary', [{ x: 0, y: 1000 }, { x: 2000, y: 1000 }], { name: '道路乙' });
  const roads = labelLayout(p, [roadA, roadB], 1);
  assert.ok(roads.length >= 1);
  for(const [index,a]of roads.entries())for(const b of roads.slice(index+1))
    assert.equal(textCollides(a,b),false,'alternative candidates may share a path, but their glyphs cannot overlap');
});

test('representative OSM text branches resolve to their source zoom rules', () => {
  const p = createProject();
  applyStyleBundle(p, bundle, { replace: true });
  const line = (category, name = '测试道路') => addFeature(p, category, [{ x: 0, y: 0 }, { x: 2000, y: 0 }], { name });
  const point = (category, name = '测试地点') => addFeature(p, category, [{ x: 0, y: 0 }], { name });
  const primary = resolvedTextStyle(p, line('primary'), 13);
  assert.deepEqual({ sizePx: primary.sizePx, color: primary.color, spacingPx: primary.spacingPx, position: primary.position },
    { sizePx: 8, color: '#000000', spacingPx: 300, position: 'line' });
  const rail = resolvedTextStyle(p, line('rail'), 19);
  assert.deepEqual({ sizePx: rail.sizePx, spacingPx: rail.spacingPx, dy: rail.dy, haloColor: rail.haloColor },
    { sizePx: 12, spacingPx: 600, dy: undefined, haloColor: 'rgba(255,255,255,0.6)' });
  const river = resolvedTextStyle(p, line('river'), 14);
  assert.deepEqual({ sizePx: river.sizePx, color: river.color, fontStyle: river.fontStyle, haloColor: river.haloColor },
    { sizePx: 12, color: '#4d80b3', fontStyle: 'italic', haloColor: 'rgba(255,255,255,0.6)' });
  const state = resolvedTextStyle(p, point('label_state'), 12);
  assert.equal(state.fontStyle, 'italic');
  const footbridge = resolvedTextStyle(p, line('footbridge'), 17);
  assert.deepEqual({ sizePx: footbridge.sizePx, offsetPx: footbridge.offsetPx, haloColor: footbridge.haloColor },
    { sizePx: 11, offsetPx: 9, haloColor: 'rgba(255,255,255,0.6)' });
});

test('dense z16 road networks retain a useful number of distinct road labels', () => {
  const p = createProject();
  applyStyleBundle(p, bundle, { replace: true });
  p.extensions.display.lodEnabled = true;
  const roads = [];
  // This is intentionally denser than the small visual fixture: at z16 a
  // city block commonly contains parallel residential/secondary roads.  A
  // renderer that rejects every candidate because one neighbouring road was
  // laid out first is unusable even when the source labels have enough room.
  for (let i = 0; i < 18; i++) {
    const category = i % 6 === 0 ? 'secondary' : 'street';
    roads.push(addFeature(p, category, [{ x: 0, y: i * 120 }, { x: 9000, y: i * 120 + (i % 3) * 12 }], {
      name: `${category}-${i}`,
    }));
  }
  const marks = labelLayout(p, roads, 2 ** 16 / 156543.033928, { x: 0, y: 0, w: 2400, h: 2400, x2: 2400, y2: 2400 });
  const distinct = new Set(marks.map(mark => mark.id));
  assert.ok(distinct.size >= 8, `dense z16 network retained only ${distinct.size}/${roads.length} road labels`);
});

test('dense z16 mixed-direction roads do not lose nearly every name to one global collision band', () => {
  const p = createProject();
  applyStyleBundle(p, bundle, { replace: true });
  const roads = [];
  for (let i = 0; i < 12; i++) {
    roads.push(addFeature(p, 'street', [{ x: 0, y: i * 180 }, { x: 2400, y: i * 180 }], { name: `横向道路-${i}` }));
    roads.push(addFeature(p, 'street', [{ x: i * 180, y: 0 }, { x: i * 180, y: 2400 }], { name: `纵向道路-${i}` }));
  }
  const marks = labelLayout(p, roads, 2 ** 16 / 156543.033928, { x: 0, y: 0, w: 2400, h: 2400, x2: 2400, y2: 2400 });
  const distinct = new Set(marks.map(mark => mark.id));
  assert.ok(distinct.size >= 10, `mixed z16 network retained only ${distinct.size}/${roads.length} road labels`);
});

test('road names are not erased by unrelated water-line labels', () => {
  const p = createProject();
  applyStyleBundle(p, bundle, { replace: true });
  const roads = [], rivers = [];
  for (let i = 0; i < 12; i++) {
    roads.push(addFeature(p, 'primary', [{ x: 0, y: i * 110 }, { x: 2400, y: i * 110 }], { name: `道路-${i}` }));
    rivers.push(addFeature(p, 'river', [{ x: 0, y: i * 110 + 42 }, { x: 2400, y: i * 110 + 42 }], { name: `河流-${i}` }));
  }
  const marks = labelLayout(p, [...roads, ...rivers], 2 ** 17 / 156543.033928,
    { x: 0, y: 0, w: 2400, h: 1500, x2: 2400, y2: 1500 });
  const roadIds = new Set(marks.filter(mark => roads.some(feature => feature.id === mark.id)).map(mark => mark.id));
  assert.ok(roadIds.size >= 10, `water labels erased too many road names: ${roadIds.size}/${roads.length}`);
});

test('line-label collision boxes use the source text margin instead of an editor-wide extra pad', () => {
  const p = createProject();
  applyStyleBundle(p, bundle, { replace: true });
  const roads = [];
  for (let i = 0; i < 30; i++) {
    roads.push(addFeature(p, 'tertiary', [{ x: 0, y: i * 55 }, { x: 2400, y: i * 55 }], { name: `三级道路-${i}` }));
  }
  const marks = labelLayout(p, roads, 2 ** 16 / 156543.033928, { x: 0, y: 0, w: 2400, h: 1700, x2: 2400, y2: 1700 });
  const distinct = new Set(marks.map(mark => mark.id));
  assert.ok(distinct.size >= 20, `tight z16 tertiary network retained only ${distinct.size}/${roads.length} road labels`);
});

// OSM Carto 104dc51f roads.mss #railways-text-name and #roads-text-name.
for (const preset of [...styleBundles, JSON.parse(fs.readFileSync('assets/style-presets/bright.style', 'utf8'))]) {
  test(preset.name + ' names have stable zoom thresholds and never shrink while zooming in', () => {
    const p=createProject();
    applyStyleBundle(p,preset,{replace:true});
    for (const c of categories) {
      const f={category:c.id,geometry:c.geometry,style:{},nodes:[]};
      let last=0;
      for (let z=0;z<=24;z++) {
        const s=resolvedTextStyle(p,f,z);
        if (s.opacity===0 || z<s.minZoom || z>s.maxZoom) continue;
        assert.notEqual(s.minZoom,24,c.id);
        if (s.sizePx==null) continue;
        assert.ok(s.sizePx>=last,c.id+' shrank at '+z);
        last=s.sizePx;
      }
    }
  });
}
for(const preset of styleBundles) {
  test(preset.name+' real line labels at zoom transitions',()=>{
    const p=createProject();
    applyStyleBundle(p,preset,{replace:true});
    for (const [id,start,sizes] of [
      ['rail',14,[10,10,10,11,11,12]],['rail_highspeed',11,[10,10,10,10,10,10,11,11,12]],
      ['rail_preserved',17,[10,10,11]],['primary',13,[8,9,10,10,11,11,12]],
      ['bridleway',16,[9,11,11,11]],
    ]) {
      const f=addFeature(p,id,[{x:0,y:100},{x:50000,y:100}],{name:'Test',extensions:{smartRoad:{enabled:false}}});
      const marks=z=>labelLayout(p,[f],2**z/156543.033928).filter(m=>m.id===f.id);
      assert.equal(marks(start-0.25).length,0,id);
      sizes.forEach((size,i)=>assert.equal(marks(start+i)[0]?.size,size,id+' z'+(start+i)));
    }
    for(const [id,start] of Object.entries({natural_cape:14,natural_peninsula:16,historic_city_gate:17,
      man_made_ceremonial_gate:17,vehicle_inspection:17,public_bookcase:19,parcel_locker:19,information:19})){
      const f=addFeature(p,id,[{x:100,y:100}],{name:'Test'});
      assert.equal(labelLayout(p,[f],2**(start-1)/156543.033928).length,0,id);
      assert.equal(labelLayout(p,[f],2**start/156543.033928)[0]?.size,10,id);
    }
    for(const id of ['bench','traffic_signals','crossing']){
      const f=addFeature(p,id,[{x:100,y:100}],{name:'Hidden'});
      assert.equal(labelLayout(p,[f],2**24/156543.033928).length,0,id);
    }
  });
}
