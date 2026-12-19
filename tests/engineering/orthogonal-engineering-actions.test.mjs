import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { settings } from "../../src/editor/state/settings.js";
import { createProject, addFeature, validateProject } from "../../src/editor/model/model.js";
import * as bindings from "../../src/editor/input/bindings.js";
import * as connections from "../../src/editor/geometry/connect-paths.js";
import * as engineering from "../../src/editor/ui/engineering-tool.js";
const p = (x,y) => ({x,y});

test('new tool defaults and configurable engineering keys', () => {
  const s = settings(createProject()).shortcuts;
  assert.equal(s.connector, 'l'); assert.equal(s.joinRoad, 'k');
  assert.equal(s.orthogonal, 'd');
  for (const [i,name] of ['Line','Circle','Arc','Trim','Box'].entries())
    assert.equal(s['engineering'+name], 'f'+(i+1));
  assert.equal(s.engineeringSpiral, 'y');
  const project=createProject();project.extensions.display={shortcuts:{connector:'ctrl+k',engineeringLine:'f8'}};
  assert.equal(settings(project).shortcuts.connector,'ctrl+k');
  assert.equal(settings(project).shortcuts.engineeringLine,'f8');
});

test('all new bindings are exposed in shared shortcut settings', async () => {
  const {shortcutSettingFields}=await import("../../src/editor/ui/project-settings.js");
  const fields=shortcutSettingFields(createProject());
  for(const name of ['orthogonal','engineeringLine','engineeringCircle','engineeringArc',
    'engineeringTrim','engineeringBox','engineeringSpiral'])
    assert.ok(fields.some(f=>f.id==='key_'+name && f.shortcut));
});

test('orthogonal snap preserves the first direction, closes rectangles and uses historical guide intersections', () => {
  const snap=bindings.orthogonalSnap;
  const nodes=[p(0,0),p(100,0),p(100,70)];
  assert.deepEqual(snap(nodes,p(2,73),6),p(0,70));
  assert.deepEqual(snap([...nodes,p(0,70)],p(3,2),6),p(0,0));
  const rotated=snap([p(0,0),p(50,50)],p(24,77),2);
  assert.ok(Math.hypot(rotated.x-23.5,rotated.y-76.5)<1e-10);
  const many=[p(0,0),p(100,0),p(100,50),p(40,50),p(40,100)];
  assert.deepEqual(snap(many,p(102,98),4),p(100,100));
  assert.deepEqual(snap([p(0,0)],p(21,39),4),p(21,39));
  assert.deepEqual(snap([p(0,0),p(0,0),p(100,0)],p(102,35),4),p(100,35));
});

test('clicked support segments outrank unrelated supports, retaining ordinary candidate order within a pair', async () => {
  const {compareEngineeringCandidates}=await import("../../src/editor/geometry/engineering-connector.js");
  const other={kind:'single',clickedSupportCount:0,score:1};
  const clicked={kind:'double',clickedSupportCount:2,score:100};
  const one={kind:'composite',clickedSupportCount:1,score:20};
  assert.deepEqual([other,one,clicked].sort(compareEngineeringCandidates),[clicked,one,other]);
});

test('two separated paths connect their nearest endpoints without losing first metadata', () => {
  const project=createProject();
  const a=addFeature(project,'street',[p(0,0),p(10,0)]), b=addFeature(project,'street',[p(30,0),p(20,0)]);
  a.name='主路';
  const joined=connections.connectSelectedPaths(project,[a,b]);
  assert.equal(joined[0].name,'主路');
  assert.deepEqual(joined[0].nodes.map(id=>project.nodes[id]),[p(0,0),p(10,0),p(20,0),p(30,0)]);
  assert.equal(project.features.length,1);validateProject(project);
});

test('multiple paths connect all chains and ignore isolated paths; ambiguous junctions remain untouched', () => {
  const project=createProject();
  const make=(a,b)=>addFeature(project,'street',[a,b]);
  const middle=make(p(10,0),p(20,0)), left=make(p(0,0),p(10,0)), right=make(p(30,0),p(20,0));
  const isolated=make(p(80,0),p(90,0));
  const result=connections.connectSelectedPaths(project,[middle,isolated,right,left]);
  assert.equal(result.length,1);assert.equal(project.features.length,2);
  assert.equal(result[0].nodes.length,4);assert.ok(project.features.includes(isolated));
  validateProject(project);
  const junction=createProject();const f=[p(10,0),p(0,10),p(-10,0)].map(q=>addFeature(junction,'street',[p(0,0),q]));
  assert.throws(()=>connections.connectSelectedPaths(junction,f),/端点|连接/);
  assert.equal(junction.features.length,3);
});

test('closed chains form a single loop and disconnected chains stay separate', () => {
  const project=createProject();
  const make=(a,b)=>addFeature(project,'street',[a,b]);
  const loop=[make(p(0,0),p(10,0)),make(p(10,10),p(10,0)),make(p(0,0),p(10,10))];
  const chain=[make(p(100,0),p(110,0)),make(p(110,0),p(120,0))];
  const result=connections.connectSelectedPaths(project,[...loop,...chain]);
  assert.equal(result.length,2);assert.equal(project.features.length,2);
  const closed=result.find(f=>f.nodes.length===4);assert.equal(closed.nodes[0],closed.nodes.at(-1));validateProject(project);
});

test('two paths sharing both ends form a topologically closed loop', () => {
  const project=createProject();
  const a=addFeature(project,'street',[p(0,0),p(10,10),p(20,0)]);
  const b=addFeature(project,'street',[p(0,0),p(10,-10),p(20,0)]);
  const [joined]=connections.connectSelectedPaths(project,[a,b]);
  assert.equal(joined.nodes[0],joined.nodes.at(-1));
});

test('orthogonal historical lines choose the closest original ordinate without drifting through neighbours', () => {
  const nodes=[p(0,0),p(100,0),p(6,40),p(8,40),p(12,40),p(100,100)];
  assert.deepEqual(bindings.orthogonalSnap(nodes,p(5,101),4),p(6,100));
});
test('orthogonal snap can use an explicitly selected guide direction', () => {
  const guide={a:p(20,20),b:p(80,60)};
  const result=bindings.orthogonalSnap([],p(100,40),0,guide);
  const dx=guide.b.x-guide.a.x,dy=guide.b.y-guide.a.y;
  assert.ok(Math.abs((result.x-guide.a.x)*dy-(result.y-guide.a.y)*dx)<1e-9);
});

test('engineering removes redundant terminal overlap before simplification, without truncating distant collinear paths', () => {
  const project=createProject();
  const target=addFeature(project,'street',[p(-10,0),p(10,0)]);
  const trim=engineering.trimEngineeringTerminalOverlap;
  const route=[p(0,0),p(10,0),p(20,10),p(30,10)];
  assert.deepEqual(trim(project,route,()=>[target]),route.slice(1));
  assert.deepEqual(trim(project,[p(100,0),p(110,0),p(120,10)],()=>[target]),[p(100,0),p(110,0),p(120,10)]);
  assert.deepEqual(trim(project,[p(0,0),p(10,0)],()=>[target]),[p(0,0),p(10,0)]);
  const end=addFeature(project,'street',[p(20,10),p(40,10)]);
  assert.deepEqual(trim(project,route,()=>[target,end]),route.slice(1,-1));
});
