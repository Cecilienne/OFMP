import fs from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { decodeBlockPack } from '../../src/building/src/binary-pack.mjs';
const root = new URL('../../src/building/', import.meta.url);
const manifest = JSON.parse(await fs.readFile(new URL('manifest.json', root), 'utf8'));
// The browser worker consumes the same decoded OGB data as the Node entry.
// Gzip uses the existing portable decoder; generation never needs Node APIs.
for (const [style, info] of Object.entries(manifest.styles)) {
  const pack = decodeBlockPack(await fs.readFile(new URL(info.binary, root)));
  await fs.mkdir(new URL(`runtime-data/${style}/`, root), { recursive: true });
  await fs.writeFile(new URL(`runtime-data/${style}/templates-v1.json.gz`, root), gzipSync(JSON.stringify(pack), { level: 9 }));
}
const vendor = new URL('src/vendor/polygon-clipping.cjs', root);
await fs.writeFile(
  new URL('src/vendor/polygon-clipping.mjs', root),
  (await fs.readFile(vendor, 'utf8')) + '\nexport default globalThis.polygonClipping;\n',
);
console.log('Prepared ' + Object.keys(manifest.styles).length + ' browser building packs');
await import('./compile-building-runtime.mjs');
