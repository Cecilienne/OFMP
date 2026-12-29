import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject, addFeature, removeFeatures } from '../../src/editor/model/model.js';
import { matchingLandIds } from '../../src/editor/fill/matching-land.js';

test('land replacement respects boundaries, holes, other groups and layer locks', () => {
  const p = createProject();
  const points = [[0,0],[10,0],[10,10],[0,10]].map(([x,y]) => ({x,y}));
  const a = addFeature(p, 'residential', points);
  const b = addFeature(p, 'commercial', points);
  addFeature(p, 'building', points);
  p.extensions.layers = { locked: ['commercial'] };
  const ring = [points[2], points[1], {x:5,y:0}, points[0], points[3], points[2]];
  assert.deepEqual(matchingLandIds(p, [ring]), [a.id]);
  assert.deepEqual(matchingLandIds(p, [points.concat({x:0.000001,y:5})]), []);
  const hole = points.map(({x,y}) => ({x:x/2+1,y:y/2+1}));
  a.holes = [hole.map(q => {
    const id = crypto.randomUUID();
    p.nodes[id] = q;
    return id;
  })];
  assert.deepEqual(matchingLandIds(p, [ring]), []);
  const ids = matchingLandIds(p, [ring, hole.slice().reverse()]);
  assert.deepEqual(ids, [a.id]);
  removeFeatures(p, ids);
  assert.ok(p.features.includes(b));
  assert.equal(p.features.length, 2);
});
