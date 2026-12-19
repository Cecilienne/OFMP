import test from 'node:test';
import assert from 'node:assert/strict';
import { simplifyChain, simplifyRing } from '../../src/editor/geometry/simplify-kernel.js';
import { nodeWindow, updateNodeWindows } from '../../src/editor/geometry/node-window.js';
import { nativeEditorStats, nativeGeometryStats, nativeTemplateBoundaryScore, setNativeGeometryEnabled } from '../../src/geometry-native/index.mjs';
import { frontageRayDepth } from '../../src/editor/scatter/frontage-geometry.js';
import { simplifyPolylinePoints } from '../../src/editor/geometry/simplify-kernel.js';
import { selectionMarkup } from '../../src/editor/render/geometry-preview.js';
import { findSnap } from '../../src/editor/geometry/geometry.js';

test('local viewport invalidation rebuilds replaced chains before reading deleted nodes', () => {
  const p = { nodes: { a: { x: 0, y: 0 }, b: { x: 10, y: 0 }, c: { x: 20, y: 0 } } };
  const f = { id: 'rail', geometry: 'line', nodes: ['a', 'b', 'c'] };
  const original = nodeWindow(p, f);
  f.nodes = ['a', 'd', 'c']; p.nodes.d = { x: 10, y: 15 }; delete p.nodes.b;
  updateNodeWindows(p, ['b', 'd']);
  const current = nodeWindow(p, f);
  assert.notEqual(current, original);
  assert.equal(current.segments({ x: 9, y: 14, x2: 11, y2: 16 }).length, 2);
});

test('a dense selection only emits visible handles and real boundary segments', () => {
  const nodes = Object.fromEntries(Array.from({ length: 1500 }, (_, x) => ['n' + x, { x, y: 0 }]));
  nodes.a = { x: 1499, y: 100 };
  nodes.b = { x: 0, y: 100 };
  const project = { nodes }, feature = { id: 'sea', category: 'sea', geometry: 'polygon',
    nodes: [...Array.from({ length: 1500 }, (_, x) => 'n' + x), 'a', 'b'],
    extensions: { boundaryGaps: [['n502', 'n503']] } };
  const view = { x: 500, y: -1, w: 8, h: 2 };
  const markup = selectionMarkup(project, feature, new Set(['n502']), 20, view);
  assert.ok((markup.match(/data-node=/g) || []).length < 15);
  assert.match(markup, /data-node="n502".*fill="#277d61"/);
  assert.doesNotMatch(markup, /data-node="a"|data-node="b"|data-node="n100"/);
  assert.match(markup, /L502,0 M503,0/);
  assert.doesNotMatch(markup, / Z|100"/);
  assert.equal(selectionMarkup(project, feature, new Set(), 20, { x: 500, y: 20, w: 8, h: 2 }), '');
  const index = nodeWindow(project, feature);
  nodes.n502 = { x: 502, y: 0.4 };
  updateNodeWindows(project, ['n502']);
  assert.ok(index.visibleEdgeRuns({ x: 500, y: -1, x2: 510, y2: 1 }).flat().includes(nodes.n502));
});

test('viewport candidates give the same water node, edge and canvas snaps as the global index', () => {
  const project = { extent: { width: 300, height: 200 }, nodes: {
    a: { x: 40, y: 50 }, b: { x: 140, y: 50 }, c: { x: 140, y: 70 },
    d: { x: 140, y: 70 }, e: { x: 205, y: 80 }, f: { x: 210, y: 110 },
  } };
  const polygon = (id, nodes) => ({ id, category: 'sea', geometry: 'polygon', level: 0, nodes });
  const shore = polygon('shore', ['a', 'b', 'c']), lagoon = polygon('lagoon', ['d', 'e', 'f']);
  project.features = [shore, lagoon];
  const config = { source: shore, excludeNode: 'a', tolerance: 8 };
  for (const q of [{ x: 139, y: 69 }, { x: 128, y: 55 }, { x: 3, y: 100 }]) {
    assert.deepEqual(findSnap(project, q, { ...config, candidates: [lagoon, shore] }), findSnap(project, q, config));
  }
});

test('raw generated lines and closed outlines use the native simplifier without changing retained points', () => {
  const points = Array.from({ length: 700 }, (_, i) => ({ x: i, y: Math.sin(i / 28) * 7 }));
  const closed = [...points, ...points.slice().reverse().map(({x,y}) => ({x,y:y+10})), points[0]];
  const before = nativeGeometryStats.simplifications;
  for (const path of [points, closed]) {
    setNativeGeometryEnabled(false);
    const expected = simplifyPolylinePoints(path, 0.2);
    setNativeGeometryEnabled(true);
    assert.deepEqual(simplifyPolylinePoints(path, 0.2), expected);
  }
  assert.ok(nativeGeometryStats.simplifications > before);
});

test('native simplification preserves exact node choices, anchors, closure and strict tolerance',()=>{
  assert.equal(nativeGeometryStats.enabled,true,'compiled binary is required');
  let seed=7361;
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  const before=nativeGeometryStats.simplifications;
  for(let run=0;run<120;run++){
    const p={nodes:{}},ids=Array.from({length:128+run*7},(_,i)=>'n'+i);
    ids.forEach((id,i)=>{p.nodes[id]={x:i*.3+(run%3===0?random():0),y:Math.sin(i*.03)*20+(run%2?random():0)};});
    if(run%4===0)ids.push(ids[0]);
    const protectedIds=new Set(ids.filter((_,i)=>i%53===0)), tolerance=[0,.05,.5,2,30][run%5];
    setNativeGeometryEnabled(false);
    const expected=simplifyChain(p,ids,tolerance,protectedIds),ring=simplifyRing(p,ids,tolerance,protectedIds);
    setNativeGeometryEnabled(true);
    assert.deepEqual(simplifyChain(p,ids,tolerance,protectedIds),expected);
    assert.deepEqual(simplifyRing(p,ids,tolerance,protectedIds),ring);
  }
  const p={nodes:{}},ids=Array.from({length:256},(_,i)=>'a'+i);
  ids.forEach((id,i)=>{p.nodes[id]={x:i,y:i===127?1:0};});
  assert.deepEqual(simplifyChain(p,ids,1),[ids[0],ids.at(-1)]);
  assert.ok(simplifyChain(p,ids,1-Number.EPSILON).includes(ids[127]));
  ids.forEach(id=>{p.nodes[id]={x:1,y:1};});
  assert.deepEqual(simplifyChain(p,ids,0),[ids[0],ids.at(-1)]);
  assert.ok(nativeGeometryStats.simplifications>before);
});

test('native viewport queries preserve ring/edge order and refresh moved endpoints',()=>{
  const p={nodes:{}},ids=Array.from({length:1300},(_,i)=>'n'+i);
  ids.forEach((id,i)=>{p.nodes[id]={x:i*.5,y:Math.sin(i*.1)*60};});
  const f={id:'path',nodes:ids.slice(0,1000),holes:[ids.slice(1000)],geometry:'polygon'},index=nodeWindow(p,f);
  const before=nativeGeometryStats.indexQueries;
  for(let i=0;i<80;i++){
    const box={x:i*7-10,y:-20,x2:i*7+45,y2:20};
    setNativeGeometryEnabled(false);const expected=index.segments(box);
    setNativeGeometryEnabled(true);assert.deepEqual(index.segments(box),expected);
  }
  p.nodes.n520={x:5,y:0};updateNodeWindows(p,['n520']);
  const box={x:0,y:-1,x2:10,y2:1};
  setNativeGeometryEnabled(false);const expected=index.segments(box);
  setNativeGeometryEnabled(true);assert.deepEqual(index.segments(box),expected);
  assert.ok(index.segments(box).some(e=>e.a===p.nodes.n520||e.b===p.nodes.n520));
  assert.ok(nativeGeometryStats.indexQueries>before);
});

test('native template scoring recognizes the same footprint from a different starting vertex', () => {
  const ring = [[0, 0], [3, 0], [7, 0], [10, 0], [10, 10], [7, 10], [3, 10], [0, 10]].map(([x, y]) => ({ x, y }));
  const shiftedStart = ring.slice(3).concat(ring.slice(0, 3));
  assert.equal(nativeTemplateBoundaryScore(ring, shiftedStart, ring, shiftedStart, 10), 0);
  const displaced = shiftedStart.map(({ x, y }) => ({ x: x + 2, y: y + 1 }));
  assert.ok(nativeTemplateBoundaryScore(displaced, ring, displaced, ring, 10) > 0);
});

test('native nearest segments preserve rings, editing gaps and closed-edge updates', () => {
  const p = { nodes: {} };
  const makeRing = (prefix, count, radius) => Array.from({ length: count }, (_, i) => {
    const id = prefix + i, angle = i * 2 * Math.PI / count;
    p.nodes[id] = { x: radius * Math.cos(angle), y: radius * Math.sin(angle) };
    return id;
  });
  const f = { id: 'path', geometry: 'polygon', nodes: makeRing('n', 1200, 120), holes: [makeRing('h', 600, 25)] };
  const before = { ...nativeEditorStats };
  for (const edit of [() => {}, () => {
    p.nodes.n0.x = 165;
    updateNodeWindows(p, ['n0']);
  }, () => { f.openPath = true; }, () => {
    f.extensions = { boundaryGaps: [['n0', 'n1']] };
  }]) {
    edit();
    const window = nodeWindow(p, f);
    for (let i = 0; i < 64; i++) {
      const point = { x: 7 * i - 155, y: Math.sin(i) * 91 };
      setNativeGeometryEnabled(false);
      const nearest = window.nearestSegment(point);
      setNativeGeometryEnabled(true);
      assert.deepEqual(window.nearestSegment(point), nearest);
    }
  }
  assert.ok(nativeEditorStats.nearest > before.nearest);
});

test('native frontage depth agrees with the fallback across a courtyard and its corners', () => {
  const xy = ring => ring.map(([x, y]) => ({ x, y }));
  const rings = [xy([[0, 0], [3, 0], [7, 0], [10, 0], [10, 10], [7, 10], [3, 10], [0, 10]]),
    xy([[3, 3], [7, 3], [7, 7], [3, 7]])];
  const face = { a: rings[0][0], b: rings[0][3], nx: 0, ny: 1 };
  const depths = () => [0.1, 0.3, 0.5, 0.7, 0.9].map(along => frontageRayDepth(rings, face, along));
  setNativeGeometryEnabled(false);
  const expected = depths();
  setNativeGeometryEnabled(true);
  assert.deepEqual(expected, [10, 3, 3, 3, 10]);
  assert.deepEqual(depths(), expected);
});
