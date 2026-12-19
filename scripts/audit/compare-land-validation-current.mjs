import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { simplifyLandRings } from '../../src/editor/fill/land-simplification.js';
import { polygon, clip, area } from '../../src/editor/fill/geometry.js';
const sourceUrl = new URL('../../src/editor/fill/land-simplification.js', import.meta.url),
  siteUrl = new URL('./land-site-shape.js', sourceUrl);
const resolve = (source, url) =>
  source.replace(
    /from\s+(['"])(\.[^'"]+)\1/g,
    (_all, _q, relative) => 'from ' + JSON.stringify(new URL(relative, url).href),
  );
const data = (source) => 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
const slowSite = data(
  resolve(fs.readFileSync(siteUrl, 'utf8').replace(/if\s*\(proposals\.length\s*>\s*24\)/, 'if(false)'), siteUrl),
);
const slowSource = resolve(
  fs.readFileSync(sourceUrl, 'utf8').replace(/const locallyValid\s*=\s*valid\(rings\)/, 'const locallyValid=false'),
  sourceUrl,
).replace(JSON.stringify(siteUrl.href), JSON.stringify(slowSite));
const { simplifyLandRings: slow } = await import(data(slowSource));
const base = '.desktop-test/fill-robustness-2026-10-30',
  report = [];
for (const file of [
  'luolong-all-matrix.json',
  'jinque-all-matrix.json',
  'jinque-major-room.json',
  'river-block-all-matrix.json',
  'rail-block-major-matrix.json',
]) {
  const d = JSON.parse(fs.readFileSync(`${base}/${file}`)),
    start = performance.now(),
    a = slow(d.before, 0.7, d.available, d.context),
    slowMs = performance.now() - start,
    t = performance.now(),
    b = simplifyLandRings(d.before, 0.7, d.available, d.context),
    fastMs = performance.now() - t,
    difference = area(clip.xor([polygon(a)], [polygon(b)]));
  report.push({ file, difference, slowMs, fastMs });
  if (difference > 0.005) throw Error(file + ' changed land geometry by ' + difference + ' m²');
}
fs.writeFileSync(`${base}/validation-differential.json`, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report));
