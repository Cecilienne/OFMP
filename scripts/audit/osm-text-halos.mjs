import { sourceCategory, authoredProperties, carto, numberValue } from './osm-layer-rules.mjs';
import { colour } from './osm-carto-source.mjs';
const mappings = new Map();
const haloKeys=new Set(['text-name','shield-name','text-halo-fill','shield-halo-fill','text-halo-radius','shield-halo-radius']);
export function sourceHalo(c,z) {
  if(!mappings.has(c.id))mappings.set(c.id,sourceCategory(c));
  const mapping=mappings.get(c.id);
  for(const layer of mapping.layers) {
    const {result}=authoredProperties(mapping,z,layer,{tunnel:'no',bridge:'no',way_pixels:c.geometry==='point'&&!c.id.startsWith('label_')?64:4096},haloKeys);
    if(!result['text-name']&&!result['shield-name'])continue;
    let fill=result['text-halo-fill']??result['shield-halo-fill'];
    for(let i=0;fill?.startsWith('@')&&i<16;i++)fill=carto.variables.get(fill);
    return {haloColor:fill?colour(carto,fill)||fill:null,haloPx:numberValue(result['text-halo-radius']??result['shield-halo-radius'])};
  }
  return null;
}
