import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import { measuredPath, pathHit, pathPose } from '../../src/editor/geometry/alignment/turnout.js';
import { turnoutPlan } from '../../src/editor/geometry/alignment/turnout-plan.js';
import { createProject, addFeature } from '../../src/editor/model/model.js';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
const root = new URL('../../', import.meta.url), output = new URL('.desktop-test/turnout-relaxed/', root);
fs.mkdirSync(output, { recursive: true });
const saved = JSON.parse(fs.readFileSync(new URL('tests/fixtures/platform-current-whole-bank.json', root)));
const rails = saved.features.filter(f => f.category === 'rail' && f.geometry === 'line')
  .map((feature, order) => ({ id: feature.id, order, feature, path: measuredPath(feature.nodes.map(id => saved.nodes[id])) }));
let before;
const baseline = process.argv.find(a => a.startsWith('--baseline='))?.slice(11);
if (baseline) {
  const moduleURL = (source, original, overrides = {}) => 'data:text/javascript;base64,' + Buffer.from(source.replace(
    /from\s+(['"])(\.[^'"]+)\1/g, (_, quote, spec) => `from ${quote}${overrides[spec] || new URL(spec, original).href}${quote}`,
  )).toString('base64');
  const original = new URL('src/editor/geometry/alignment/turnout.js', root);
  const old = moduleURL(fs.readFileSync(path.resolve(baseline), 'utf8'), original);
  const plan = new URL('./turnout-plan.js', original);
  // Only compare the changed geometric solver, using the same host/level checks.
  before = (await import(moduleURL(fs.readFileSync(plan, 'utf8'), plan, { './turnout.js': old }))).turnoutPlan;
}
const rows = [], scenes = [];
for (let i = 0; i < rails.length; i++) for (let j = i + 1; j < rails.length; j++)
  for (const t of [.05, .2, .5, .8, .95]) {
    const at = pathPose(rails[i].path, rails[i].path.length * t), hit = pathHit(rails[j].path, at);
    if (hit.d < 2 || hit.d > 15 || Math.abs(Math.cos(at.angle - hit.angle)) < .9) continue;
    const q = { x: (at.x + hit.x) / 2, y: (at.y + hit.y) / 2 };
    for (const radius of [350, 1100, 5000]) for (const direction of [-1, 1]) {
      const options = { radius, direction, snap: false, selected: [rails[i].id, rails[j].id] };
      const old = before?.(rails, q, options), start = performance.now(), value = turnoutPlan(rails, q, options);
      rows.push({ i, j, t, radius, direction, ms: performance.now() - start, success: !!value,
        before: before ? !!old : undefined, unchanged: old ? JSON.stringify(old) === JSON.stringify(value) : undefined,
        exactBefore: old ? !old.approximate : undefined,
        length: value?.length, radii: value?.pieces.map(p => 1 / Math.abs(p.k0)) });
      if (radius !== 5000 || !((i === 1 && j === 3 && t === .5) || (i === 0 && j === 1 && t === .95))) continue;
      const project = structuredClone(saved);
      project.features = project.features.filter(f => options.selected.includes(f.id));
      if (value) addFeature(project, 'rail', value.points, { name: 'Turnout', extensions: { railwayTurnout: value } });
      scenes.push({ name: `saved-${i}-${j}-${t}-d${direction}`, project, focus: value?.points, result: rows.at(-1) });
    }
  }
for (const direction of [-1, 1]) {
  const project = createProject();
  const tracks = [0, 5].map(y => addFeature(project, 'rail', [{ x: 0, y }, { x: 500, y }]));
  const hosts = tracks.map((feature, order) => ({ id: feature.id, feature, order,
    path: measuredPath(feature.nodes.map(id => project.nodes[id])) }));
  const value = turnoutPlan(hosts, { x: 10, y: 2.5 }, { radius: 1100, direction, snap: false });
  addFeature(project, 'rail', value.points, { extensions: { railwayTurnout: value } });
  scenes.push({ name: `near-end-d${direction}`, project, focus: value.points,
    result: { radius: 1100, direction, length: value.length, radii: value.pieces.map(p => 1 / Math.abs(p.k0)) } });
}
fs.writeFileSync(new URL('metrics.json', output), JSON.stringify(rows, null, 2));
fs.writeFileSync(new URL('scenes.json', output), JSON.stringify(scenes));
console.log(JSON.stringify({ count: rows.length, solved: rows.filter(r => r.success).length,
  beforeSolved: before && rows.filter(r => r.before).length,
  changedSuccesses: rows.filter(r => r.unchanged === false).length,
  changedExactSuccesses: rows.filter(r => r.exactBefore && r.unchanged === false).length,
  maxMs: Math.max(...rows.map(r => r.ms)), scenes: scenes.length }, null, 2));
