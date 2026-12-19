import fs from 'node:fs/promises';
import { normalizeProjectLineStyles } from '../../src/editor/model/line-style-schema.js';
import { editableStyleRanges } from '../../src/editor/model/style-range-authoring.js';
for(const name of ['osm-carto','gray','dark']){
  const file='assets/style-presets/'+name+'.style',bundle=JSON.parse(await fs.readFile(process.argv.includes('--original')?'.desktop-test/style-width-workflow-2026-11-02/before/'+file:file,'utf8'));
  normalizeProjectLineStyles({styles:bundle.styles,extensions:{display:bundle.display}});
  for(const[id,style]of Object.entries(bundle.styles))if(style.widthUnits)editableStyleRanges(style,bundle.display.styleRanges[id]||[]);
  const once=JSON.stringify(bundle);
  normalizeProjectLineStyles({styles:bundle.styles,extensions:{display:bundle.display}});
  if(once!==JSON.stringify(bundle))throw Error('Migration is not idempotent: '+name);
  await fs.writeFile(file,JSON.stringify(bundle,null,2)+'\n');
  console.log(name+' migrated');
}
