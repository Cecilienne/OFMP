import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { webcrypto } from 'node:crypto';
import { validateProject, removeFeature } from '../../src/editor/model/model.js';
import { fillSnapshot } from '../../src/editor/fill/snapshot.js';
import { parcelIndex, parcelAt } from '../../src/editor/fill/parcels.js';
import { previewGenerationTarget } from '../../src/editor/fill/generation-target.js';
import { platformRails, previewPlatformPlan, applyPlatformPlan, syncPlatforms } from '../../src/editor/model/platforms.js';
import { platformPick } from '../../src/editor/geometry/alignment/platform.js';
import { transverseHit } from '../../src/editor/geometry/alignment/platform.js';
import { pathHit, pathPose } from '../../src/editor/geometry/alignment/turnout.js';

const archive = 'C:/Users/18169/Downloads/玭城.ofmp';
globalThis.crypto ||= webcrypto;

test('current archive oversized block uses the city-edge plan', { skip: !fs.existsSync(archive) }, () => {
  const project = validateProject(JSON.parse(fs.readFileSync(archive, 'utf8')), { tolerant: true });
  const snapshot = fillSnapshot(project, 0, 1, []);
  const options = { maxBlockArea: 90000, edgeDepth: 50, edgeLength: 100, minWidth: 8, simplify: 0.7, buildingMode: 'block', ignoreLowRoads: true, excludeLand: true, roadClearance: 5 };
  const index = parcelIndex(snapshot, options, 'building');
  const point = { x: 18778, y: 10852 };
  const target = parcelAt(index, point);
  assert.ok(target);
  assert.ok(target.area > 1_900_000, `archive target area unexpectedly changed: ${target.area}`);
  assert.ok(target.sourceArea > options.maxBlockArea);
  const plan = previewGenerationTarget(index, target, point, 'archive-city-edge');
  assert.equal(plan?.kind, 'city-edge');
  assert.ok(plan?.frontage);
  assert.ok(plan.target.area < 10000, `city-edge patch ignored the configured depth: ${plan.target.area}`);
});

test('rebuilding the latest archived station leaves the distant upper station tracks untouched', { skip: !fs.existsSync(archive) }, () => {
  const project = validateProject(JSON.parse(fs.readFileSync(archive, 'utf8')), { tolerant: true });
  const latest = project.features.filter(f => f.category === 'platform_area' && f.extensions?.railwayPlatform?.tracks?.length === 2).at(-1);
  assert.ok(latest, 'the archived reproduction platform is missing');
  const data = structuredClone(latest.extensions.railwayPlatform);
  const upper = ['67191d73-9ef9-42f4-a39d-0bfab37b6381', '2052105f-6637-4e15-8c1b-23d33346c9a5'];
  removeFeature(project, latest.id);
  syncPlatforms(project);
  const snapshot = id => { const f = project.features.find(item => item.id === id); return f.nodes.map(node => ({...project.nodes[node]})); };
  const before = new Map([...upper, ...data.tracks].map(id => [id, snapshot(id)]));
  const rails = platformRails(project), center = data.center[Math.floor(data.center.length / 2)];
  const first = rails.find(r => r.id === data.tracks[0]), second = rails.find(r => r.id === data.tracks[1]);
  const pose = pathPose(first.path, pathHit(first.path, center).station), other = transverseHit(second.path, pose, 2000);
  const pick = platformPick(rails, { x: (pose.x + other.x) / 2, y: (pose.y + other.y) / 2 }, 'island', 200);
  assert.deepEqual(new Set([pick.first.id, pick.second.id]), new Set(data.tracks));
  const plan = previewPlatformPlan(project, pick, data.options);
  assert.ok(plan && !plan.blocked, plan?.blocked);
  applyPlatformPlan(project, plan);
  assert.ok(data.tracks.some(id => JSON.stringify(snapshot(id)) !== JSON.stringify(before.get(id))), 'the platform must affect its host tracks');
  for (const id of upper) assert.equal(JSON.stringify(snapshot(id)), JSON.stringify(before.get(id)), `distant track ${id} moved`);
});

test('current archive station tracks do not produce a false spacing rejection', { skip: !fs.existsSync(archive) }, () => {
  const project = validateProject(JSON.parse(fs.readFileSync(archive, 'utf8')), { tolerant: true });
  const rails = platformRails(project);
  const candidates = project.features.filter(
    (f) => f.category === 'platform_area' && f.extensions?.railwayPlatform?.tracks?.length === 2 && f.extensions.railwayPlatform.center?.length,
  );
  assert.ok(candidates.length >= 4);
  for (const feature of candidates.slice(-4)) {
    const data = feature.extensions.railwayPlatform;
    const center = data.center[Math.floor((data.center.length - 1) / 2)];
    const pick = platformPick(rails, center, 'island', 200);
    assert.ok(pick, `${feature.id}: archived platform tracks were not pickable`);
    assert.deepEqual(new Set([pick.first.id, pick.second?.id]), new Set(data.tracks));
    const plan = previewPlatformPlan(project, pick, data.options);
    assert.ok(plan && !plan.blocked, `${feature.id}: ${plan?.blocked || 'no station plan'}`);
  }
});
