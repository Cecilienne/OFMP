import test from'node:test';import assert from'node:assert/strict';import{webcrypto}from'node:crypto';globalThis.crypto??=webcrypto;import{createProject,validateProject,categories}from'../../src/editor/model/model.js';import{COMMON_TYPES}from'../../src/editor/model/catalog.js';import{STYLE_PRESETS}from'../../src/editor/model/style-resource.js';import{validateStyleBundle}from'../../src/editor/model/style-io.js';
test('contours are ordinary editable special-line layers in all three style bundles',()=>{
  const list=categories.filter(c=>c.group==='特殊线条'),at=list.findIndex(c=>c.id==='boundary_admin10');assert.equal(list[at+1].id,'contour');assert.equal(list[at+2].id,'contour_major');
  for(const key of ['osm','gray','dark']){const b=STYLE_PRESETS[key];validateStyleBundle(b);for(const id of ['contour','contour_major']){assert.ok(COMMON_TYPES.has(id));assert.equal(b.styles[id].widthUnits,'px');assert.equal(b.styles[id].pattern,'solid');assert.equal(b.styles[id].casingPattern,'none');if(key==='dark'){assert.equal(b.styles[id].color,'#ffffff');assert.equal(b.styles[id].label.color,'#ffffff');assert.equal(b.styles[id].label.haloColor,'#000000');}}}
});
test('old maps receive the corresponding preset contours without changing existing layers',()=>{
  for(const key of ['osm','gray','dark']){const p=createProject();delete p.extensions.contourCatalogVersion;p.extensions.styleTheme=structuredClone(STYLE_PRESETS[key].theme);delete p.styles.contour;delete p.styles.contour_major;p.extensions.display.favorites=['building'];p.extensions.layerOrder={'特殊线条':['boundary_admin10','fence']};const q=validateProject(p);assert.equal(q.styles.contour.color,STYLE_PRESETS[key].styles.contour.color);assert.ok(q.extensions.display.favorites.includes('contour_major'));assert.deepEqual(q.extensions.layerOrder['特殊线条'],['boundary_admin10','contour','contour_major','fence']);}
});
test('legacy orange contour defaults become gray while authored colors remain',()=>{
  const p=createProject();delete p.extensions.contourColorVersion;p.styles.contour.color='#c45700';p.styles.contour.label.color='#bc7e55';
  p.styles.contour_major.color='#123456';
  const q=validateProject(p);assert.equal(q.styles.contour.color,'#888888');
  assert.equal(q.styles.contour.label.color,'#777777');assert.equal(q.styles.contour_major.color,'#123456');
  for(const key of ['osm','gray'])for(const id of ['contour','contour_major'])assert.equal(STYLE_PRESETS[key].styles[id].color,'#888888');
});
