import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';

// Source icons live in the external archive; runtime uses generated data.
const base = new URL("../../../OFMP-assets-archive/map-symbols", import.meta.url);
const symbols = {};
const previous = JSON.parse(await fs.readFile(new URL('sources.json',base),'utf8'));
const origins = new Map(previous.files.map(f=>[f.file,f]));
const byFile = {};
const sources = [];
for (const library of ['osm-carto', 'temaki', 'maki']) {
  for (const filename of (await fs.readdir(new URL(library + '/', base))).sort()) {
    if (!filename.endsWith('.svg')) continue;
    const svg = await fs.readFile(new URL(library + '/' + filename, base), 'utf8');
    if (/<(?:script|image|foreignObject|use)\b|\bon\w+\s*=|(?:href|url)\s*[=(]/i.test(svg)) {
      throw Error('Unsupported external or active content in ' + filename);
    }
    const widthAttribute=svg.match(/<svg\b[^>]*\bwidth="([\d.]+)"/)?.[1];
    const heightAttribute=svg.match(/<svg\b[^>]*\bheight="([\d.]+)"/)?.[1];
    const viewBox = svg.match(/viewBox="([^"]+)"/)?.[1] || (widthAttribute&&heightAttribute ? `0 0 ${widthAttribute} ${heightAttribute}` : null);
    if (!viewBox) throw Error('Missing viewBox: ' + filename);
    const [x, y, width, height] = viewBox.split(/\s+/).map(Number);
    const body = svg
      .match(/<svg\b[^>]*>([\s\S]*?)<\/svg>/)?.[1]
      .replace(/\s+id="[^"]*"/g, '')
      .trim();
    if (!body || ![x, y, width, height].every(Number.isFinite)) throw Error('Invalid SVG: ' + filename);
    symbols[filename.slice(0, -4)] = byFile[library+'/'+filename] = { viewBox, width, height, body };
    sources.push({ ...origins.get(library+'/'+filename), file: library + '/' + filename, sha256: createHash('sha256').update(svg).digest('hex') });
  }
}
// Catalog ids resolve to the same sourced shape as the OSM preset, including
// default/editor styles. Do not infer station symbols from name suffixes.
const audit=JSON.parse(await fs.readFile(new URL("../../test-fixtures/osm-carto-source/point-audit.json",import.meta.url),'utf8'));
for(const entry of audit){
 const step=entry.steps.filter(s=>s.visible&&s.zoom<=18).at(-1)||entry.steps.find(s=>s.visible);
 if(!step)continue;
 if(step.file){
  const key=(step.library||'osm-carto')+'/'+step.file.split('/').at(-1);
  if(!byFile[key])throw Error('Missing catalog symbol '+entry.id+': '+key);
  const source=byFile[key],ratio=step.size>0?step.size/source.width:1;
  symbols[entry.id]={...source,width:source.width*ratio,height:source.height*ratio};
 }else if(step.size!=null){
  const size=step.size;
  symbols[entry.id]={viewBox:`${-size/2} ${-size/2} ${size} ${size}`,width:size,height:size,body:`<circle r="${size/2}"/>`};
 }
}
await fs.writeFile(
  new URL("../../src/editor/render/map-symbol-data.js", import.meta.url),
  '// Generated from the original CC0 assets by scripts/build/build-map-symbols.mjs.\n' +
    'export const mapSymbols = ' +
    JSON.stringify(symbols, null, 2) +
    ';\n',
);
await fs.writeFile(
  new URL('sources.json', base),
  JSON.stringify(
    {
      libraries: {
        ...previous.libraries,
        'osm-carto': 'https://github.com/openstreetmap-carto/openstreetmap-carto/tree/master/symbols',
        temaki: 'https://github.com/rapideditor/temaki/tree/main/icons',
      },
      license: 'CC0-1.0',
      files: sources,
    },
    null,
    2,
  ) + '\n',
);
