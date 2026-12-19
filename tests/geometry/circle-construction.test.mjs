import test from 'node:test';
import assert from 'node:assert/strict';
import { circleConstruction, circleVertices } from '../../src/editor/geometry/circle-construction.js';
import { circleDraftMarkup } from '../../src/editor/ui/circle-construction-ui.js';

test('centre-radius preview, typed constraint and committed vertices describe one circle', () => {
  const pending=[{x:100,y:200}],cursor={x:400,y:600};
  assert.equal(circleConstruction(pending,cursor).radius,500);
  const circle=circleConstruction(pending,cursor,'center-radius',120);
  assert.deepEqual(circle.center,pending[0]);
  assert.equal(Math.hypot(circle.radialPoint.x-100,circle.radialPoint.y-200),120);
  assert.match(circleDraftMarkup(circle,pending,cursor,2),/<circle cx="100" cy="200" r="120"/);
  for(const q of circleVertices(circle)) assert.ok(Math.abs(Math.hypot(q.x-100,q.y-200)-120)<1e-8);
});
test('three-point mode constructs the same circle used for reference geometry', () => {
  const pending=[{x:350,y:350},{x:650,y:350}],cursor={x:500,y:500};
  const circle=circleConstruction(pending,cursor,'three-point');
  assert.deepEqual(circle.center,{x:500,y:350});assert.equal(circle.radius,150);
  const constrained=circleConstruction(pending,cursor,'three-point',200);
  assert.equal(constrained.radius,200);
  for(const q of pending) assert.ok(Math.abs(Math.hypot(q.x-constrained.center.x,q.y-constrained.center.y)-200)<1e-8);
});
test('collinear and incomplete input never manufactures a circle', () => {
  assert.equal(circleConstruction([], {x:1,y:1}),null);
  assert.equal(circleConstruction([{x:0,y:0}],{x:0,y:0}),null);
  assert.equal(circleConstruction([{x:0,y:0},{x:10,y:0}],{x:20,y:0},'three-point'),null);
});
test('an impossible typed radius remains visibly invalid instead of changing the chosen diameter', () => {
  const pending=[{x:-150,y:0},{x:150,y:0}];
  const circle=circleConstruction(pending,{x:0,y:150},'three-point',100);
  assert.equal(circle.invalid,true);assert.equal(circle.radius,150);
});
