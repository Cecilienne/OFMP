import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { createProject, addFeature } from "../../src/editor/model/model.js";
import { builtInStylePreset, applyStyleBundle } from "../../src/editor/model/style-io.js";
import { resolvedStyle } from "../../src/editor/model/style-resolver.js";
import { applyLayerStyleEdit } from "../../src/editor/model/layer-style-edit.js";
import { createStyleArchive, readStyleFile } from "../../src/editor/model/style-package.js";
import { unzipSync, zipSync, strToU8, strFromU8 } from "../../assets/vendor/fflate/fflate.js";

test('portable styles round-trip artwork larger than the former ZIP entry limit', () => {
  const bundle = builtInStylePreset(createProject(), 'osm');
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><!--' +
    'x'.repeat(8_100_000) + '--><path d="M0 0L1 1"/></svg>';
  bundle.styles.cafe.iconSvg = svg;
  assert.equal(readStyleFile(createStyleArchive(bundle)).styles.cafe.iconSvg, svg);
});

test('changing a layer fill applies at every zoom and structure, without flattening line rules', () => {
  const p=createProject(); applyStyleBundle(p,builtInStylePreset(p,'osm'));
  const f=addFeature(p,'primary',[{x:0,y:0},{x:100,y:0}]);
  const previous=p.styles.primary.color;
  applyLayerStyleEdit(p,'primary',{style:{...p.styles.primary,color:'#15ab78'},styleRanges:p.extensions.display.styleRanges.primary,minZoom:8,maxZoom:null,policies:{allowColor:false}});
  for(const structure of ['ground','bridge','tunnel']) for(const zoom of [12,15,18,20]) {
    f.structure=structure;
    assert.equal(resolvedStyle(p,f,zoom).color,'#15ab78',`${structure} z${zoom}; former ${previous}`);
  }
});

test('the built-in OSM source can export a self-contained style archive', async()=>{
  const source = JSON.parse(await fs.readFile('assets/style-presets/osm-carto.style', 'utf8'));
  const bytes = createStyleArchive(builtInStylePreset(createProject(), 'osm'));
  const data = Buffer.from(bytes);
  assert.equal(data.readUInt32LE(0),0x04034b50);
  const files=unzipSync(data);
  assert.ok(files['style.json']);
  const refs=JSON.stringify(JSON.parse(strFromU8(files['style.json']))).match(/icons\/[^"\\]+\.svg/g);
  assert.ok(refs.length>80);
  for(const ref of refs)assert.ok(files[ref],`missing packaged SVG ${ref}`);
  assert.ok(Object.keys(files).some(f=>f.startsWith('LICENSES/')));
  const bundle=readStyleFile(data);
  assert.deepEqual(bundle.theme,source.theme);
  assert.match(bundle.styles.metro_station.iconSvg,/<svg/);
  assert.ok(!JSON.stringify(bundle).includes('icons/'));
  assert.deepEqual(readStyleFile(createStyleArchive(bundle)),bundle);
});

test('archives recover a missing layer icon but reject traversal and external dependencies',()=>{
  const bundle=builtInStylePreset(createProject(),'osm');
  bundle.styles.metro_station.iconSvg='icons/missing.svg';
  const recovered=readStyleFile(zipSync({'style.json':strToU8(JSON.stringify(bundle))}));
  assert.deepEqual(recovered.styles.metro_station,builtInStylePreset(createProject(),'osm').styles.metro_station);
  assert.ok(recovered.recoveredLayers.includes('metro_station'));
  assert.throws(()=>readStyleFile(zipSync({'../style.json':strToU8(JSON.stringify(bundle))})),/路径/);
  bundle.styles.metro_station.iconSvg='<svg><image href="other.png"/></svg>';
  assert.throws(()=>createStyleArchive(bundle),/外部文件/);
});
