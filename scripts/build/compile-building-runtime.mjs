import fs from 'node:fs/promises';
import {gunzipSync,gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {compiledTemplateMetrics} from '../../src/building/src/ofmp-generator.mjs';
import {compiledSourceIdentities} from '../../src/building/src/source-identities.mjs';
for(const name of await fs.readdir('src/building/runtime-data')) {
  const directory='src/building/runtime-data/'+name;
  const bytes=await fs.readFile(directory+'/templates-v1.json.gz'),pack=JSON.parse(gunzipSync(bytes));
  const start=performance.now();
  const prepared={version:1,sha256:createHash('sha256').update(bytes).digest('hex'),templateCount:pack.templates.length,
    templates:compiledTemplateMetrics(pack),identities:compiledSourceIdentities(pack)};
  const compressed=gzipSync(JSON.stringify(prepared),{level:9});
  await fs.writeFile(directory+'/runtime-v1.json.gz',compressed);
  console.log(JSON.stringify({name,templates:prepared.templates.length,bytes:compressed.length,ms:performance.now()-start}));
}
