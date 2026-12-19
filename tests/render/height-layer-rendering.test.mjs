import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';

globalThis.crypto ??= webcrypto;

import { addFeature, createProject } from "../../src/editor/model/model.js";
import { setStructureSpan } from "../../src/editor/geometry/bridges.js";
import { setWholeStructure, wholeStructureSpan } from "../../src/editor/geometry/structures.js";
import { drawing } from "../../src/editor/render/render.js";

const line = (project, category, points) => addFeature(project, category, points);
const detailed = (project) => {
  project.extensions.display = { ...project.extensions.display, lodEnabled: false, bridgeMinZoom: 0 };
  return drawing(project, { scale: 1, labels: false });
};

test('setting a whole bridge or tunnel assigns its physical default level', () => {
  const project = createProject();
  const road = line(project, 'street', [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
  ]);

  setWholeStructure(road, 'bridge');
  assert.equal(road.structure, 'bridge');
  assert.equal(road.level, 1);

  setWholeStructure(road, 'tunnel');
  assert.equal(road.structure, 'tunnel');
  assert.equal(road.level, -1);

  setWholeStructure(road, 'ground');
  assert.equal(road.structure, 'ground');
  assert.equal(road.level, 0);
});

test('a whole-road structure span is distinguished from a local interval', () => {
  const project = createProject();
  const road = line(project, 'street', [
    { x: 0, y: 0 }, { x: 50, y: 0 }, { x: 100, y: 0 },
  ]);
  setWholeStructure(road, 'bridge');
  assert.ok(wholeStructureSpan(road, road.spans[0]));
  road.spans[0].to = road.nodes[1];
  assert.ok(!wholeStructureSpan(road, road.spans[0]));
});

test('setting a bridge or tunnel interval assigns level 1 or -1', () => {
  const project = createProject();
  const road = line(project, 'street', [
    { x: 0, y: 0 },
    { x: 50, y: 0 },
    { x: 100, y: 0 },
  ]);

  setStructureSpan(project, road, { x: 0, y: 0 }, { x: 50, y: 0 }, 'bridge');
  setStructureSpan(project, road, { x: 50, y: 0 }, { x: 100, y: 0 }, 'tunnel');
  assert.deepEqual(
    road.spans.map((span) => [span.kind, span.level]),
    [
      ['bridge', 1],
      ['tunnel', -1],
    ],
  );
});

test('桥隧设置保留已有的高层级或低层级', () => {
  const project = createProject();
  const road = line(project, 'street', [
    { x: 0, y: 0 }, { x: 50, y: 0 }, { x: 100, y: 0 },
  ]);
  road.level = 3;
  setWholeStructure(road, 'bridge');
  assert.equal(road.level, 3);
  road.level = -2;
  setWholeStructure(road, 'tunnel');
  assert.equal(road.level, -2);
  setStructureSpan(project, road,
    { x: 0, y: 0 }, { x: 50, y: 0 }, 'bridge');
  assert.equal(road.spans[0].level, -2);
});

test('physical road bands paint tunnel then ground then bridge without local masks', () => {
  const project = createProject();
  const tunnel = line(project, 'street', [
      { x: 50, y: 0 },
      { x: 50, y: 100 },
    ]),
    ground = line(project, 'street', [
      { x: 0, y: 50 },
      { x: 100, y: 50 },
    ]),
    bridge = line(project, 'street', [
      { x: 0, y: 25 },
      { x: 100, y: 75 },
    ]);
  setWholeStructure(tunnel, 'tunnel');
  setWholeStructure(bridge, 'bridge');

  const svg = detailed(project);
  const below = svg.indexOf('data-structure-layer="tunnel"');
  const middle = svg.indexOf('data-structure-layer="ground"');
  const above = svg.indexOf('data-structure-layer="bridge"');
  assert.ok(below >= 0 && below < middle && middle < above);
  assert.doesNotMatch(svg, /structured-edge-|data-structure-overlays=|clip-path=.*structured|mask=.*structured/);
  assert.ok(svg.includes(`data-id="${ground.id}"`));
});

test('bridge and tunnel height levels are complete painter planes', () => {
  const project = createProject();
  const low = line(project, 'street', [
      { x: 0, y: 50 },
      { x: 100, y: 50 },
    ]),
    high = line(project, 'service', [
      { x: 50, y: 0 },
      { x: 50, y: 100 },
    ]);
  setWholeStructure(low, 'bridge');
  setWholeStructure(high, 'bridge');
  low.level = 2;
  high.level = 3;
  project.extensions.lineOverlaps = [{ above: low.id, below: high.id, crossing: { x: 50, y: 50, order: 0 } }];

  const svg = detailed(project);
  assert.ok(svg.indexOf('data-road-level="2"') < svg.indexOf('data-road-level="3"'));
  assert.equal((svg.match(/data-structure-layer="bridge"/g) || []).length, 2);
  assert.doesNotMatch(svg, /structured-edge-|data-structure-overlays=/);
});

test('ground levels order fills while all ground edges remain one fused plane', () => {
  const project = createProject();
  const low = line(project, 'street', [
      { x: 0, y: 50 },
      { x: 100, y: 50 },
    ]),
    high = line(project, 'service', [
      { x: 50, y: 0 },
      { x: 50, y: 100 },
    ]);
  low.level = -4;
  high.level = 7;

  const svg = detailed(project);
  const groundStart = svg.indexOf('data-structure-layer="ground"');
  const groundEnd = svg.indexOf('</g>', groundStart);
  const firstSurface = svg.indexOf('data-id=', groundStart);
  const casingsBeforeSurface = svg.slice(groundStart, firstSurface).match(/data-casing=/g) || [];
  assert.equal((svg.match(/data-structure-layer="ground"/g) || []).length, 1);
  assert.equal(casingsBeforeSurface.length, 2, 'both borders paint before either fill');
  assert.ok(svg.indexOf('data-road-level="-4"', firstSurface) < svg.indexOf('data-road-level="7"', firstSurface));
  assert.ok(groundEnd > groundStart);
  assert.doesNotMatch(svg, /structured-edge-|data-structure-overlays=/);
});

test('two level-zero ground roads share one casing plane at a crossing', () => {
  const project = createProject();
  line(project, 'street', [{ x: 0, y: 50 }, { x: 100, y: 50 }]);
  line(project, 'service', [{ x: 50, y: 0 }, { x: 50, y: 100 }]);
  const svg = detailed(project);
  const groundStart = svg.indexOf('data-structure-layer="ground"');
  const firstSurface = svg.indexOf('data-id=', groundStart);
  assert.equal((svg.match(/data-structure-layer="ground"/g) || []).length, 1);
  assert.equal((svg.slice(groundStart, firstSurface).match(/data-casing=/g) || []).length, 2);
});

test('all same-height bridge roads, including footbridges, share one casing-before-surface plane', () => {
  const project = createProject();
  const footbridge = line(project, 'footbridge', [{ x: 0, y: 50 }, { x: 100, y: 50 }]);
  const service = line(project, 'service', [{ x: 50, y: 0 }, { x: 50, y: 100 }]);
  setWholeStructure(footbridge, 'bridge');
  setWholeStructure(service, 'bridge');
  const svg = detailed(project);
  const bridgeStart = svg.indexOf('data-structure-layer="bridge"');
  const firstSurface = svg.indexOf('data-id=', bridgeStart);
  assert.equal((svg.match(/data-structure-layer="bridge"/g) || []).length, 1);
  assert.equal((svg.slice(bridgeStart, firstSurface).match(/data-casing=/g) || []).length, 2);
  assert.ok(svg.indexOf(`data-id="${footbridge.id}"`, firstSurface) >= 0);
  assert.ok(svg.indexOf(`data-id="${service.id}"`, firstSurface) >= 0);
});
test('roads remain above land-use fills at z16 and z17 regardless of category order', () => {
  const project = createProject();
  project.extent = { width: 1000, height: 800 };
  const land = line(project, 'residential', [
      { x: 100, y: 100 }, { x: 900, y: 100 }, { x: 900, y: 700 }, { x: 100, y: 700 },
    ]),
    road = line(project, 'street', [{ x: 100, y: 400 }, { x: 900, y: 400 }]);
  for (const scale of [2 ** 16 / 156543.033928, 2 ** 17 / 156543.033928]) {
    const svg = drawing(project, { scale, viewport: { x: 0, y: 0, w: 1000, h: 800 }, labels: false });
    assert.ok(svg.indexOf(`data-id="${land.id}"`) < svg.indexOf(`data-id="${road.id}"`), `road must paint above land at scale ${scale}`);
  }
});

test('dense bridge rendering stays linear and emits no per-crossing geometry', () => {
  const project = createProject();
  project.extensions.display = { ...project.extensions.display, lodEnabled: false, bridgeMinZoom: 0 };
  for (let index = 0; index < 60; index++) {
    const horizontal = line(project, 'street', [
        { x: 0, y: 10 + index * 10 },
        { x: 610, y: 10 + index * 10 },
      ]),
      vertical = line(project, 'service', [
        { x: 10 + index * 10, y: 0 },
        { x: 10 + index * 10, y: 610 },
      ]);
    setWholeStructure(horizontal, 'bridge');
    setWholeStructure(vertical, 'bridge');
  }
  const beforeHeap = process.memoryUsage().heapUsed;
  const started = performance.now();
  const svg = drawing(project, { scale: 1, labels: false });
  const elapsed = performance.now() - started;
  const heapMB = (process.memoryUsage().heapUsed - beforeHeap) / 1024 / 1024;
  console.log(
    'HEIGHT_LAYER_PERF',
    JSON.stringify({
      roads: 120,
      geometricCrossings: 3600,
      elapsedMs: Math.round(elapsed),
      heapMB: +heapMB.toFixed(2),
    }),
  );
  assert.doesNotMatch(svg, /<mask|<clipPath|structured-edge-|data-structure-overlays=/);
  // This suite runs many files in parallel; the bound catches a return to
  // polygon intersection work without treating scheduler contention as a
  // product regression. The isolated desktop benchmark records interaction
  // latency separately.
  assert.ok(elapsed < 1000, `height-only rendering took ${elapsed.toFixed(1)} ms`);
});
