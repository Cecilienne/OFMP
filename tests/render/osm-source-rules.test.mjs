import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { OSM_CARTO_STYLE } from "../../src/editor/model/style-resource.js";
import { category, createProject, addFeature } from "../../src/editor/model/model.js";
import {resolvedStyle,resolvedTextStyle} from '../../src/editor/model/style-resolver.js';
import { drawing, lineWidth } from '../../src/editor/render/render.js';
import { geometryPaintedAtZoom } from '../../src/editor/render/tiles.js';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
const json=JSON.parse(fs.readFileSync('assets/style-presets/osm-carto.style','utf8'));
const project={styles:json.styles,extensions:{display:json.display,stylePolicies:json.policies}};
const at=(id,z,structure='ground')=>{const f={category:id,geometry:category(id).geometry,structure,style:{}};return {...resolvedStyle(project,f,z),label:resolvedTextStyle(project,f,z)};};
test('editable OSM JSON and built-in preset are identical',()=>assert.deepEqual(OSM_CARTO_STYLE,json));
test('overview highways use Carto fill, translucent white halo, and the authored integer-zoom widths', () => {
  const p = createProject();
  const roads = {
    motorway: [6, '#e66e89', [0.4, 0.8, 1, 1.4, 1.9, 2]],
    trunk: [6, '#f6967a', [0.4, 0.6, 1, 1.4, 1.9, 1.9]],
    primary: [8, '#f4c37d', [1, 1.4, 1.8, 1.8]],
    secondary: [9, '#bbbbbb', [1, 1.1, 1.1]],
  };
  for (const [id, [first, color, widths]] of Object.entries(roads)) {
    const f = addFeature(p, id, [{ x: 0, y: 0 }, { x: 1000, y: 0 }], {
      extensions: { smartRoad: { enabled: false } },
    });
    for (const [index, width] of widths.entries()) {
      const z = first + index, scale = 2 ** z / 156543.033928;
      const s = at(id, z);
      assert.equal(s.color, color, id + ' z' + z);
      assert.equal(s.edgeColor, '#ffffff', id + ' z' + z);
      assert.equal(s.casingOpacity, 0.4, id + ' z' + z);
      assert.ok(Math.abs(lineWidth(p, f, scale) * scale - width) < 1e-8, id + ' z' + z);
    }
    assert.equal(at(id, 12).casingOpacity ?? 1, 1, id);
    assert.notEqual(at(id, 12).color, color, id);
  }
  const markup = drawing(p, { scale: 2 ** 9 / 156543.033928, labels: false });
  assert.match(markup, /data-casing="[^"]+"[^>]*><g opacity="0\.4"><path[^>]+stroke="#ffffff"/);
  for (const [, color] of Object.values(roads)) assert.ok(markup.includes(`stroke="${color}"`), color);
});
// These are explicit selectors in official amenity-points.mss/stations.mss,
// not guesses and not values read back from the preset under test.
for(const [id,zoom] of Object.entries({fuel:17,charging_station:17,bus_stop:16,traffic_signals:17,peak:11,spring:14,bench:19,waste_basket:19,recycling:19,restaurant:17,cafe:17,fast_food:17,bar:17,pub:17,hotel:17,bank:17,atm:18,toilets:18,rail_station:12,metro_station:14})) {
  test(`OSM ${id} first symbol zoom is ${zoom}`,()=>assert.equal(json.display.minZoom[id],zoom));
}
test('station square widths follow the official Carto bands',()=> {
  assert.equal(at('rail_station',12).iconSizePx,4);
  assert.equal(at('rail_station',14).iconSizePx,6);
  assert.equal(at('rail_station',15).iconSizePx,9);
  assert.equal(geometryPaintedAtZoom(project,{category:'metro_station',geometry:'point'},13),false);
  assert.equal(at('metro_station',14).iconSizePx,6);
  assert.equal(at('metro_station',16).iconSizePx,6);
});
test('official water-area selectors use the water-system layer and paint',()=> {
  for (const id of ['riverbank','dock']) {
    const c=json.styles[id];
    assert.ok(c);
    assert.equal(json.display.minZoom[id],0);
    assert.equal(c.color,json.styles.water.color);
  }
});
test('editor categories use the official tags for preserved rail, ferry and river',()=> {
  assert.deepEqual(category('rail_preserved').osm,{railway:'rail','railway:preserved':'yes'});
  assert.deepEqual(category('ferry').osm,{route:'ferry'});
  assert.deepEqual(category('river').osm,{waterway:'river'});
});
test('Carto point symbols keep their authored low/high zoom marker widths',()=> {
  assert.equal(at('tree',16).iconSizePx,2.5);
  assert.equal(at('tree',17).iconSizePx,5);
  assert.equal(at('tree',18).iconSizePx,10);
  assert.equal(at('tree',19).iconSizePx,15);
  assert.equal(at('tree',20).iconSizePx,30);
  assert.equal(at('bollard',17).iconSizePx,3);
  assert.equal(at('bollard',18).iconSizePx,4);
  for (const id of ['restaurant','cafe','fast_food','bar','pub','convenience','bakery','clothes','hairdresser']) {
    assert.equal(at(id,17).iconSizePx,4,id+' z17');
    const file=JSON.parse(fs.readFileSync('test-fixtures/osm-carto-source/point-audit.json','utf8'))
      .find(entry=>entry.id===id).steps.find(s=>s.zoom>=18&&s.file).file;
    const source=fs.readFileSync('test-fixtures/osm-carto-source/'+file,'utf8');
    const width=Number(source.match(/\bwidth="([\d.]+)"/)[1]);
    assert.equal(at(id,18).iconSizePx,width,id+' z18: official SVG intrinsic width');
  }
});
test('station label colour is the official HSL expression',()=>assert.equal(json.styles.rail_station.label.color,'#4958ad'));
for(const id of ['motorway','trunk','primary','secondary','tertiary']) {
  test(`OSM ${id} bridge uses black casing, without invented crossbars`,()=>{
    assert.equal(at(id,18,'bridge').edgeColor,'#000000');
    assert.equal(at(id,18,'bridge').bridgeSymbol,undefined);
  });
  test(`OSM ${id} tunnel border dash is 4/2 screen pixels`,()=>{
    const s=at(id,18,'tunnel');
    assert.equal(s.dashUnits,'px');assert.deepEqual(s.casingDashArray,[4,2]);assert.equal(s.pattern,'solid');
  });
}
test('OSM structure tunnel patterns are per transport layer',()=>{
  for (const [id,dash] of Object.entries({rail:[8,6],metro:[5,3],light_rail:[5,3],tram:[5,3],monorail:[3,4]})) {
    const s=at(id,18,'tunnel');
    assert.deepEqual(s.dashArray,dash,id); assert.equal(s.casingPattern,'none',id);
  }
});
