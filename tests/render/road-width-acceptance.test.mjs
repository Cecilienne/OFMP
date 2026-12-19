import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { createProject, addFeature } from "../../src/editor/model/model.js";
import { roadWidth, roadScreenFloor } from "../../src/editor/render/road-width.js";
import { lineWidth } from "../../src/editor/render/render.js";
import { deriveSmartProject } from "../../src/smart-roads/model/derived-project.js";
import { roadProfile, applyRoadProfile } from "../../src/smart-roads/model/profile.js";
import { detachRoadPart } from "../../src/smart-roads/model/detach-part.js";
import { resolvedStyle } from "../../src/editor/model/style-resolver.js";
import { junctions } from "../../src/editor/render/junctions.js";
import { joinedRoadEnds } from "../../src/editor/render/junction-terminals.js";
import { applyStyleBundle, builtInStylePreset } from '../../src/editor/model/style-io.js';

const scale=z=>2**z/156543.033928;
const official=fs.readFileSync('test-fixtures/osm-carto-source/roads.mss','utf8');
test('switching built-in presets changes only project appearance, keeping road data and drawing defaults', () => {
  const project = createProject();
  const road = addFeature(project, 'primary', [{ x: 0, y: 0 }, { x: 10, y: 0 }], { style: { widthM: 4 } });
  delete road.style.color; // A missing legacy paint value stays missing on a style switch.
  project.defaults.primary = { style: { widthM: 4 } };
  const mapData = () => JSON.stringify({
    nodes: project.nodes, features: project.features, relations: project.relations,
    references: project.references, defaults: project.defaults,
  });
  const initial = mapData();
  const background = project.extensions.styleTheme.background;
  for (const preset of ['gray', 'bright', 'dark', 'osm']) {
    applyStyleBundle(project, builtInStylePreset(project, preset), { replace: true, preset: true });
    assert.equal(mapData(), initial, preset);
    if (preset !== 'osm') assert.notEqual(project.extensions.styleTheme.background, background);
  }
});
test('saved equal-width roads ignore hidden per-object screen floors under uniform layer paint',()=>{
  const p=JSON.parse(fs.readFileSync('test-fixtures/road-width-saved-overrides.ofmp.json','utf8'));
  const scene=deriveSmartProject(p);
  const parents=p.features.filter(f=>f.extensions?.smartRoad?.enabled);
  assert.equal(parents.length,2);
  for(const z of [8,10,12,14,15,16,17]) {
    const s=scale(z);
    const groups=parents.map(f=>scene.smartBands.get(f.id).filter(c=>c.extensions?.smartPart?.role==='main'));
    for(const group of groups)assert.equal(group.length,2);
    const widths=groups.map(group=>group.map(c=>roadWidth(scene,c,s)*s));
    for(let i=0;i<2;i++)assert.ok(Math.abs(widths[0][i]-widths[1][i])<1e-8,`z${z}: ${JSON.stringify(widths)}`);
    for(const group of groups)for(const c of group)assert.equal(resolvedStyle(scene,c,z).screenFloorPx,undefined);
  }
});
for(const [id,zooms] of [['motorway',[6,7,8,9,10,11,12]],['trunk',[6,7,8,9,10,11,12]],['primary',[8,9,10,11,12]],['tertiary',[10,11,12]]]) {
  for(const z of zooms) test(`${id} z${z} overview floor comes from OSM Carto source`,()=>{
    // z12 is the full cased-road width, not a persistent overview minimum.
    const sourceZoom=Math.min(z,11);
    const expected=Number(official.match(new RegExp('@'+id+'-width-z'+sourceZoom+':\\s*([\\d.]+)'))?.[1]);
    assert.ok(Number.isFinite(expected));
    const p=createProject();
    assert.ok(Math.abs(roadScreenFloor(p,{category:id},scale(z))-expected)<1e-8);
  });
}
for(const id of ['motorway','trunk','primary','secondary','tertiary'])test(id+' and its link share the same width where both are visible',()=>{
  const p=createProject();
  const a=addFeature(p,id,[{x:0,y:0},{x:1000,y:0}],{style:{widthM:18}});
  const b=addFeature(p,id+'_link',[{x:0,y:30},{x:1000,y:30}],{style:{widthM:18}});
  const firstZoom=Math.max(p.extensions.display.minZoom[id],p.extensions.display.minZoom[id+'_link']);
  for(let z=firstZoom;z<=20;z+=.125)
    assert.ok(Math.abs(roadWidth(p,a,scale(z))-roadWidth(p,b,scale(z)))<1e-8,'z'+z);
});
test('wide roads preserve their metric width and shrink continuously through every overview boundary',()=>{
  const p=createProject();
  for(const widthM of [3,18,70,1000]) {
    const f=addFeature(p,'primary',[{x:0,y:0},{x:1000,y:0}],{style:{widthM}});
    let previous=0;
    for(let z=4;z<=20;z+=.02) {
      const w=roadWidth(p,f,scale(z)),px=w*scale(z);
      assert.ok(w>=widthM-1e-8);
      assert.ok(px>=previous-1e-8,'pixel width never falls while zooming in');
      if(previous)assert.ok(px/previous<=2**.021,'no sudden width jump at z'+z);
      previous=px;
    }
  }
});

test('a fixed-pixel road layer renders its authored width at every zoom',()=>{
  const p=createProject();
  p.styles.primary={color:'#fcd6a4',widthPx:4};
  p.extensions.stylePolicies={primary:{allowWidth:false}};
  const f=addFeature(p,'primary',[{x:0,y:0},{x:1000,y:0}],{style:{widthM:200}});
  for(const z of [6,10,12,15,17,20])assert.ok(Math.abs(roadWidth(p,f,scale(z))*scale(z)-4)<1e-8,'z'+z);
});

test('single-line presentation removes casing without replacing the object width',()=>{
  const p=createProject();
  p.styles.primary={color:'#888888',renderMode:'line'};
  const f=addFeature(p,'primary',[{x:0,y:0},{x:1000,y:0}],{style:{widthM:18}});
  for(const z of [12,15,17,20])assert.ok(Math.abs(lineWidth(p,f,scale(z))-roadWidth(p,f,scale(z)))<1e-8,'z'+z);
  p.styles.primary.widthPx=4;
  p.extensions.stylePolicies={primary:{allowWidth:false}};
  assert.ok(Math.abs(lineWidth(p,f,scale(17))*scale(17)-4)<1e-8);
});

test('width transitions only connect two style-declared width roads', () => {
  const p = createProject();
  const make = (category, nodes, style = {}) => addFeature(p, category, nodes.map(([x, y]) => ({ x, y })), { style });
  const primary = make('primary', [[0, 0], [100, 0]], { widthM: 18 });
  const tertiary = make('tertiary', [[0, 0], [-100, 0]], { widthM: 8 });
  const tapered = junctions(p, [primary, tertiary], scale(16), {
    width: f => lineWidth(p, f, scale(16)),
    color: f => resolvedStyle(p, f, 16).color,
    edge: () => 1,
  });
  assert.match(tapered.fills, /data-width-transition|<path/);

  const q = createProject();
  const footway = addFeature(q, 'footway', [{ x: 0, y: 0 }, { x: 100, y: 0 }], { style: { widthPx: 1.6 } });
  const steps = addFeature(q, 'steps', [{ x: 0, y: 0 }, { x: -100, y: 0 }], { style: { widthPx: 3 } });
  const lineOnly = junctions(q, [footway, steps], scale(16), {
    width: f => lineWidth(q, f, scale(16)),
    color: f => resolvedStyle(q, f, 16).color,
    edge: () => 1,
  });
  assert.equal(lineOnly.fills, '');

  // Eligibility comes from the active drawing style, not a hard-coded list
  // of excluded categories. If these layers are configured as width roads,
  // the same transition is available to them.
  Object.assign(q.styles.footway, { lineFamily:'road', casingPattern:'solid', widthUnits:'m', widthM: 5 });
  Object.assign(q.styles.steps, { lineFamily:'road', casingPattern:'solid', widthUnits:'m', widthM: 2 });
  footway.style = { widthM: 5 };
  steps.style = { widthM: 2 };
  q.extensions.stylePolicies.footway.allowWidth=true;
  q.extensions.stylePolicies.steps.allowWidth=true;
  delete q.extensions.display.styleRanges.footway;
  delete q.extensions.display.styleRanges.steps;
  const styledFootways = junctions(q, [footway, steps], scale(16), {
    width: f => lineWidth(q, f, scale(16)),
    color: f => resolvedStyle(q, f, 16).color,
    edge: () => 1,
  });
  assert.notEqual(styledFootways.fills, '');

  steps.style = { renderMode: 'line', widthPx: 3 };
  q.extensions.display.styleRanges.steps = [{ minZoom: 0, maxZoom: 24, style: { lineFamily: 'plain', widthUnits: 'px', widthPx: 3 } }];
  const primaryOnQ = addFeature(q, 'primary', [{ x: 0, y: 0 }, { x: -100, y: 0 }], { style: { widthM: 18 } });
  const mixed = junctions(q, [steps, primaryOnQ], scale(16), {
    width: f => lineWidth(q, f, scale(16)),
    color: f => resolvedStyle(q, f, 16).color,
    edge: () => 1,
  });
  assert.equal(mixed.fills, '');
});

test('a screen-width line without band semantics does not create a road taper', () => {
  const p = createProject();
  const make = (category, nodes, style) => addFeature(p, category,
    nodes.map(([x, y]) => ({ x, y })), { style });
  // Imported custom line styles may declare widthPx without renderMode. They
  // are still strokes, not filled road bands, so the junction renderer must
  // not invent a tapered area between them.
  // Use the registered custom-line category for both features.  Their
  // per-object widths differ, but neither object declares the band semantic
  // required for a road taper.
  const a = make('custom_line', [[0, 0], [100, 0]], { widthPx: 8 });
  const b = make('custom_line', [[0, 0], [-100, 0]], { widthPx: 2 });
  const result = junctions(p, [a, b], scale(16), {
    width: f => lineWidth(p, f, scale(16)),
    color: f => resolvedStyle(p, f, 16).color || '#888',
    edge: () => 1,
  });
  assert.equal(result.fills, '');
});

test('width transitions use style semantics even when one endpoint is a bridge or tunnel', () => {
  const p = createProject();
  const ground = addFeature(p, 'primary', [{ x: 0, y: 0 }, { x: 100, y: 0 }], {
    style: { widthM: 18, renderMode: 'band' },
  });
  const bridge = addFeature(p, 'primary', [{ x: 0, y: 0 }, { x: -100, y: 0 }], {
    structure: 'bridge',
    style: { widthM: 8, renderMode: 'band' },
  });
  const result = junctions(p, [ground, bridge], scale(16), {
    width: f => lineWidth(p, f, scale(16)),
    color: f => resolvedStyle(p, f, 16).color || '#888',
    edge: () => 1,
  });
  assert.match(result.fills, /data-width-transition|<path/);
});

test('terminal joining uses the same band semantics for custom road categories', () => {
  const p = createProject();
  const through = addFeature(p, 'primary', [{ x: -100, y: 0 }, { x: 100, y: 0 }], {
    style: { widthM: 12, renderMode: 'band' },
  });
  const footway = addFeature(p, 'footway', [{ x: 0, y: 0 }, { x: 0, y: 80 }], {
    style: { widthM: 4, renderMode: 'band', startCap: 'round' },
  });
  const result = joinedRoadEnds(p, [through, footway], f => lineWidth(p, f, scale(16)));
  const joined = result.find(f => f.id === footway.id);
  assert.equal(joined.style?.startCap, 'butt', 'a band footway entering a band road must join at the shared interior point');
});

test('width transition border inherits the endpoint edge color without duplicating round endpoint caps', () => {
  const p = createProject();
  p.styles.primary = { ...p.styles.primary, edgeColor: '#112233' };
  p.styles.tertiary = { ...p.styles.tertiary, edgeColor: '#445566' };
  const wide = addFeature(p, 'primary', [{ x: 0, y: 0 }, { x: 100, y: 0 }], {
    style: {
      widthM: 18,
      renderMode: 'band',
      startCap: 'round',
      endCap: 'round',
    },
  });
  const narrow = addFeature(p, 'tertiary', [{ x: 0, y: 0 }, { x: -100, y: 0 }], {
    style: {
      widthM: 8,
      renderMode: 'band',
      startCap: 'round',
      endCap: 'round',
    },
  });
  const result = junctions(p, [wide, narrow], scale(16), {
    width: f => lineWidth(p, f, scale(16)),
    color: f => resolvedStyle(p, f, 16).color || '#888',
    edge: () => 1,
  });
  assert.match(result.borders, /#445566/);
  assert.doesNotMatch(result.borders, /stroke-linecap="round"/);
});

for (const version of [1,2]) for (const materialized of [false,true]) for (const medianWidth of [0,3,50]) {
  test(`equal-total two-direction roads have equal screen envelopes, v${version}, edited=${materialized}, median=${medianWidth}`,()=>{
    const widths=[];
    for(const [forwardWidth,backwardWidth] of [[22,22],[4,40],[40,4],[8,36]]){
      const p=createProject();
      const source=addFeature(p,'secondary',[{x:0,y:0},{x:1000,y:0}],{style:{widthM:44}});
      applyRoadProfile(p,source,{...roadProfile(source,44),version,enabled:true,mode:version===1?'divided':'undivided',forwardWidth,backwardWidth,medianWidth});
      if(materialized){
        const scene=deriveSmartProject(p);
        const member=scene.features.find(f=>f.extensions?.smartPart?.band==='forward');
        const f=detachRoadPart(p,scene,member);
        // Moving away and back must not change the width path or leave a flag.
        const node=p.nodes[f.nodes[0]],before={...node};node.y+=3;Object.assign(node,before);
      }
      const scene=deriveSmartProject(p),main=scene.features.filter(f=>f.extensions?.smartPart?.role==='main');
      const envelopes=[];
      for(const z of [10,12,14,15,16,17]){
        const s=scale(z),bounds=main.map(f=>{
          const y=scene.nodes[f.nodes[0]].y*s;
          const half=lineWidth(scene,f,s)*s/2;
          return [y-half,y+half];
        });
        envelopes.push(Math.max(...bounds.map(b=>b[1]))-Math.min(...bounds.map(b=>b[0])));
      }
      widths.push(envelopes);
    }
    for(const value of widths.slice(1))for(let i=0;i<value.length;i++)assert.ok(Math.abs(value[i]-widths[0][i])<1e-8,`zoom case ${i}: ${value[i]} vs ${widths[0][i]}`);
  });
}
