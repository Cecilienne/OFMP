import fs from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

export function withoutImportedAssets(input) {
  const p = structuredClone(input);
  const removed = new Set(
    p.features
      .filter((f) => f.extensions?.svgSource || ['svg_path', 'svg_text'].includes(f.category))
      .map((f) => f.id),
  );
  p.features = p.features.filter((f) => !removed.has(f.id));
  p.references = [];
  const used = new Set(p.features.flatMap((f) => [...(f.nodes || []), ...(f.holes || []).flat()]));
  p.nodes = Object.fromEntries(Object.entries(p.nodes).filter(([id]) => used.has(id)));
  for (const f of p.features)
    if (f.routeMembers) f.routeMembers = f.routeMembers.filter((id) => !removed.has(id));
  const layers = p.extensions?.layers;
  if (layers) {
    for (const key of ['hidden', 'locked'])
      if (layers[key]) layers[key] = layers[key].filter((id) => !id.startsWith('reference:'));
    if (layers.opacity)
      layers.opacity = Object.fromEntries(
        Object.entries(layers.opacity).filter(([id]) => !id.startsWith('reference:')),
      );
    if (layers.viewOnly?.startsWith('reference:')) layers.viewOnly = null;
  }
  assert.deepEqual(p.extensions?.engineeringGuides, input.extensions?.engineeringGuides);
  for (const f of p.features)
    for (const id of [...f.nodes, ...(f.holes || []).flat()]) assert.deepEqual(p.nodes[id], input.nodes[id]);
  return p;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [source, destination] = process.argv.slice(2);
  assert.ok(source && destination, 'source and destination required');
  assert.notEqual(source, destination, 'always save a separate project');
  const input = JSON.parse(await fs.readFile(source, 'utf8')),
    output = withoutImportedAssets(input);
  try {
    await fs.access(destination);
    await fs.copyFile(destination, destination + '.before-' + Date.now() + '.bak');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  await fs.writeFile(destination, JSON.stringify(output));
  const verified = JSON.parse(await fs.readFile(destination, 'utf8'));
  assert.deepEqual(verified, output);
  console.log(
    JSON.stringify(
      {
        source,
        destination,
        featuresBefore: input.features.length,
        featuresAfter: verified.features.length,
        referencesRemoved: input.references.length,
        guides: Object.fromEntries(
          Object.entries(verified.extensions?.engineeringGuides || {}).map(([scope, guides]) => [
            scope,
            guides.length,
          ]),
        ),
      },
      null,
      2,
    ),
  );
}
