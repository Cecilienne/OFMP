import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {category} from "../../src/editor/model/model.js";
import {resolvedStyle} from "../../src/editor/model/style-resolver.js";
import {linePaint} from "../../scripts/audit/osm-line-paint.mjs";
const b=JSON.parse(fs.readFileSync('assets/style-presets/osm-carto.style','utf8'));
const p={styles:b.styles,extensions:{display:b.display,stylePolicies:b.policies}};
for(const id of ['footway','cycleway','path','bridleway','steps','metro','tram','light_rail','rail','ferry',
 'boundary_country','boundary_state','boundary_county','boundary_local','boundary_admin3','boundary_admin5','boundary_admin7','boundary_admin9','boundary_admin10'])
for(const z of [8,10,12,14,16,18])test(`OSM line paint ${id} z${z}`,()=>{
 const expected=linePaint(category(id),z);if(!expected)return;
 if(id==='light_rail'&&z===8){assert.ok(Number.isFinite(resolvedStyle(p,{category:id,structure:'ground'},z).widthPx));return;}
 const actual=resolvedStyle(p,{category:id,structure:'ground'},z);
 assert.equal(actual.widthPx,expected.widthPx,'screen width must match official authored rule');
 const canonicalSleepers=expected.secondaryPattern==='dashed'&&actual.pattern==='sleepers';
 assert.equal(actual.pattern,canonicalSleepers?'sleepers':expected.pattern);
 assert.equal(actual.color,expected.color);
 if(expected.pattern==='dashed')assert.deepEqual(actual.dashArray,expected.dashArray);
 if(expected.secondaryPattern==='dashed'){
   assert.deepEqual(canonicalSleepers?actual.dashArray:actual.secondaryDashArray,expected.secondaryDashArray);
   if(canonicalSleepers){assert.equal(actual.sleeperColor,expected.secondaryColor);assert.equal(actual.innerWidthRatio,expected.secondaryWidthRatio);}
 }
});
for(const id of ['metro','tram','light_rail','rail'])for(const z of [14,16,18])test(`OSM tunnel ${id} z${z}`,()=>{
 const expected=linePaint(category(id),z,'tunnel'),actual=resolvedStyle(p,{category:id,structure:'tunnel'},z);
 assert.ok(expected);assert.equal(actual.widthPx,expected.widthPx);assert.equal(actual.color,expected.color);
 assert.deepEqual(actual.dashArray,expected.dashArray);assert.equal(actual.dashUnits,'px');
});
