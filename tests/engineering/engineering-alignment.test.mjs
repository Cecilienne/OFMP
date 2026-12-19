import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { settings } from "../../src/editor/state/settings.js";
import { createProject, validateProject } from "../../src/editor/model/model.js";
import { engineeringDesign, engineeringBisectorSnap, projectOnGuide,
  circleThroughThreePoints } from "../../src/editor/geometry/engineering-alignment.js";

globalThis.crypto ??= webcrypto;

const line = (id, a, b) => ({ id, type: 'line', a, b });

test('工程用 E，简化用 G，选择和平移没有快捷键', () => {
  const project = { extensions: { display: {} } };
  assert.equal(settings(project).shortcuts.engineering, 'e');
  assert.equal(settings(project).shortcuts.select, undefined);
  assert.equal(settings(project).shortcuts.pan, undefined);
  assert.equal(settings(project).shortcuts.simplify, 'g');
});

test('三点圆支持 30 km 量级半径，仅拒绝数值退化的共线点', () => {
  const circle = circleThroughThreePoints({ x: 0, y: 0 },
    { x: 100, y: 0 }, { x: 50, y: 0.0416667 });
  assert.ok(circle.radius > 29000 && circle.radius < 31000);
  assert.equal(circleThroughThreePoints({ x: 0, y: 0 },
    { x: 100, y: 0 }, { x: 50, y: 0 }), null);
});

test('圆弧点选只接受可见弧段', () => {
  const arc = { type: 'arc', center: { x: 0, y: 0 }, radius: 100,
    startAngle: 0, endAngle: Math.PI / 2, clockwise: true };
  assert.ok(projectOnGuide(arc, { x: 70, y: 70 }).distance < 2);
  assert.ok(projectOnGuide(arc, { x: -100, y: 0 }).distance > 100);
});

test('只有位于当前画面的直线交点提供圆心角平分线吸附', () => {
  const guides = [line('a', { x: -100, y: 0 }, { x: 100, y: 0 }),
    line('b', { x: 0, y: -100 }, { x: 0, y: 100 })];
  assert.ok(engineeringBisectorSnap(guides, { x: 31, y: 29 }, 4));
  assert.equal(engineeringBisectorSnap(guides, { x: 31, y: 29 }, 4,
    { x: 20, y: 20, w: 20, h: 20 }), null);
});

test('道路和铁路工程参考元素分别持久化', () => {
  const project = createProject();
  project.extensions.engineeringGuides = {
    road: [line('road', { x: 0, y: 0 }, { x: 100, y: 0 })],
    rail: [{ id: 'rail', type: 'circle',
      center: { x: 40, y: 50 }, radius: 20 }],
  };
  const reopened = validateProject(JSON.parse(JSON.stringify(project)));
  assert.deepEqual(reopened.extensions.engineeringGuides,
    project.extensions.engineeringGuides);
});

test('设计速度只产生几何参数警告，不阻止生成', () => {
  const design = engineeringDesign({ speedKmh: 30 });
  assert.ok(design.minimumSpiral(0, 1 / 40) > 25);
  assert.ok(design.minimumRadius > 0);
});

test('工程约束可以直接用最小半径和缓和长度控制', () => {
  const design = engineeringDesign({ minimumRadius: 123.4,
    minimumSpiralLength: 27.5 });
  assert.equal(design.minimumRadius, 123.4);
  assert.ok(design.minimumSpiral(0, 0) >= 27.5);
});
