import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import {displayAudit} from "../../scripts/audit/osm-layer-rules.mjs";
import {createProject, addFeature} from "../../src/editor/model/model.js";
import {applyStyleBundle} from "../../src/editor/model/style-io.js";
import {resolvedStyle} from "../../src/editor/model/style-resolver.js";
import {drawing} from "../../src/editor/render/render.js";
const preset=JSON.parse(fs.readFileSync('assets/style-presets/osm-carto.style','utf8'));
for (const row of displayAudit().filter(row=>row.status==='authored')) {
  test(`OSM geometry/name start: ${row.id} from ${row.source}`,()=>{
    assert.equal(preset.display.minZoom[row.id],row.minZoom);
  });
}
test('OSM subway tunnel is a 5/3 surface dash, not highway tunnel casing',()=>{
  const p=createProject();applyStyleBundle(p,preset,{replace:true});
  const f=addFeature(p,'metro',[{x:0,y:0},{x:100,y:0}]);f.structure='tunnel';
  const s=resolvedStyle(p,f,16);
  assert.equal(s.pattern,'dashed');assert.deepEqual(s.dashArray,[5,3]);
  assert.equal(s.casingPattern,'none');
  const svg=drawing(p,{scale:2**16/156543.033928,labels:false});
  assert.doesNotMatch(svg,/data-casing=/);
  assert.match(svg,/stroke-dasharray=/);
});
test('a layer-authored solid pattern is respected on normally dashed path categories',()=>{
  const p=createProject();p.extensions.display={...(p.extensions.display||{}),lodEnabled:false};
  addFeature(p,'footway',[{x:0,y:0},{x:100,y:0}]);
  p.styles.footway={pattern:'solid'};
  assert.doesNotMatch(drawing(p,{scale:1,labels:false}),/stroke-dasharray=/);
});
test('each boundary level uses its OSM compound dash at z14',()=>{
  const expected={boundary_country:[36,2,8,2],boundary_state:[16,4,3,4,3,4],boundary_county:[16,2,3,2],boundary_local:[10,2,2,2,3,2,2,2]};
  const p=createProject();applyStyleBundle(p,preset,{replace:true});
  for (const [id,dash] of Object.entries(expected)) {
    const s=resolvedStyle(p,{category:id},14);
    assert.deepEqual(s.secondaryDashArray||s.dashArray,dash,id);
    assert.equal(s.dashUnits,'px');
  }
});
