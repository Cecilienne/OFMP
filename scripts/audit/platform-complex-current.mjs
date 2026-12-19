import fs from 'node:fs';
import { savedFixture, surfaceMetrics, bankGaps, curvedBank, addCurvedPlatform } from '../../tests/helpers/platform-complex.mjs';
import { explicitPick } from '../../tests/helpers/platform-complex.mjs';
import { platformRails, previewPlatformPlan, applyPlatformPlan } from '../../src/editor/model/platforms.js';

const out = new URL('../../.desktop-test/platform-complex/', import.meta.url);
fs.mkdirSync(out, { recursive: true });
const rows = [], scenes = [];
function record(name, project, feature, extra = {}) {
  const metrics = surfaceMetrics(project, feature);
  rows.push({ name, ...metrics, ...extra });
  scenes.push({ name, project, feature: feature.id });
  console.log(JSON.stringify(rows.at(-1)));
}
const real = savedFixture('platform-current-terminal-bank');
record('saved-terminal-before', structuredClone(real), real.features.find(f => f.id === '301681d9-8c33-419c-9351-25346c86a0ef'));
const exact = savedFixture('platform-terminal-before-create'), data = exact.extensions.stationReexecution.platform;
const rails = platformRails(exact), host = rails.find(r => r.id === data.tracks[0]);
const interval = { start: data.constraint.start * host.path.length, end: data.constraint.end * host.path.length };
const pick = explicitPick(rails, data.tracks, (interval.start + interval.end) / 2);
const plan = previewPlatformPlan(exact, pick, data.options, interval, rails);
const feature = applyPlatformPlan(exact, plan);
record('saved-terminal-replayed', exact, feature, { bank: bankGaps(exact, '62d033d1-d926-4aa1-95eb-da6ec5d0e881', 'b386c119-979b-41fe-91f0-04f38da0594e') });
for (const curve of ['arc', 'reverse']) for (const shape of ['belly', 'straight'])
  for (const placement of ['terminal', 'near']) for (const reversed of [false, true]) {
    const name = `${curve}-${shape}-${placement}-${reversed ? 'reversed' : 'forward'}`;
    const { project, ids } = curvedBank({ curve, reversed });
    const before = structuredClone(project);
    try {
      const { plan, feature } = addCurvedPlatform(project, ids, { shape, placement, reversed });
      record(name, project, feature, { previewExact: JSON.stringify(feature.nodes.map(id => project.nodes[id])) === JSON.stringify(plan.points),
        banks: [bankGaps(project, ids[0], ids[1]), bankGaps(project, ids[2], ids[3])] });
      scenes.push({ name: `${name}-before`, project: before, feature: feature.id });
    } catch (error) { rows.push({ name, error: error.message }); console.log(name, error.message); }
  }
for (const curve of ['arc', 'reverse']) for (const reversed of [false, true])
  for (const shapes of [['belly', 'straight'], ['straight', 'belly'], ['belly', 'belly'], ['straight', 'straight']]) {
    const { project, ids } = curvedBank({ curve, reversed, radius: 700, count: 6 });
    const first = addCurvedPlatform(project, ids, { shape: shapes[0], placement: 'near', reversed }).feature;
    const second = addCurvedPlatform(project, ids.slice(2), { shape: shapes[1], placement: 'terminal', reversed }).feature;
    const name = `combined-${curve}-${shapes.join('-')}-${reversed ? 'reversed' : 'forward'}`;
    record(name, project, first, { other: surfaceMetrics(project, second), bank: bankGaps(project, ids[2], ids[3]),
      adjacent: ids.slice(1).map((id, i) => bankGaps(project, ids[i], id)) });
  }
fs.writeFileSync(new URL('metrics.json', out), JSON.stringify(rows, null, 2));
fs.writeFileSync(new URL('scenes.json', out), JSON.stringify(scenes));
