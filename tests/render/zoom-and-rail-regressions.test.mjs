import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { createProject, addFeature, projectCategories, validateProject } from "../../src/editor/model/model.js";
import { builtInStylePreset, applyStyleBundle } from "../../src/editor/model/style-io.js";
import { resolvedStyle, resolvedTextStyle } from "../../src/editor/model/style-resolver.js";
import { labelMetrics } from "../../src/editor/model/catalog.js";
import { drawing, lineWidth } from "../../src/editor/render/render.js";
import { roadScreenFloor } from "../../src/editor/render/road-width.js";
import { setStructureSpan } from "../../src/editor/geometry/bridges.js";
globalThis.crypto ??= webcrypto;
const scale = z => 2 ** z / 156543.033928;
function fixture() { const p = createProject(); applyStyleBundle(p, builtInStylePreset(p, 'osm'), { replace: true }); return p; }
test('rail bridge has OSM black outer casing, white deck and grey railway', () => {
  const p = fixture(), f = addFeature(p, 'rail', [{x:100,y:100},{x:900,y:100}], {structure:'bridge'});
  const style = resolvedStyle(p, f, 16);
  assert.equal(style.casingWidthPx, undefined);
  assert.equal(style.edgeWidthPx, .75);
  assert.equal(style.backgroundWidthPx, 5);
  assert.equal(style.backgroundColor, '#ffffff');
  const svg = drawing(p, {scale:scale(16),labels:false});
  assert.ok(svg.includes('data-stroke-background='), 'actual renderer must paint the deck');
});

for (const preset of ['gray', 'dark']) test(`${preset} transport bridges use the same paint as ground despite saved object structure styles`, () => {
  const p = createProject();
  const layers = projectCategories(p).filter(layer => layer.group === '交通路线' && layer.geometry === 'line');
  const lines = layers.map((layer, index) => {
    const y = 60 + 30 * index;
    const a = { x: 200, y }, b = { x: 400, y };
    const line = addFeature(p, layer.id, [{ x: 100, y }, a, b, { x: 500, y }], {
      style: { color: '#47596b', structureStyles: {
        bridge: { edgeColor: '#000000', backgroundColor: '#ffffff', casingWidthPx: 6.5 },
      } },
    });
    setStructureSpan(p, line, a, b, 'bridge');
    return line;
  });
  applyStyleBundle(p, builtInStylePreset(p, preset), { replace: true, preset: true });
  const reopened = validateProject(JSON.parse(JSON.stringify(p)));
  for (const line of reopened.features) {
    const bridge = { ...line, structure: 'bridge' };
    assert.equal(line.spans[0].kind, 'bridge');
    assert.equal(line.spans[0].level, 1);
    for (let zoom = 0; zoom <= 24; zoom += 0.5)
      assert.deepEqual(resolvedStyle(reopened, bridge, zoom), resolvedStyle(reopened, line, zoom), `${line.category} at z${zoom}`);
  }
  const rail = lines.find(line => line.category === 'rail');
  assert.equal(resolvedStyle(reopened, reopened.features.find(line => line.id === rail.id), 17).color, '#47596b');
  const markup = drawing(reopened, { scale: scale(17), labels: false });
  const casing = markup.match(new RegExp(`<g data-casing="${rail.id}" data-bridge="[^"]+"[^>]*><path [^>]*stroke="([^"]+)"`));
  assert.equal(casing?.[1], preset === 'dark' ? reopened.extensions.styleTheme.background : '#ffffff');
});

test('older railway zoom rules drop disabled secondary widths and keep them when a range enables the stroke', () => {
  const project = createProject();
  applyStyleBundle(project, builtInStylePreset(project, 'gray'), { replace: true });
  const ranges = project.extensions.display.styleRanges.rail;
  ranges.unshift({ minZoom: 12, maxZoom: 14, style: { secondaryWidthRatio: 0.375 } });
  const enabled = structuredClone(project);
  enabled.extensions.display.styleRanges.rail.push({
    minZoom: 13, maxZoom: 13, style: { secondaryPattern: 'solid' },
  });
  assert.equal(validateProject(enabled).extensions.display.styleRanges.rail[0].style.secondaryWidthRatio, 0.375);
  assert.ok(validateProject(project).extensions.display.styleRanges.rail.every(rule => !('secondaryWidthRatio' in rule.style)));
});

test('old dark preset casings upgrade without replacing edited layer colours', () => {
  const project = createProject();
  applyStyleBundle(project, builtInStylePreset(project, 'dark'), { replace: true });
  project.styles.rail.edgeColor = '#ffffff';
  project.styles.metro.edgeColor = '#ffffff';
  project.extensions.display.styleRevisionByLayer = { metro: 1 };
  validateProject(project);
  assert.equal(project.styles.rail.edgeColor, project.extensions.styleTheme.background);
  assert.equal(project.styles.metro.edgeColor, '#ffffff');
});
for (const id of ['rail','metro','light_rail','tram']) test(`${id} zoom widths use discrete authored range values`, () => {
  const p=fixture(), f=addFeature(p,id,[{x:0,y:0},{x:500,y:0}]);
  for (let z=Math.max(9,p.extensions.display.minZoom[id]+1);z<=19;z++) {
    const left=resolvedStyle(p,f,z-0.2), right=resolvedStyle(p,f,z+0.2);
    assert.ok(Number.isFinite(lineWidth(p,f,scale(z-0.2))));
    assert.ok(Number.isFinite(lineWidth(p,f,scale(z+0.2))));
    if (JSON.stringify(left) === JSON.stringify(right)) assert.deepEqual(left,right);
  }
});
for(const id of ['rail','metro','light_rail'])test(`${id} bridge uses discrete deck and casing ranges`,()=>{
  const p=fixture(),f=addFeature(p,id,[{x:0,y:0},{x:500,y:0}],{structure:'bridge'});
  for(let z=12;z<=19;z++){
    const style=resolvedStyle(p,f,z+0.25);
    assert.ok(Number.isFinite(lineWidth(p,f,scale(z+0.25))));
    if(style.casingPattern!=='none'&&style.backgroundWidthPx!==undefined)
      assert.ok(style.edgeWidthPx >= 0 && style.casingWidthPx === undefined, `bridge uses visible-width notation at z${z}`);
  }
});
for(const [id,z] of [['rail',12],['metro',13],['light_rail',13]])test(`${id} bridge keeps one authored value throughout each integer range`,()=>{
  const p=fixture(),f={category:id,structure:'bridge'};
  assert.deepEqual(resolvedStyle(p,f,z+0.2),resolvedStyle(p,f,z+0.8));
});
for (const id of ['rail_station','metro_station']) test(`${id} names remain on one line`, () => {
  const p=fixture(), f=addFeature(p,id,[{x:0,y:0}],{name:'人民广场地铁车站'});
  for (const z of [15,16,18,20]) assert.deepEqual(labelMetrics(f,scale(z),resolvedTextStyle(p,f,z)).lines,[f.name]);
});
for (const id of ['primary','secondary','tertiary','street','service']) test(`${id}: overview rules are explicit and close-up casing returns`, () => {
  const p=fixture(), f=addFeature(p,id,[{x:0,y:0},{x:500000,y:0}],{style:{widthM:8}});
  const overview=p.extensions.display.styleRanges[id].find(r=>r.style?.casingPattern==='none'||r.style?.casingOpacity<1);
  assert.ok(overview, 'an explicit overview rule exists');
  const low=resolvedStyle(p,f,overview.minZoom);
  assert.ok(low.casingPattern==='none'||low.casingOpacity<1);
  assert.notEqual(resolvedStyle(p,f,17).casingPattern,'none');
  assert.equal(resolvedStyle(p,f,17).casingOpacity??1,1);
  assert.ok(roadScreenFloor(p,f,scale(14))<=2,'high-zoom floor cannot retain the large normal Carto stroke');
  assert.ok(drawing(p,{scale:scale(p.extensions.display.minZoom[id]),labels:false}).includes(`data-id="${f.id}"`));
});
