import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { createProject, addFeature } from '../../src/editor/model/model.js';
import { resolvedStyle, resolvedTextStyle, styleRange, objectPropertyAllowed } from '../../src/editor/model/style-resolver.js';
import { lineWidth, drawing } from '../../src/editor/render/render.js';
import { applyObjectStyleEdit } from '../../src/editor/model/layer-style-edit.js';

test('custom objects can own style and zoom ranges independently of their category', () => {
  const project = createProject();
  project.styles.custom_line = { color: '#123456', widthM: 12, renderMode: 'band' };
  project.extensions.display.styleRanges.custom_line = [{ minZoom: 12, maxZoom: 24, style: { color: '#abcdef', widthM: 20 } }];
  const feature = addFeature(project, 'custom_line', [{ x: 0, y: 0 }, { x: 50, y: 0 }], {
    style: { color: '#ff0000', widthM: 7 },
    styleRanges: [{ minZoom: 15, maxZoom: 24, style: { color: '#00ff00', widthM: 9 } }],
  });
  assert.equal(styleRange(project, feature, 16).color, '#00ff00');
  assert.equal(resolvedStyle(project, feature, 16).color, '#00ff00');
  assert.equal(resolvedStyle(project, feature, 16).widthM, 9);
});

test('custom paint is independent of obsolete category paint and permissions', () => {
  const p=createProject();p.styles.custom_line={color:'#123456',widthPx:90,label:{sizePx:99}};
  p.extensions.stylePolicies.custom_line={allowColor:false,allowStyle:false,allowWidth:false};
  const f=addFeature(p,'custom_line',[{x:0,y:0},{x:100,y:0}]);
  applyObjectStyleEdit(f,{style:{color:'#ff0000',widthM:7,renderMode:'band',label:{sizePx:12}},styleRanges:[{minZoom:15,maxZoom:15.9,style:{color:'#00ff00',structureStyles:{bridge:{color:'#abcdef'}},label:{sizePx:14}}},{minZoom:17,style:{color:'#ffffff'}}]});
  assert.equal(objectPropertyAllowed(p,f,'color'),true);
  assert.equal(resolvedStyle(p,f,16).color,'#00ff00','fractional gaps follow the shared range resolver');
  assert.equal(resolvedStyle(p,f,16).widthPx,undefined,'obsolete category width cannot leak into objects');
  f.structure='bridge';assert.equal(resolvedStyle(p,f,16).color,'#abcdef');
  assert.equal(resolvedTextStyle(p,f,16).sizePx,14);
});

test('a custom band uses the same width, casing and bridge renderer as a normal road',()=>{
 const p=createProject();p.extensions.display.lodEnabled=false;
 const points=[{x:20,y:100},{x:400,y:100}];const normal=addFeature(p,'street',points);
 const custom=addFeature(p,'custom_line',points);
 custom.style=structuredClone(resolvedStyle(p,normal));custom.styleRanges=structuredClone(p.extensions.display.styleRanges.street||[]);
 for(const z of [10,14,16,19]){const scale=2**z/156543.033928;
   assert.equal(lineWidth(p,custom,scale),lineWidth(p,normal,scale),'width parity at z'+z);
 }
 p.features=[custom];assert.match(drawing(p,{scale:1,labels:false}),/data-casing=/,'custom band must paint its normal ground casing');
});
