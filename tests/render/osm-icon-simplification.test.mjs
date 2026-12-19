import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { webcrypto } from 'node:crypto';
import { createProject, categories, addFeature } from '../../src/editor/model/model.js';
import { resolvedStyle, resolvedTextStyle } from '../../src/editor/model/style-resolver.js';
import { labelLayout } from '../../src/editor/render/tiles.js';
globalThis.crypto ??= webcrypto;
const audit = JSON.parse(fs.readFileSync(new URL('../../test-fixtures/osm-carto-source/point-audit.json', import.meta.url)));
const facilityIds = new Set(categories.filter(c => c.group === '设施').map(c => c.id));
for (const entry of audit.filter(e => facilityIds.has(e.id))) {
  const simple = entry.steps.filter(s => !s.components?.length && s.visible &&
    ((!s.file && Number(s.size) > 0) || /\/square4_in6\.svg$/.test(s.file)));
  if (!simple.length) continue;
  test(`OSM simplified icon ${entry.id} has the authored shape and pixel size`, () => {
    const p = createProject();
    for (const step of simple) {
      const s = resolvedStyle(p, { category: entry.id, geometry: 'point' }, step.zoom);
      const expectedSize = step.file ? 4 : step.size;
      assert.equal(s.iconShape, step.file ? 'square' : 'circle');
      assert.equal(s.iconSizePx, expectedSize, `${entry.id} z${step.zoom}: actual screen diameter`);
      assert.equal(s.iconVisible, true);
    }
    const last = simple.at(-1), formal = entry.steps.find(s => s.zoom > last.zoom && s.visible && s.file && !/\/square4_in6\.svg$/.test(s.file));
    if (formal) {
      const s = resolvedStyle(p, { category: entry.id, geometry: 'point' }, formal.zoom);
      assert.equal(s.iconShape, 'custom');
      assert.ok(s.iconSvg);
    }
  });
}

for (const id of ['tree', 'fountain']) test(`OSM ${id} retains its combined concentric markers`, () => {
  const p=createProject(), entry=audit.find(e=>e.id===id);
  for(const step of entry.steps.filter(s=>s.components?.length)) {
    const style=resolvedStyle(p,{category:id,geometry:'point'},step.zoom);
    assert.equal(style.iconShape,'custom');
    assert.equal(style.iconSizePx,Math.max(...step.components.map(c=>c.sizePx)));
    for(const c of step.components) assert.ok(style.iconSvg.includes(`<circle r="${c.sizePx/2}" fill="${c.color}" opacity="${c.opacity}"/>`));
  }
});

for(const entry of audit.filter(e=>facilityIds.has(e.id)&&e.steps.some(s=>s.components?.length||s.visible&&((!s.file&&s.size>0)||/\/square4_in6\.svg$/.test(s.file))))) {
  test(`OSM affected facility text ${entry.id} retains the source visibility and placement`,()=>{
    const p=createProject(), f=addFeature(p,entry.id,[{x:500,y:500}],{name:'Sample'});
    for(const step of entry.steps) {
      const zoom=Math.min(24,step.zoom+.1),label=resolvedTextStyle(p,f,zoom),
        marks=labelLayout(p,p.features,2**zoom/156543.033928);
      if(!step.label) assert.equal(marks.length,0,entry.id+' z'+zoom+' has no authored label');
      else {
        assert.equal(label.sizePx,step.label.sizePx,entry.id+' font size');
        assert.equal(label.color,step.label.color,entry.id+' text color');
        assert.equal(label.dy,step.label.dy,entry.id+' text offset');
        if(step.label.dy>0) assert.equal(label.position,'below');
      }
    }
  });
}
