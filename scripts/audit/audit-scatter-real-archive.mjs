import fs from 'node:fs';
import assert from 'node:assert/strict';
import { validateProject } from '../../src/editor/model/model.js';
import { fillSnapshot } from '../../src/editor/fill/snapshot.js';
import { controlledJunctions, scatterSignals } from '../../src/editor/scatter/signals.js';

const archivePath = process.argv[2] || 'C:/Users/18169/Downloads/玭城.ofmp';
const project = validateProject(JSON.parse(fs.readFileSync(archivePath, 'utf8')));
const snapshot = fillSnapshot(project);
const junctions = controlledJunctions(snapshot);
assert.ok(junctions.length > 0, 'the archive should contain controlled junction candidates');

function namedPoints(name) {
  return snapshot.features
    .filter((feature) => feature.name === name)
    .flatMap((feature) => feature.rings?.[0] || []);
}

function nearestCandidate(name) {
  const points = namedPoints(name);
  assert.ok(points.length, `archive road ${name} must be present in the fill snapshot`);
  return junctions
    .map((junction) => ({ junction, distance: Math.min(...points.map((point) => Math.hypot(point.x - junction.x, point.y - junction.y))) }))
    .sort((a, b) => a.distance - b.distance)[0];
}

const checks = [];
const east = namedPoints('东宁北路'), west = namedPoints('海三西路');
const target = junctions
  .filter((junction) => junction.members.flatMap((member) => member.arms).some((arm) => arm.feature.name === '东宁北路') &&
    junction.members.flatMap((member) => member.arms).some((arm) => arm.feature.name === '海三西路'))
  .sort((a, b) => Math.min(...east.map((p) => Math.hypot(p.x - a.x, p.y - a.y))) - Math.min(...east.map((p) => Math.hypot(p.x - b.x, p.y - b.y))))[0];
assert.ok(target, 'the archive must contain the reported named-road crossing');
const companion = junctions
  .filter((junction) => junction !== target && Math.hypot(junction.x - target.x, junction.y - target.y) < 40)
  .sort((a, b) => Math.hypot(a.x - target.x, a.y - target.y) - Math.hypot(b.x - target.x, b.y - target.y))[0];
assert.ok(companion, 'the reported crossing must expose its second real path point');
const radius = 35;
const rings = [[
  { x: Math.min(target.x, companion.x) - radius, y: Math.min(target.y, companion.y) - radius },
  { x: Math.max(target.x, companion.x) + radius, y: Math.min(target.y, companion.y) - radius },
  { x: Math.max(target.x, companion.x) + radius, y: Math.max(target.y, companion.y) + radius },
  { x: Math.min(target.x, companion.x) - radius, y: Math.max(target.y, companion.y) + radius },
]];
const result = scatterSignals({ snapshot, category: 'traffic_signals', rings, random: Math.random });
assert.equal(result.points.length, 4, 'the reported four conflicting path points must generate four signals');
checks.push({ roads: ['东宁北路', '海三西路'], points: result.points, eligible: result.diagnostics.eligible, generated: result.points.length });

console.log(JSON.stringify({ archive: archivePath, features: project.features.length, snapshotFeatures: snapshot.features.length, controlledJunctions: junctions.length, checks }, null, 2));
