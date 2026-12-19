import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { createPlanet } from "../../src/planet/project.js";
import { planetWindow } from "../../src/planet/atlas.js";
import { projectedView } from "../../src/planet/reproject.js";
import { drawing } from "../../src/editor/render/render.js";
import { styleBundle,applyStyleBundle } from "../../src/editor/model/style-io.js";
import { createStyleArchive,readStyleFile } from "../../src/editor/model/style-package.js";
globalThis.crypto??=webcrypto;
test('style canvas colour survives package import, planet windows and all projections',()=>{
 const p=createPlanet();p.extensions.styleTheme={background:'#ccddee'};
 const archive=createStyleArchive(styleBundle(p));const loaded=createPlanet();applyStyleBundle(loaded,readStyleFile(archive));
 for(const editorProjection of ['mercator','north','south']){
   const projection={...loaded.extensions.planet,editorProjection};
   const source=planetWindow(loaded,{x:0,y:0,w:loaded.extent.width,h:loaded.extent.height});
   assert.equal(source.extensions.styleTheme?.background,'#ccddee');
   assert.match(drawing(projectedView(source,projection),{labels:false}),/fill="#ccddee"/);
 }
});
