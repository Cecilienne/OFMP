import test from 'node:test';
import assert from 'node:assert/strict';
import { solveEngineeringConnectors, guideContains, guidePose,
  extendGuideToContact, compareEngineeringCandidates } from
  "../../src/editor/geometry/engineering-connector.js";
import { arcSweep } from "../../src/editor/geometry/engineering-alignment.js";
import { assembleEngineeringRoute } from "../../src/editor/geometry/engineering-route.js";
import { clothoidSegment } from "../../src/smart-roads/geometry/rounded-route.js";
import { trimEngineeringGuide } from "../../src/editor/geometry/engineering-trim.js";
import { distinctEngineeringCandidates } from "../../src/editor/ui/engineering-tool.js";

const line = (id, a, b) => ({ id, type: 'line', a, b });
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const near = (a, b, tolerance = 0.02) => Math.hypot(a.x - b.x, a.y - b.y) < tolerance;

test('engineering connectors solve a perpendicular turn with a maximum transition length', () => {
  const a = line('a', { x: -200, y: 0 }, { x: 200, y: 0 });
  const b = line('b', { x: 0, y: -200 }, { x: 0, y: 200 });
  const opts = { minimumRadius: 60, transitionControl: 'length', maximumTransitionLength: 8, requiredKind: 'composite' };
  const solve = rate => solveEngineeringConnectors(a, b, { x: -60, y: 0 }, { x: 0, y: 60 },
    { ...opts, maximumCurvatureRate: rate });
  const candidates = solve(.001);
  assert.ok(candidates.length > 0);
  assert.deepEqual(candidates, solve(.08));
  for (const result of candidates) {
    const spirals = result.pieces.filter(piece => piece.k0 !== piece.k1);
    assert.equal(spirals.length, 2);
    assert.ok(spirals.every(piece => piece.length <= 8 + 1e-8));
  }
});

test('候选面板保留同一方向的多个不同欧拉—圆弧—欧拉解', () => {
  const candidate = x => ({ kind: 'composite', directions: [1, -1],
    contacts: [{ point: { x, y: 0 } }, { point: { x: x + 10, y: 0 } }],
    pieces: [{ length: 5 }, { length: 20 + x }, { length: 5 }],
    points: [{ x, y: 0 }, { x: x + 5, y: 5 }, { x: x + 10, y: 0 }] });
  const options = Array.from({ length: 30 }, (_, i) => candidate(i * 2));
  assert.equal(distinctEngineeringCandidates([...options, candidate(0)]).length, 30);
});

test('工程候选单段优先，无单段时复合排在双段之前', () => {
  const candidates = [
    { kind: 'composite', hasBothContacts: true, extension: 0, score: 0 },
    { kind: 'double', hasBothContacts: true, extension: 0, score: 0 },
    { kind: 'single', hasBothContacts: false, extension: 50, score: 100 },
    { kind: 'single', hasBothContacts: true, extension: 0, score: 10 },
    { kind: 'single', hasBothContacts: true, extension: 0, score: 1 },
  ];
  candidates.sort(compareEngineeringCandidates);
  assert.deepEqual(candidates.map((item) => item.kind),
    ['single', 'single', 'single', 'composite', 'double']);
  assert.deepEqual(candidates.slice(0, 3).map((item) => item.score),
    [1, 10, 100]);
});

test('欧拉—圆—欧拉刷新时保留明确的中间弧半径', () => {
  const first = line('a', { x: -100, y: 0 }, { x: 100, y: 0 });
  const second = line('b', { x: 0, y: -100 }, { x: 0, y: 100 });
  const options = solveEngineeringConnectors(first, second,
    { x: 40, y: 0 }, { x: 0, y: 40 },
    { requiredKind: 'composite', preferredRadius: 32, spacing: 2 });
  assert.ok(options.length);
  assert.ok(options.every((item) => Math.abs(item.radius - 32) < 1e-9));
});

test('不同方向的两条直线用双段欧拉连接且恰有两个位置控制量', () => {
  const first = line('west', { x: -100, y: 0 }, { x: 0, y: 0 });
  const second = line('north', { x: 100, y: 100 }, { x: 100, y: 200 });
  const options = solveEngineeringConnectors(first, second,
    { x: -30, y: 0 }, { x: 100, y: 130 },
    { requiredKind: 'double' });
  assert.ok(options.length);
  assert.ok(options.every((option) => option.kind === 'double'));
  const chosen = options[0];
  assert.equal(chosen.controlCount, 2);
  assert.ok(near(chosen.points[0], chosen.contacts[0].point));
  assert.ok(near(chosen.points.at(-1), chosen.contacts[1].point));
  assert.equal(chosen.pieces[0].k1, chosen.pieces[1].k0);
  const automatic = solveEngineeringConnectors(first, second,
    { x: -30, y: 0 }, { x: 100, y: 130 });
  assert.equal(automatic[0]?.kind, 'composite',
    '单段无解时，过渡圆弧应成为默认候选');
  assert.ok(automatic.some((option) => option.kind === 'double'),
    '双段欧拉解仍应列在候选中');
});

test('两条相交直线提供四个象限的欧拉—圆弧—欧拉候选及角平分线控制柄', () => {
  const first = line('first', { x: -100, y: 0 }, { x: 0, y: 0 });
  const second = line('second', { x: 0, y: 0 }, { x: 0, y: 100 });
  const options = solveEngineeringConnectors(first, second,
    { x: -40, y: 0 }, { x: 0, y: 40 });
  assert.equal(options.length, 4);
  assert.deepEqual(new Set(options.map((item) =>
    item.directions.join(','))).size, 4);
  for (const option of options) {
    assert.equal(option.kind, 'composite');
    assert.equal(option.controlCount, 1);
    assert.equal(option.pieces.length, 3);
    assert.ok(Math.abs(Math.abs(option.center.x) -
      Math.abs(option.center.y)) < 1e-4,
    '圆心应位于交点的角平分线上');
    assert.ok(Math.abs(option.contacts[0].point.y) < 1e-5);
    assert.ok(Math.abs(option.contacts[1].point.x) < 1e-5);
  }
  const chosen = options[0];
  const composite = { ...chosen, id: 'turn', type: 'spiral',
    from: first.id, to: second.id };
  const route = assembleEngineeringRoute([first, second, composite],
    [composite.id]);
  assert.deepEqual(route.issues, []);
  assert.ok(near(route.points[0], first.a));
  assert.ok(near(route.points.at(-1), second.b));
  const moved = solveEngineeringConnectors(first, second,
    chosen.contacts[0].point, chosen.contacts[1].point,
    { requiredKind: 'composite', preferredCenterPoint: {
      x: chosen.center.x * 1.4, y: chosen.center.y * 1.4 } })
    .find((item) => item.directions.join(',') === chosen.directions.join(','));
  assert.ok(moved);
  assert.ok(distance(moved.center, { x: 0, y: 0 }) >
    distance(chosen.center, { x: 0, y: 0 }) * 1.2);
  const shallow = line('shallow', { x: 0, y: 0 },
    { x: 100, y: 100 * Math.tan(Math.PI / 180) });
  assert.equal(solveEngineeringConnectors(first, shallow,
    { x: -20, y: 0 }, { x: 20, y: 0.35 },
    { requiredKind: 'composite' }).length, 4,
  '显式求解复合线形时，小角度相交的直线仍应有四个方向候选');
  const automaticShallow = solveEngineeringConnectors(first, shallow,
    { x: -20, y: 0 }, { x: 20, y: 0.35 });
  assert.equal(automaticShallow[0]?.kind, 'composite');
  assert.ok(automaticShallow.some((option) => option.kind === 'double'));
});

test('直线与圆优先单段欧拉，接点曲率等于圆曲率', () => {
  const first = line('line', { x: 0, y: 0 }, { x: 100, y: 0 });
  const second = { id: 'circle', type: 'circle', center: { x: 140, y: 100 }, radius: 50 };
  const options = solveEngineeringConnectors(first, second,
    { x: 50, y: 0 }, { x: 90, y: 100 });
  assert.ok(options.length);
  assert.ok(options.some((option) => option.kind === 'single'));
  assert.equal(options[0].kind, 'single');
  assert.equal(Math.abs(options[0].pieces[0].k1), 1 / second.radius);
  const repeated = solveEngineeringConnectors(first, second,
    { x: 50, y: 0 }, { x: 90, y: 100 });
  assert.deepEqual(repeated.map((option) => [option.kind, option.directions,
    option.contacts.map((contact) => Number(contact.parameter.toFixed(4)))]),
  options.map((option) => [option.kind, option.directions,
    option.contacts.map((contact) => Number(contact.parameter.toFixed(4)))]));
});

test('相交直线与圆可用具有半径控制量的欧拉—圆弧—欧拉连接', () => {
  const first = line('cross-line', { x: -100, y: 0 }, { x: 100, y: 0 });
  const second = { id: 'cross-circle', type: 'circle',
    center: { x: 20, y: 40 }, radius: 50 };
  const options = solveEngineeringConnectors(first, second,
    { x: -10, y: 0 }, { x: -30, y: 40 },
    { requiredKind: 'composite', spacing: 2 });
  assert.ok(options.length);
  const chosen = options[0];
  assert.equal(chosen.controlCount, 1);
  assert.equal(chosen.pieces.length, 3);
  assert.equal(chosen.pieces[0].k1, chosen.pieces[1].k0);
  assert.equal(chosen.pieces[1].k1, chosen.pieces[2].k0);
  assert.ok(near(chosen.points[0], chosen.contacts[0].point, 0.05));
  assert.ok(near(chosen.points.at(-1), chosen.contacts[1].point, 0.05));
  const moved = solveEngineeringConnectors(first, second,
    chosen.contacts[0].point, chosen.contacts[1].point,
    { requiredKind: 'composite', preferredCenterPoint: {
      x: chosen.center.x + 25, y: chosen.center.y + 20 }, spacing: 2 });
  const sameBranch = moved.find((item) => item.directions.join() ===
    chosen.directions.join());
  assert.ok(sameBranch);
  assert.ok(distance(sameBranch.center, chosen.center) > 2,
    '拖动中间圆心应改变圆弧半径或位置');
  assert.ok(Math.abs(sameBranch.radius - chosen.radius) > 1,
    '圆心控制柄应实际改变中间圆半径');
  const connector = { ...chosen, id: 'crossing-turn', type: 'spiral',
    from: first.id, to: second.id };
  const startAngle = chosen.contacts[1].parameter / second.radius;
  const visibleArc = { ...second, type: 'arc', startAngle,
    endAngle: startAngle + 0.8, clockwise: true };
  const route = assembleEngineeringRoute([first, visibleArc, connector],
    [connector.id], 2);
  assert.deepEqual(route.issues, []);
  assert.ok(route.points.length > 4);
});

test('交点落在线段延长线上时仍枚举不同走向的欧拉—圆弧—欧拉', () => {
  const segment = line('short-segment', { x: 80, y: 0 }, { x: 140, y: 0 });
  const circle = { id: 'circle', type: 'circle',
    center: { x: 0, y: 40 }, radius: 50 };
  const options = solveEngineeringConnectors(segment, circle,
    { x: 80, y: 0 }, { x: -50, y: 40 },
    { requiredKind: 'composite', spacing: 2 });
  assert.ok(options.length >= 2, '支撑线的交点不在可见线段上也应求解');
  assert.ok(options.some(option => option.contacts[0].parameter < 0 ||
    option.contacts[0].parameter > 60));
  assert.ok(new Set(options.map(option =>
    [option.directions.join(','), Math.sign(option.pieces[1].k0)].join(':'))).size >= 2,
  '不同方向／弯曲侧的复合解不应被去重为一条');
  for (const option of options) {
    assert.equal(option.pieces[0].k1, option.pieces[1].k0);
    assert.equal(option.pieces[1].k1, option.pieces[2].k0);
  }
});

test('相交的两个圆可用具有半径控制量的欧拉—圆弧—欧拉连接', () => {
  const first = { id: 'circle-a', type: 'circle',
    center: { x: 0, y: 0 }, radius: 60 };
  const second = { id: 'circle-b', type: 'circle',
    center: { x: 80, y: 0 }, radius: 60 };
  const options = solveEngineeringConnectors(first, second,
    { x: 40, y: 45 }, { x: 40, y: 45 },
    { requiredKind: 'composite', spacing: 2 });
  assert.ok(options.length);
  assert.ok(options.every((option) => option.radius >= 60));
  const tightened = solveEngineeringConnectors(first, second,
    { x: 40, y: 45 }, { x: 40, y: 45 },
    { requiredKind: 'composite', spacing: 2,
      preferredCenterPoint: { x: 40, y: 75 } });
  assert.ok(tightened.some((option) => option.radius < 60),
    '圆—圆的中间圆半径应能缩小到相接圆半径以下');
  const draggedBranch = tightened.find((item) => item.directions.join() ===
    options[0].directions.join());
  assert.ok(draggedBranch?.radius < options[0].radius,
    '拖动圆心后，当前线形的中间圆也应实际缩小');
  for (const option of tightened) {
    assert.equal(option.pieces[0].k1, option.pieces[1].k0);
    assert.equal(option.pieces[1].k1, option.pieces[2].k0);
  }
});

test('中间圆弧回退覆盖多种直线穿圆与不等半径圆交叉', () => {
  const road = line('road', { x: -150, y: 0 }, { x: 150, y: 0 });
  for (const [center, radius] of [
    [{ x: 0, y: 5 }, 50],
    [{ x: 0, y: 50 }, 60],
    [{ x: 40, y: -20 }, 45],
  ]) {
    const circle = { id: `circle-${radius}`, type: 'circle', center, radius };
    assert.ok(solveEngineeringConnectors(road, circle,
      { x: 0, y: 0 }, { x: center.x - radius, y: center.y },
      { requiredKind: 'composite' }).length);
  }
  const a = { id: 'a', type: 'circle', center: { x: 0, y: 0 }, radius: 60 };
  const b = { id: 'b', type: 'circle', center: { x: 80, y: 0 }, radius: 100 };
  assert.ok(solveEngineeringConnectors(a, b,
    { x: 0, y: 60 }, { x: 0, y: 60 },
    { requiredKind: 'composite' }).length);
});

test('相交圆和已有欧拉螺线可生成连续曲率的中间圆弧', () => {
  const spiral = { id: 'old-spiral', type: 'spiral',
    startPose: { x: -50, y: 0, angle: 0 },
    pieces: [{ length: 100, k0: 0, k1: 0.01 }],
    points: Array.from({ length: 51 }, (_, i) => {
      const s = i * 2;
      let x = -50, y = 0;
      for (let j = 0; j < s; j++) {
        const angle = 0.01 * (j + 0.5) ** 2 / 200;
        x += Math.cos(angle); y += Math.sin(angle);
      }
      return { x, y };
    }) };
  const circle = { id: 'cross-circle', type: 'circle',
    center: { x: 5, y: 25 }, radius: 30 };
  const options = solveEngineeringConnectors(circle, spiral,
    { x: 0, y: 0 }, { x: 5, y: 4 },
    { requiredKind: 'composite', spacing: 2 });
  assert.ok(options.length);
  assert.ok(options.every((item) => item.pieces[0].k1 ===
    item.pieces[1].k0 && item.pieces[1].k1 === item.pieces[2].k0));
  const tightened = solveEngineeringConnectors(circle, spiral,
    { x: 0, y: 0 }, { x: 5, y: 4 },
    { requiredKind: 'composite', spacing: 2,
      preferredCenterPoint: { x: 6, y: 2 } });
  assert.ok(tightened.some((item) => item.radius < circle.radius),
    '圆—缓和曲线的中间圆半径应能缩小到相接圆半径以下');
});

test('相交的两条已有欧拉螺线也可使用中间圆弧连接', () => {
  const first = { id: 'spiral-a', type: 'spiral',
    startPose: { x: -50, y: 0, angle: 0 },
    pieces: [{ length: 100, k0: 0, k1: 0.004 }],
    points: Array.from({ length: 101 }, (_, i) => {
      let x = -50, y = 0;
      for (let s = 0; s < i; s++) {
        const heading = 0.004 * (s + 0.5) ** 2 / 200;
        x += Math.cos(heading); y += Math.sin(heading);
      }
      return { x, y };
    }) };
  const second = { id: 'spiral-b', type: 'spiral',
    startPose: { x: 0, y: -50, angle: Math.PI / 2 },
    pieces: [{ length: 100, k0: 0, k1: -0.004 }],
    points: Array.from({ length: 101 }, (_, i) => {
      let x = 0, y = -50;
      for (let s = 0; s < i; s++) {
        const heading = Math.PI / 2 - 0.004 * (s + 0.5) ** 2 / 200;
        x += Math.cos(heading); y += Math.sin(heading);
      }
      return { x, y };
    }) };
  assert.ok(solveEngineeringConnectors(first, second,
    { x: 0, y: 0 }, { x: 0, y: 0 },
    { requiredKind: 'composite' }).length);
});

test('平行错位直线不再生成超过两段的欧拉连接', () => {
  const first = line('first', { x: -100, y: 0 }, { x: 0, y: 0 });
  const second = line('second', { x: 100, y: 30 }, { x: 200, y: 30 });
  const options = solveEngineeringConnectors(first, second,
    { x: -20, y: 0 }, { x: 120, y: 30 });
  assert.ok(options.every((option) =>
    option.kind === 'single' || option.kind === 'double' ||
      option.kind === 'composite'));
  assert.deepEqual(solveEngineeringConnectors(first, second,
    { x: -20, y: 0 }, { x: 120, y: 30 },
    { requiredKind: 'multi' }), []);
});

test('线段和圆弧只约束可见范围，求解位置可位于支撑几何延长线上', () => {
  const segment = line('segment', { x: 0, y: 0 }, { x: 5, y: 0 });
  assert.equal(guideContains(segment, 3), true);
  assert.equal(guideContains(segment, 30), false);
  assert.deepEqual({ x: guidePose(segment, 30).x, y: guidePose(segment, 30).y },
    { x: 30, y: 0 });
});

test('选线顺序只影响较早选中的端部，不要求按线路顺序选元素', () => {
  const a = line('a', { x: 0, y: 0 }, { x: 10, y: 0 });
  const b = line('b', { x: 20, y: 0 }, { x: 30, y: 0 });
  const c = line('c', { x: 40, y: 0 }, { x: 50, y: 0 });
  const first = { id: 'ab', type: 'spiral', from: 'a', to: 'b',
    contacts: [{ point: { x: 10, y: 0 }, parameter: 10 },
      { point: { x: 20, y: 0 }, parameter: 0 }],
    points: [{ x: 10, y: 0 }, { x: 20, y: 0 }] };
  const second = { id: 'bc', type: 'spiral', from: 'b', to: 'c',
    contacts: [{ point: { x: 30, y: 0 }, parameter: 10 },
      { point: { x: 40, y: 0 }, parameter: 0 }],
    points: [{ x: 30, y: 0 }, { x: 40, y: 0 }] };
  const route = assembleEngineeringRoute([a, b, c, first, second],
    ['b', 'c', 'a']);
  assert.deepEqual(route.issues, []);
  assert.ok(near(route.points[0], c.b));
  assert.ok(near(route.points.at(-1), a.a));
});

test('未直接接缓和曲线的参考线可沿线路端点相切接续', () => {
  const approach = line('approach', { x: -10, y: 0 }, { x: 0, y: 0 });
  const support = line('support', { x: 0, y: 0 }, { x: 15, y: 0 });
  const exit = line('exit', { x: 20, y: 0 }, { x: 30, y: 0 });
  const connector = { id: 'transition', type: 'spiral', kind: 'single',
    from: 'support', to: 'exit',
    contacts: [{ parameter: 10, point: { x: 10, y: 0 } },
      { parameter: 0, point: { x: 20, y: 0 } }],
    points: [{ x: 10, y: 0 }, { x: 20, y: 0 }] };
  const result = assembleEngineeringRoute(
    [approach, support, exit, connector],
    ['approach', 'support', 'exit', 'transition']);
  assert.deepEqual(result.issues, []);
  assert.ok(near(result.points[0], approach.a));
  assert.ok(near(result.points.at(-1), exit.b));
});

test('分段圆弧的相切端点可接续到已接缓和曲线的圆弧', () => {
  const approach = { id: 'approach-arc', type: 'arc',
    center: { x: 0, y: 0 }, radius: 10,
    startAngle: -1, endAngle: 0, clockwise: true };
  const support = { ...approach, id: 'support-arc',
    startAngle: 0, endAngle: 1 };
  const contact = { x: 10 * Math.cos(0.8), y: 10 * Math.sin(0.8) };
  const exit = line('arc-exit', { x: 0, y: 20 }, { x: 0, y: 30 });
  const connector = { id: 'arc-transition', type: 'spiral', kind: 'single',
    from: support.id, to: exit.id,
    contacts: [{ parameter: 8, point: contact },
      { parameter: 0, point: exit.a }],
    points: [contact, exit.a] };
  const result = assembleEngineeringRoute(
    [approach, support, exit, connector],
    [approach.id, support.id, exit.id, connector.id]);
  assert.deepEqual(result.issues, []);
  assert.ok(near(result.points[0], guidePose(approach, -10)));
  assert.ok(near(result.points.at(-1), exit.b));
});

test('仅相交但不相切的参考元素不会被误接入线路', () => {
  const side = line('side', { x: 0, y: -10 }, { x: 0, y: 0 });
  const support = line('support', { x: 0, y: 0 }, { x: 15, y: 0 });
  const exit = line('exit', { x: 20, y: 0 }, { x: 30, y: 0 });
  const connector = { id: 'transition', type: 'spiral', kind: 'single',
    from: support.id, to: exit.id,
    contacts: [{ parameter: 10, point: { x: 10, y: 0 } },
      { parameter: 0, point: exit.a }],
    points: [{ x: 10, y: 0 }, exit.a] };
  const result = assembleEngineeringRoute(
    [side, support, exit, connector],
    [side.id, support.id, exit.id, connector.id]);
  assert.deepEqual(result.issues, []);
  assert.ok(result.skippedIds.includes(side.id));
  assert.ok(!result.points.some(point => near(point, side.a)));
});

test('单独一段线、圆弧或圆也可以生成普通路径', () => {
  const segment = line('segment', { x: 0, y: 0 }, { x: 20, y: 0 });
  assert.deepEqual(assembleEngineeringRoute([segment], ['segment']).points,
    [segment.a, segment.b]);
  const arc = { id: 'arc', type: 'arc', center: { x: 0, y: 0 },
    radius: 20, startAngle: 0, endAngle: Math.PI / 2,
    clockwise: true };
  const arcRoute = assembleEngineeringRoute([arc], ['arc']);
  assert.equal(arcRoute.issues.length, 0);
  assert.ok(near(arcRoute.points[0], { x: 20, y: 0 }));
  assert.ok(near(arcRoute.points.at(-1), { x: 0, y: 20 }));
  const circle = { ...arc, id: 'circle', type: 'circle' };
  const circleRoute = assembleEngineeringRoute([circle], ['circle']);
  assert.ok(circleRoute.points.length > 30);
  assert.ok(near(circleRoute.points[0], circleRoute.points.at(-1)));
});

test('圆上相邻两条缓和曲线按入端和出端的共同切线方向选择圆弧', () => {
  const first = line('first', { x: 50, y: 80 }, { x: 50, y: 0 });
  const circle = { id: 'circle', type: 'circle',
    center: { x: 0, y: 0 }, radius: 50 };
  const last = line('last', { x: 0, y: 50 }, { x: 80, y: 50 });
  const incoming = { id: 'incoming', type: 'spiral', from: 'first', to: 'circle',
    contacts: [{ parameter: 80, point: { x: 50, y: 0 } },
      { parameter: 0, point: { x: 50, y: 0 } }],
    points: [{ x: 50, y: 80 }, { x: 50, y: 0 }] };
  const outgoing = { id: 'outgoing', type: 'spiral', from: 'circle', to: 'last',
    contacts: [{ parameter: Math.PI * 25, point: { x: 0, y: 50 } },
      { parameter: 0, point: { x: 0, y: 50 } }],
    points: [{ x: 0, y: 50 }, { x: 80, y: 50 }] };
  const route = assembleEngineeringRoute([first, circle, last, incoming, outgoing],
    ['incoming', 'outgoing'], 2);
  assert.deepEqual(route.issues, []);
  assert.ok(route.points.some((point) => point.x < -45 && point.y < -5),
    '应沿圆的顺时针长弧连接，而非反向跨过短弧');
});

test('有限圆弧连接缓和曲线时不会沿不可见部分绕过半圈', () => {
  const radius = 50;
  const arc = { id: 'arc', type: 'arc', center: { x: 0, y: 0 },
    radius, startAngle: 3.8, endAngle: 5.7, clockwise: true };
  const at = (angle) => ({ x: radius * Math.cos(angle),
    y: radius * Math.sin(angle) });
  const first = line('first', { x: -90, y: -90 }, at(4.1));
  const last = line('last', at(5.4), { x: 90, y: -90 });
  const incoming = { id: 'incoming', type: 'spiral', from: 'first', to: 'arc',
    contacts: [{ parameter: 0, point: first.a },
      { parameter: 4.1 * radius, point: at(4.1) }],
    points: [first.a, at(4.1)] };
  const outgoing = { id: 'outgoing', type: 'spiral', from: 'arc', to: 'last',
    contacts: [{ parameter: 5.4 * radius, point: at(5.4) },
      { parameter: 0, point: last.b }],
    points: [at(5.4), last.b] };
  const route = assembleEngineeringRoute([first, arc, last, incoming, outgoing],
    ['incoming', 'outgoing'], 1);
  assert.deepEqual(route.issues, []);
  const nearCenter = route.points.filter((point) =>
    Math.abs(Math.hypot(point.x, point.y) - radius) < 0.1);
  assert.ok(nearCenter.length < 85,
    '可见弧仅约 65 米，不能绕另一侧走近整圆');
});

test('圆弧接点延长选择所需角度较小的一端', () => {
  const arc = { type: 'arc', center: { x: 0, y: 0 },
    radius: 50, startAngle: 0, endAngle: 0.4, clockwise: true };
  const target = { parameter: -0.7 * 50 };
  const extended = extendGuideToContact(arc, target, false);
  assert.ok(Math.abs(extended.startAngle + 0.7) < 1e-9);
  assert.equal(extended.endAngle, arc.endAngle);
  assert.ok(arcSweep(extended) < arcSweep(arc) + Math.PI);
});

test('有限圆弧允许沿不可见弧行进不超过半圈', () => {
  const radius = 50;
  const arc = { id: 'arc', type: 'arc', center: { x: 0, y: 0 },
    radius, startAngle: 0, endAngle: Math.PI / 2, clockwise: true };
  const at = (angle) => ({ x: radius * Math.cos(angle),
    y: radius * Math.sin(angle) });
  const firstPoint = at(0), lastPoint = at(4.5);
  const first = line('first', { x: 50, y: 10 }, firstPoint);
  const last = line('last', lastPoint,
    { x: lastPoint.x + 10 * Math.sin(4.5),
      y: lastPoint.y - 10 * Math.cos(4.5) });
  const incoming = { id: 'incoming', type: 'spiral', from: 'first', to: 'arc',
    contacts: [{ parameter: 0, point: first.a },
      { parameter: 0, point: firstPoint }],
    points: [first.a, firstPoint] };
  const outgoing = { id: 'outgoing', type: 'spiral', from: 'arc', to: 'last',
    contacts: [{ parameter: 4.5 * radius, point: lastPoint },
      { parameter: 0, point: last.b }],
    points: [lastPoint, last.b] };
  const route = assembleEngineeringRoute([first, arc, last, incoming, outgoing],
    ['incoming', 'outgoing'], 1);
  assert.deepEqual(route.issues, []);
  assert.ok(route.points.length > 85 && route.points.length < 135,
    '两接点之间应允许约 1.78 rad 的不可见短弧');
});

test('两端延长后的圆弧仍按原始可见范围防止近整圈拼接', () => {
  const radius = 50;
  const arc = { id: 'arc', type: 'arc', center: { x: 0, y: 0 },
    radius, startAngle: -2.8, endAngle: 3.2, clockwise: true,
    supportOriginal: { startAngle: 0, endAngle: 0.5, clockwise: true } };
  const at = (angle) => ({ x: radius * Math.cos(angle),
    y: radius * Math.sin(angle) });
  const a = at(-2.8), b = at(3.2);
  const first = line('first', { x: a.x - 10, y: a.y }, a);
  const last = line('last', b, { x: b.x + 10, y: b.y });
  const incoming = { id: 'incoming', type: 'spiral', from: 'first', to: 'arc',
    contacts: [{ parameter: 0, point: first.a },
      { parameter: -2.8 * radius, point: a }], points: [first.a, a] };
  const outgoing = { id: 'outgoing', type: 'spiral', from: 'arc', to: 'last',
    contacts: [{ parameter: 3.2 * radius, point: b },
      { parameter: 0, point: last.b }], points: [b, last.b] };
  const route = assembleEngineeringRoute([first, arc, last, incoming, outgoing],
    ['incoming', 'outgoing'], 1);
  assert.deepEqual(route.issues, []);
  assert.ok(route.points.length < 60,
    '显示圆弧曾被两端延长，也不能沿它绕近一整圈');
});

test('已有欧拉螺线可作为另一段欧拉螺线的两端支撑', () => {
  const origin = { x: 0, y: 0, angle: 0 };
  const first = clothoidSegment(origin, 20, 0, 0.01, 1);
  const middle = clothoidSegment(first.pose, 20, 0.01, 0.02, 1);
  const last = clothoidSegment(middle.pose, 20, 0.02, 0.01, 1);
  const a = { id: 'a', type: 'spiral', startPose: origin,
    pieces: [{ length: 20, k0: 0, k1: 0.01 }], points: first.points };
  const b = { id: 'b', type: 'spiral', startPose: middle.pose,
    pieces: [{ length: 20, k0: 0.02, k1: 0.01 }], points: last.points };
  assert.ok(near(guidePose(a, 20), first.pose));
  assert.ok(near(guidePose({ ...a, startPose: undefined }, 20), first.pose),
    '旧工程草稿只保存采样点时也要还原接点切向');
  const candidates = solveEngineeringConnectors(a, b, first.pose,
    middle.pose, { requiredKind: 'single' });
  assert.ok(candidates.length > 0);
  assert.ok(candidates.every((item) => item.contacts.every((contact, index) =>
    guideContains(index ? b : a, contact.parameter))));
});

test('两条已有缓和曲线之间的已知欧拉线形不会因点击在远端而漏解', () => {
  for (let index = 0; index < 12; index++) {
    const start = { x: 0, y: 0, angle: index * 0.11 };
    const k0 = (index % 2 ? 1 : -1) * (0.003 + index * 0.0002);
    const k1 = (index % 3 ? 1 : -1) * (0.008 + index * 0.0003);
    const k2 = (index % 4 ? 1 : -1) * (0.012 + index * 0.0002);
    const first = clothoidSegment(start, 30 + index, k0, k1, 1);
    const middle = clothoidSegment(first.pose, 18 + index * 3, k1, k2, 1);
    const last = clothoidSegment(middle.pose, 25 + index, k2, 0.002, 1);
    const a = { id: 'first', type: 'spiral', startPose: start,
      pieces: [{ length: 30 + index, k0, k1 }], points: first.points };
    const b = { id: 'last', type: 'spiral', startPose: middle.pose,
      pieces: [{ length: 25 + index, k0: k2, k1: 0.002 }],
      points: last.points };
    const solved = solveEngineeringConnectors(a, b, a.points[0],
      b.points.at(-1));
    assert.ok(solved.some((option) => option.kind === 'single' &&
      near(option.contacts[0].point, first.pose, 0.1) &&
      near(option.contacts[1].point, middle.pose, 0.1)),
    `已知欧拉连接 ${index} 应被找到`);
  }
});

test('缓和曲线再作为缓和曲线支撑时，原参考线可从曲线端部接入', () => {
  const entry = line('entry', { x: -20, y: 0 }, { x: 20, y: 0 });
  const exit = line('exit', { x: 30, y: 0 }, { x: 40, y: 0 });
  const base = { id: 'base', type: 'spiral', from: 'entry', to: 'exit',
    startPose: { x: 0, y: 0, angle: 0 },
    pieces: [{ length: 20, k0: 0, k1: 0 }],
    contacts: [{ parameter: 20, point: { x: 0, y: 0 } },
      { parameter: 0, point: { x: 20, y: 0 } }],
    points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }] };
  const continuation = { id: 'continuation', type: 'spiral',
    from: 'base', to: 'exit', startPose: { x: 10, y: 0, angle: 0 },
    pieces: [{ length: 20, k0: 0, k1: 0 }],
    contacts: [{ parameter: 10, point: { x: 10, y: 0 } },
      { parameter: 0, point: { x: 30, y: 0 } }],
    points: [{ x: 10, y: 0 }, { x: 20, y: 0 }, { x: 30, y: 0 }] };
  const route = assembleEngineeringRoute([entry, exit, base, continuation],
    ['entry', 'base', 'continuation', 'exit'], 1);
  assert.deepEqual(route.issues, []);
  assert.ok(near(route.points[0], entry.a));
  assert.ok(near(route.points.at(-1), exit.b));
  const earlierRoute = assembleEngineeringRoute(
    [entry, exit, base, continuation], ['entry', 'base'], 1);
  assert.deepEqual(earlierRoute.issues, [],
    '尚未选择的后续缓和曲线不应改变已有线路的连接关系');
});

test('仅凭端点位置和连续切向可连接两段参考线', () => {
  const first = line('first', { x: 0, y: 0 }, { x: 10, y: 0 });
  const second = line('second', { x: 10, y: 0 }, { x: 20, y: 0 });
  const route = assembleEngineeringRoute([first, second],
    ['first', 'second']);
  assert.deepEqual(route.issues, []);
  assert.deepEqual(route.points, [first.a, first.b, second.b]);
});

test('重合的两条缓和曲线按同一段生成线路', () => {
  const first = line('first', { x: 0, y: 0 }, { x: 10, y: 0 });
  const last = line('last', { x: 20, y: 0 }, { x: 30, y: 0 });
  const join = { id: 'join-a', type: 'spiral', from: first.id, to: last.id,
    contacts: [{ point: first.b, parameter: 10 },
      { point: last.a, parameter: 0 }],
    points: [first.b, { x: 15, y: 0 }, last.a] };
  const duplicate = { ...join, id: 'join-b', from: last.id, to: first.id,
    contacts: [...join.contacts].reverse(), points: [...join.points].reverse() };
  const single = assembleEngineeringRoute([first, last, join], [join.id]);
  const doubled = assembleEngineeringRoute([first, last, join, duplicate],
    [join.id, duplicate.id]);
  assert.deepEqual(doubled.issues, []);
  assert.deepEqual(doubled.points, single.points);
  const partial = { ...join, id: 'join-part',
    contacts: [{ point: { x: 12, y: 0 }, parameter: 12 },
      { point: { x: 18, y: 0 }, parameter: 18 }],
    points: [{ x: 12, y: 0 }, { x: 15, y: 0 }, { x: 18, y: 0 }] };
  const overlapped = assembleEngineeringRoute([first, last, join, partial],
    [join.id, partial.id]);
  assert.deepEqual(overlapped.issues, []);
  assert.deepEqual(overlapped.points, single.points);
  const offset = { ...partial, id: 'offset', points: partial.points.map((point) =>
    ({ x: point.x, y: point.y + 0.2 })) };
  const separated = assembleEngineeringRoute([first, last, join, offset], [join.id, offset.id]);
  assert.deepEqual(separated.issues, []);
  assert.equal(separated.skippedIds.length, 1, '相近但未连通的缓和曲线应跳过一条，不能误合并');
});

test('断开的两段缓和曲线忽略无法连通的一段', () => {
  const supports = [
    line('a', { x: 0, y: 0 }, { x: 10, y: 0 }),
    line('b', { x: 20, y: 0 }, { x: 30, y: 0 }),
    line('c', { x: 35, y: 0 }, { x: 45, y: 0 }),
    line('d', { x: 55, y: 0 }, { x: 65, y: 0 }),
  ];
  const connector = (id, from, to, left, right) => ({
    id, type: 'spiral', from, to,
    contacts: [{ point: { x: left, y: 0 }, parameter: 0 },
      { point: { x: right, y: 0 }, parameter: 0 }],
    points: [{ x: left, y: 0 }, { x: right, y: 0 }],
  });
  const ab = connector('ab', 'a', 'b', 10, 20);
  const cd = connector('cd', 'c', 'd', 45, 55);
  const result = assembleEngineeringRoute([...supports, ab, cd], ['ab', 'cd']);
  assert.deepEqual(result.issues, []);
  assert.equal(result.skippedIds.length, 1);
  assert.ok(result.points.every(point => point.x <= 20 || point.x >= 45));
});

test('已知可行的直线—圆、圆—圆和双欧拉线形不会误报无解', () => {
  const circleAt = (pose, curvature, id) => {
    const normal = { x: -Math.sin(pose.angle), y: Math.cos(pose.angle) };
    return { id, type: 'circle', radius: 1 / Math.abs(curvature),
      center: { x: pose.x + normal.x / curvature,
        y: pose.y + normal.y / curvature } };
  };
  for (let index = 0; index < 15; index++) {
    const start = { x: 0, y: 0, angle: 0 };
    const firstLine = line('line', { x: -100, y: 0 }, { x: 100, y: 0 });
    const k1 = (index % 2 ? 1 : -1) / (40 + index * 5);
    const end = clothoidSegment(start, 25 + index * 3, 0, k1, 1).pose;
    assert.ok(solveEngineeringConnectors(firstLine,
      circleAt(end, k1, 'circle'), start, end)
      .some((candidate) => candidate.kind === 'single'),
    `直线—圆样例 ${index} 应有单段解`);

    const k0 = (index % 3 ? 1 : -1) / (60 + index * 4);
    const other = clothoidSegment(start, 30 + index * 2, k0, k1, 1).pose;
    assert.ok(solveEngineeringConnectors(circleAt(start, k0, 'a'),
      circleAt(other, k1, 'b'), start, other)
      .some((candidate) => candidate.kind === 'single'),
    `圆—圆样例 ${index} 应有单段解`);

    const peak = (index % 2 ? 1 : -1) * (0.009 + index * 0.0004);
    const middle = clothoidSegment(start, 30 + index, 0, peak, 1).pose;
    const last = clothoidSegment(middle, 30 + index * 1.2, peak, 0, 1).pose;
    const direction = { x: Math.cos(last.angle), y: Math.sin(last.angle) };
    const endLine = line('end',
      { x: last.x - 100 * direction.x, y: last.y - 100 * direction.y },
      { x: last.x + 100 * direction.x, y: last.y + 100 * direction.y });
    assert.ok(solveEngineeringConnectors(firstLine, endLine, start, last,
      { requiredKind: 'double' })
      .some((candidate) => candidate.kind === 'double'),
    `直线—直线样例 ${index} 应有双段解`);
  }
});

test('不同转角与半径的已知可行接入线形仍能找到欧拉解', () => {
  const atCircle = (pose, curvature, id) => ({ id, type: 'circle',
    radius: 1 / Math.abs(curvature),
    center: { x: pose.x - Math.sin(pose.angle) / curvature,
      y: pose.y + Math.cos(pose.angle) / curvature } });
  const first = line('first', { x: -300, y: 0 }, { x: 300, y: 0 });
  for (let index = 0; index < 48; index++) {
    const sign = index % 2 ? 1 : -1;
    const curvature = sign / (25 + (index * 17) % 170);
    const distance = 12 + (index * 29) % 175;
    const start = { x: 0, y: 0, angle: 0 };
    const end = clothoidSegment(start, distance, 0, curvature, 1).pose;
    const circle = atCircle(end, curvature, 'circle');
    assert.ok(solveEngineeringConnectors(first, circle, start, end)
      .some((item) => item.kind === 'single'),
    `直线—圆已知解 ${index} 不应退化为直线`);
  }
});

test('CAD 式修剪移除被点击区间，并保留分开的可见线段', () => {
  const guide = line('main', { x: 0, y: 0 }, { x: 100, y: 0 });
  const trimmed = trimEngineeringGuide(guide,
    [{ x: 20, y: 0 }, { x: 80, y: 0 }], { x: 50, y: 0 },
    () => 'new-piece');
  assert.equal(trimmed.reason, null);
  assert.equal(trimmed.pieces.length, 2);
  assert.ok(near(trimmed.pieces[0].b, { x: 20, y: 0 }));
  assert.ok(near(trimmed.pieces[1].a, { x: 80, y: 0 }));
  assert.equal(trimmed.pieces[1].id, 'new-piece');
});

test('孤立线段可直接修剪删除，缓和曲线本体可按交点裁成曲线段', () => {
  const isolated = line('isolated', { x: 0, y: 0 }, { x: 10, y: 0 });
  assert.deepEqual(trimEngineeringGuide(isolated, [],
    { x: 5, y: 0 }).pieces, []);
  const spiral = { id: 'spiral', type: 'spiral', points: [
    { x: 0, y: 0 }, { x: 10, y: 2 }, { x: 20, y: 0 }] };
  const trimmed = trimEngineeringGuide(spiral,
    [{ x: 5, y: 1 }, { x: 15, y: 1 }],
    { x: 10, y: 2 }, () => 'right');
  assert.equal(trimmed.pieces.length, 2);
  assert.ok(trimmed.pieces.every((piece) => piece.type === 'polyline'));
  assert.ok(near(trimmed.pieces[0].points.at(-1), { x: 5, y: 1 }));
  assert.ok(near(trimmed.pieces[1].points[0], { x: 15, y: 1 }));
  const route = assembleEngineeringRoute(trimmed.pieces,
    [trimmed.pieces[0].id]);
  assert.deepEqual(route.issues, []);
  assert.ok(near(route.points.at(-1), { x: 5, y: 1 }));
});

test('两端路径方向冲突只警告，仍按较早选择的端部生成线路', () => {
  const first = { ...line('a', { x: 0, y: 0 }, { x: 10, y: 0 }),
    sourceDirection: 1 };
  const last = { ...line('b', { x: 20, y: 0 }, { x: 30, y: 0 }),
    sourceDirection: -1 };
  const spiral = { id: 'join', type: 'spiral', from: 'a', to: 'b',
    contacts: [{ point: { x: 10, y: 0 }, parameter: 10 },
      { point: { x: 20, y: 0 }, parameter: 0 }],
    points: [{ x: 10, y: 0 }, { x: 20, y: 0 }] };
  const route = assembleEngineeringRoute([first, last, spiral], ['a', 'b']);
  assert.ok(route.points.length >= 2);
  assert.equal(route.issues.length, 0);
  assert.equal(route.warnings.length, 1);
  assert.ok(near(route.points[0], first.a));
});

test('完整圆经两个交点修剪后成为保留其余部分的圆弧', () => {
  const circle = { id: 'circle', type: 'circle',
    center: { x: 0, y: 0 }, radius: 50 };
  const trimmed = trimEngineeringGuide(circle,
    [{ x: 50, y: 0 }, { x: -50, y: 0 }], { x: 0, y: 50 });
  assert.equal(trimmed.pieces.length, 1);
  assert.equal(trimmed.pieces[0].type, 'arc');
  assert.equal(trimmed.pieces[0].radius, 50);
});

test('不再生成直线连接备用线形', () => {
  const first = line('first', { x: 0, y: 0 }, { x: 50, y: 0 });
  const second = line('second', { x: 80, y: 30 }, { x: 130, y: 30 });
  const fallback = solveEngineeringConnectors(first, second,
    { x: 50, y: 0 }, { x: 80, y: 30 },
    { requiredKind: 'straight' });
  assert.deepEqual(fallback, []);
});
