import fs from 'node:fs';
import { webcrypto } from 'node:crypto';
import { createProject, addFeature, removeFeature } from '../../src/editor/model/model.js';
import { platformRails, previewPlatformPlan, applyPlatformPlan, syncPlatforms } from '../../src/editor/model/platforms.js';
import { PLATFORM_DEFAULTS, transverseHit } from '../../src/editor/geometry/alignment/platform.js';
import { measuredPath, pathPose, pathHit } from '../../src/editor/geometry/alignment/turnout.js';

globalThis.crypto ??= webcrypto;

export function savedFixture(name) {
  return JSON.parse(fs.readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url)));
}

export function trackPoints(project, id) {
  return project.features.find(f => f.id === id).nodes.map(id => ({ ...project.nodes[id] }));
}

export function explicitPick(rails, ids, station) {
  const first = rails.find(r => r.id === ids[0]), second = rails.find(r => r.id === ids[1]);
  const hit = typeof station === 'number' ? pathPose(first.path, station) : pathHit(first.path, station);
  const other = transverseHit(second.path, hit, 2200);
  if (!other) throw Error('The requested host tracks do not share a transverse section');
  return { first, second, hit, side: Math.sign(other.lateral) };
}

export function replayPlatform(project, id) {
  const data = structuredClone(project.features.find(f => f.id === id).extensions.railwayPlatform);
  removeFeature(project, id);
  syncPlatforms(project, { settle: true });
  const rails = platformRails(project);
  const pick = explicitPick(rails, data.tracks, data.center[Math.floor(data.center.length / 2)]);
  const plan = previewPlatformPlan(project, pick, data.options, null, rails);
  if (!plan?.points) throw Error(plan?.blocked || 'No platform preview');
  const feature = applyPlatformPlan(project, plan);
  return { plan, feature, tracks: data.tracks };
}

// Check the actual boundary, including points between stored vertices. A
// lower-clearance-only check cannot detect a platform floating between rails.
export function surfaceMetrics(project, feature) {
  const data = feature.extensions.railwayPlatform;
  const rails = data.tracks.map(id => measuredPath(trackPoints(project, id)));
  const outline = feature.nodes.map(id => project.nodes[id]), n = outline.length / 2;
  const edges = [outline.slice(0, n), outline.slice(n).reverse()];
  const clearance = edges.map((edge, side) => {
    const values = edge.flatMap((a, i) => i ? [a, ...[0.25, 0.5, 0.75].map(t => ({
      x: edge[i - 1].x + (a.x - edge[i - 1].x) * t,
      y: edge[i - 1].y + (a.y - edge[i - 1].y) * t,
    }))] : [a]).map(q => pathHit(rails[side], q).d);
    return { min: Math.min(...values), max: Math.max(...values) };
  });
  const widths = edges[0].map((q, i) => Math.hypot(q.x - edges[1][i].x, q.y - edges[1][i].y));
  return { clearance, minWidth: Math.min(...widths), maxWidth: Math.max(...widths) };
}

export function bankGaps(project, firstId, secondId) {
  const first = measuredPath(trackPoints(project, firstId)), second = measuredPath(trackPoints(project, secondId));
  const values = [];
  for (let s = 3; s < first.length - 3; s += 3) {
    const hit = transverseHit(second, pathPose(first, s), 30);
    if (hit) values.push(Math.abs(hit.lateral));
  }
  return { min: Math.min(...values), max: Math.max(...values), samples: values.length };
}

// A true parallel bank, with a tight circular curve or a reverse curve. Each
// side of the station has a follower so joint movement can be inspected.
export function curvedBank({ curve = 'arc', reversed = false, radius = 450, count: tracks = 4 } = {}) {
  const project = createProject(), points = [], count = 240, length = 660;
  let x = 0, y = 0, angle = -0.6;
  for (let i = 0; i <= count; i++) {
    points.push({ x, y, angle });
    const k = curve === 'reverse' ? Math.cos((i + 0.5) / count * Math.PI) / radius : 1 / radius;
    const step = length / count;
    x += Math.cos(angle + k * step / 2) * step;
    y += Math.sin(angle + k * step / 2) * step;
    angle += k * step;
  }
  const ids = Array.from({ length: tracks }, (_, i) => i * 5).map(offset => {
    const path = points.map(p => ({ x: p.x - Math.sin(p.angle) * offset, y: p.y + Math.cos(p.angle) * offset }));
    return addFeature(project, 'rail', reversed ? path.reverse() : path).id;
  });
  return { project, ids };
}

export function addCurvedPlatform(project, ids, { shape = 'belly', placement = 'terminal', reversed = false } = {}) {
  const rails = platformRails(project), first = rails.find(r => r.id === ids[1]);
  // The near-terminal case leaves 15m of existing rail beyond the station.
  const length = 220, end = first.path.length - (placement === 'terminal' ? 0 : 15);
  const start = end - length;
  const interval = reversed ? { start: first.path.length - end, end: first.path.length - start } : { start, end };
  const pick = explicitPick(rails, ids.slice(1, 3), (interval.start + interval.end) / 2);
  const options = { ...PLATFORM_DEFAULTS.island, shape, length, radius: 1100, minWidth: 6, maxWidth: 12,
    width: 10, bodyLength: 70, bodyShift: 8, simplifyTolerance: 0.2 };
  const plan = previewPlatformPlan(project, pick, options, interval, rails);
  if (!plan?.points) throw Error(plan?.blocked || 'No platform preview');
  const feature = applyPlatformPlan(project, plan);
  return { plan, feature };
}
