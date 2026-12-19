import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { addFeature, createProject, validateProject } from "../../src/editor/model/model.js";
import { deriveSmartProject } from "../../src/smart-roads/model/derived-project.js";
import { detachRoadPart } from "../../src/smart-roads/model/detach-part.js";
import { disconnectSmartRoadAt, mergeSmartRoadsAtNodes, connectSmartRoadCrossings } from "../../src/smart-roads/model/smart-topology.js";
import { appendContinuation } from "../../src/smart-roads/model/continuation.js";
import { continuationPreviewProject } from "../../src/smart-roads/ui/drawing-preview.js";
import { insertAt } from "../../src/editor/geometry/geometry.js";
import { connectPaths } from "../../src/editor/geometry/connect-paths.js";
import { moveNodes, deleteNodes } from "../../src/editor/geometry/node-edit.js";
import { reverseSmartMember } from "../../src/smart-roads/model/member-reflow.js";
import { reflowSmartRoadMembers } from "../../src/smart-roads/model/member-reflow.js";
import { smoothPreview, applySmoothing } from "../../src/editor/geometry/smooth-line.js";
import { simplifyPreview, applySimplification } from "../../src/editor/geometry/simplify.js";
import { crossSection } from "../../src/smart-roads/geometry/cross-section.js";
import { manualIntervals } from "../../src/smart-roads/model/manual-sections.js";
import { offsetPath } from "../../src/smart-roads/geometry/offset-path.js";

globalThis.crypto ??= webcrypto;
const coords = (p, f) => f.nodes.map(id => ({ ...p.nodes[id] }));
const saved = (p, f) => ({ id: f.id, nodes: f.nodes.map(id => ({ id, ...p.nodes[id] })) });
const members = (p, source) => p.features.filter(f => f.extensions?.smartPart?.parent === source.id);
const same = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) < 1e-6;
function fixture() {
  const p = createProject(), source = addFeature(p, 'primary', [
    { x: 0, y: 0 }, { x: 100, y: 0 }, { x: 200, y: 35 }, { x: 300, y: -15 },
    { x: 400, y: 20 }, { x: 500, y: 0 }, { x: 600, y: 0 },
  ], { extensions: { smartRoad: { enabled: true, mode: 'divided',
    forwardWidth: 8, backwardWidth: 10, medianWidth: 3, sideLeft: false, sideRight: false } } });
  const scene = deriveSmartProject(p);
  for (const band of ['forward', 'backward']) detachRoadPart(p, scene,
    scene.features.find(f => f.extensions?.smartPart?.parent === source.id && f.extensions.smartPart.band === band));
  return { p, source };
}
function coverage(p, source, band) {
  const parts = members(p, source).filter(f => f.extensions.smartPart.band === band)
    .map(f => f.extensions.smartPart).sort((a, b) => a.sourceFrom - b.sourceFrom);
  assert.ok(parts.length, 'band must have real members');
  assert.ok(Math.abs(parts[0].sourceFrom) < 1e-6);
  assert.ok(Math.abs(parts.at(-1).sourceTo - 1) < 1e-6);
  for (let i = 1; i < parts.length; i++) assert.ok(
    Math.abs(parts[i].sourceFrom - parts[i - 1].sourceTo) < 1e-6,
    'member pieces cover each source interval once, with neither overlaps nor holes');
  const scene = deriveSmartProject(p);
  assert.equal(scene.features.filter(f => f.extensions?.smartPart?.parent === source.id &&
    f.extensions.smartPart.band === band && !f.extensions.smartPart.materialized).length, 0,
  'no replacement band may appear over the saved split pieces');
}
function inheritedGeometry(p, source) {
  for(const child of members(p,source)) {
    const band=crossSection(p,source,source.style.widthM).find(b=>b.id===child.extensions.smartPart.band);
    const full=offsetPath(coords(p,source),band.offset);
    const distance=q=>Math.min(...full.slice(1).map((b,i)=>{
      const a=full[i],dx=b.x-a.x,dy=b.y-a.y,t=Math.max(0,Math.min(1,((q.x-a.x)*dx+(q.y-a.y)*dy)/(dx*dx+dy*dy)));
      return Math.hypot(q.x-a.x-t*dx,q.y-a.y-t*dy);
    }));
    for(const q of coords(p,child))assert.ok(distance(q)<1e-5,'inherited split pieces follow the continuous source offset');
  }
}
function continueCheck(p, source, atStart) {
  for(const child of members(p,source)) {
    const id=child.nodes[Math.floor(child.nodes.length/2)], point={...p.nodes[id]}, ranges=manualIntervals(p,child);
    const [movedId]=moveNodes(p,child,[id],{x:9,y:-7});
    moveNodes(p,child,[movedId],{x:-9,y:7});
    assert.ok(same(p.nodes[movedId],point));
    assert.deepEqual(manualIntervals(p,child),ranges,'move away and back cannot leave an edited interval');
  }
  const before = members(p, source).map(f => saved(p, f)), sourceBefore = saved(p, source);
  const end = p.nodes[source.nodes[atStart ? 0 : source.nodes.length - 1]], sign = atStart ? -1 : 1;
  const points = [{ ...end }, { x: end.x + sign * 90, y: end.y + 40 },
    { x: end.x + sign * 180, y: end.y + 15 }, { x: end.x + sign * 280, y: end.y + 15 }];
  const preview = continuationPreviewProject(p, source, source.category, points, atStart);
  appendContinuation(p, source, points, atStart);
  for (const old of [sourceBefore, ...before]) {
    const f = p.features.find(f => f.id === old.id);
    assert.deepEqual(f.nodes.filter(id => old.nodes.some(n => n.id === id)), old.nodes.map(n => n.id));
    for (const {id,...attributes} of old.nodes) assert.deepEqual(p.nodes[id], attributes, 'old nodes are immutable during continuation');
    assert.deepEqual(coords(preview, preview.features.find(item => item.id === old.id)), coords(p, f), 'preview equals commit');
  }
  const bandList = crossSection(p, source, source.style.widthM);
  const sourceAdded = source.nodes.length - sourceBefore.nodes.length;
  for (const band of bandList.filter(b => ['forward', 'backward'].includes(b.id))) {
    const expected = offsetPath(coords(p, source), band.offset, { withSourceIndex: true })
      .filter(q => atStart ? q.sourceIndex < sourceAdded : q.sourceIndex >= sourceBefore.nodes.length);
    const all = members(p, source).filter(f => f.extensions.smartPart.band === band.id);
    for (const point of expected) assert.ok(all.some(f => coords(p, f).some(q => same(q, point))),
      `new ${band.id} section must exist after a connected or split member, ${JSON.stringify(point)}`);
    // Finding the expected vertices somewhere in the family is insufficient:
    // they must form adjacent real segments in one saved path, in source order.
    for (let i = 1; i < expected.length; i++) {
      const a = expected[i - 1], b = expected[i];
      if (b.sourceIndex !== a.sourceIndex + 1) continue;
      const child = all.find(f => {
        const points = coords(p, f), ia = points.findIndex(q => same(q, a)), ib = points.findIndex(q => same(q, b));
        return ia >= 0 && ib >= 0 && Math.abs(ia - ib) === 1;
      });
      assert.ok(child, 'new offset vertices must form an actual adjacent segment, not a scrambled path');
      const points = coords(p, child), aa = points.find(q => same(q, a)), bb = points.find(q => same(q, b));
      const start = p.nodes[source.nodes[a.sourceIndex]], end = p.nodes[source.nodes[b.sourceIndex]];
      const dx = end.x - start.x, dy = end.y - start.y, length = Math.hypot(dx, dy);
      const ex = bb.x - aa.x, ey = bb.y - aa.y;
      assert.ok(Math.abs(dx * ey - dy * ex) / (length * Math.hypot(ex, ey)) < 1e-6,
        'actual new member segment must be parallel to its source segment');
      assert.ok(Math.abs(Math.abs((dx * (aa.y - start.y) - dy * (aa.x - start.x)) / length)
        - Math.abs(band.offset)) < 1e-6, 'actual line-to-line distance must equal the cross-section offset');
    }
    coverage(p, source, band.id);
  }
  validateProject(p);
}
test('splitting through a hand-inserted moved vertex retains that local edit during source reflow',()=>{
  const {p,source}=fixture(), child=members(p,source)[0];
  const a=p.nodes[child.nodes[2]],b=p.nodes[child.nodes[3]];
  const node=insertAt(p,child,{x:(a.x+b.x)/2,y:(a.y+b.y)/2});
  moveNodes(p,child,[node],{x:0,y:35});
  const halves=disconnectSmartRoadAt(p,child,node);
  const endpoints=halves.map(f=>f.nodes[f===child?f.nodes.length-1:0]);
  const old=endpoints.map(id=>({...p.nodes[id]}));
  moveNodes(p,source,[source.nodes[2]],{x:0,y:15});reflowSmartRoadMembers(p,source);
  endpoints.forEach((id,i)=>assert.deepEqual(p.nodes[id],old[i],'split does not turn a local edit into inherited geometry'));
});
for (const band of ['forward', 'backward']) for (const atStart of [false, true]) {
  test(`split ${band}, sharp extension ${atStart} cannot double back at the old endpoint`, () => {
    const { p, source } = fixture(), member = members(p, source).find(f => f.extensions.smartPart.band === band);
    disconnectSmartRoadAt(p, member, member.nodes[3]);
    const oldIds = new Set(p.features.flatMap(f => f.nodes)), oldEnd = p.nodes[source.nodes[atStart ? 0 : source.nodes.length - 1]];
    const direction = { x: atStart ? -100 : 100, y: 100 };
    appendContinuation(p, source, [{ ...oldEnd }, { x: oldEnd.x + direction.x, y: oldEnd.y + direction.y },
      { x: oldEnd.x + direction.x * 2, y: oldEnd.y + direction.y * 2 }], atStart);
    for (const child of members(p, source)) {
      const added = child.nodes.filter(id => !oldIds.has(id));
      if (!added.length) continue;
      const old = child.nodes.filter(id => oldIds.has(id));
      const nearStart = !oldIds.has(child.nodes[0]);
      const seam = p.nodes[nearStart ? old[0] : old.at(-1)], next = p.nodes[nearStart ? added.at(-1) : added[0]];
      assert.ok((next.x - seam.x) * direction.x + (next.y - seam.y) * direction.y >= -1e-7,
        'first extension segment cannot run backward before following the outgoing offset');
    }
  });
}
for (const band of ['forward', 'backward']) for (const splitIndex of [2, 4]) for (const atStart of [false, true]) {
  test(`split member ${band}/${splitIndex} then continue ${atStart}, insert, smooth, simplify, continue other end`, () => {
    const { p, source } = fixture(), member = members(p, source).find(f => f.extensions.smartPart.band === band);
    const pieces = disconnectSmartRoadAt(p, member, member.nodes[splitIndex]);
    assert.equal(pieces.length, 2);
    coverage(p, source, band);
    continueCheck(p, source, atStart);
    const a = p.nodes[source.nodes[1]], b = p.nodes[source.nodes[2]];
    insertAt(p, source, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    assert.equal(members(p, source).filter(f => f.extensions.smartPart.band === band).length, 2);
    coverage(p, source, band);
    inheritedGeometry(p,source);
    applySmoothing(p, smoothPreview(p, [source.id], 5));
    applySimplification(p, simplifyPreview(p, [source.id], 4));
    inheritedGeometry(p,source);
    continueCheck(p, source, !atStart);
  });
}
for (const splitIndex of [2, 4]) {
  test(`split centreline ${splitIndex} creates independent families editable from both ends`, () => {
    const { p, source } = fixture();
    const [left, right] = disconnectSmartRoadAt(p, source, source.nodes[splitIndex]);
    assert.equal(p.features.filter(f => f.extensions?.smartRoad?.enabled).length, 2);
    for (const own of [left, right]) {
      const other = own === left ? right : left;
      for (const band of ['forward', 'backward']) coverage(p, own, band);
      const untouched = [other, ...members(p, other)].map(f => saved(p, f));
      for (const start of [false, true]) continueCheck(p, own, start);
      moveNodes(p, own, [own.nodes[2]], { x: 0, y: 7 });
      reflowSmartRoadMembers(p, own);
      applySmoothing(p, smoothPreview(p, [own.id], 5));
      applySimplification(p, simplifyPreview(p, [own.id], 3));
      for (const old of untouched) assert.deepEqual(saved(p, p.features.find(f => f.id === old.id)), old,
        'editing one smart road cannot move, extend, or remove the other family');
      for (const start of [true, false]) continueCheck(p, own, start);
    }
  });
}
for (const reverse of [false,true]) for (const centreCut of [2,4]) test(`member split then centreline split ${reverse}/${centreCut}`,()=>{
  const {p,source}=fixture(), child=members(p,source)[0];
  if(reverse){child.nodes.reverse();reverseSmartMember(child);}
  disconnectSmartRoadAt(p,child,child.nodes[3]);
  const families=disconnectSmartRoadAt(p,source,source.nodes[centreCut]);
  for(const own of families) {
    for(const band of ['forward','backward'])coverage(p,own,band);
    for(const atStart of [false,true])continueCheck(p,own,atStart);
  }
});
for (const band of ['forward', 'backward']) for (const joinStart of [false, true]) for (const reverseOrder of [false, true]) {
  test(`join ${band}/${joinStart}/${reverseOrder} then extend opposite end through centreline edits`, () => {
    const { p, source } = fixture(), member = members(p, source).find(f => f.extensions.smartPart.band === band);
    const node = member.nodes[joinStart ? 0 : member.nodes.length - 1], q = p.nodes[node];
    const other = addFeature(p, member.category, [{ ...q }, { x: q.x + (joinStart ? -100 : 100), y: q.y + 30 }]);
    if (reverseOrder) connectPaths(p, other, member, other.nodes[0], node);
    else connectPaths(p, member, other, node, other.nodes[0]);
    continueCheck(p, source, !joinStart);
    const a = p.nodes[source.nodes[2]], b = p.nodes[source.nodes[3]];
    insertAt(p, source, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    applySmoothing(p, smoothPreview(p, [source.id], 5));
    applySimplification(p, simplifyPreview(p, [source.id], 4));
    continueCheck(p, source, !joinStart);
  });
}
for(const operation of ['insert','delete','move','smooth'])for(const start of [false,true])
test(`independent split family: ${operation} member, join, source edits and repeated opposite-end continuation ${start}`,()=>{
  const {p,source}=fixture(), [own,otherFamily]=disconnectSmartRoadAt(p,source,source.nodes[3]);
  const untouched=[otherFamily,...members(p,otherFamily)].map(f=>saved(p,f));
  let child=members(p,own).find(f=>f.extensions.smartPart.band==='forward');
  const node=child.nodes[1];
  if(operation==='move')moveNodes(p,child,[node],{x:5,y:20});
  if(operation==='delete')deleteNodes(p,child,[node]);
  if(operation==='insert'){
    const a=p.nodes[child.nodes[0]],b=p.nodes[node];
    const id=insertAt(p,child,{x:(a.x+b.x)/2,y:(a.y+b.y)/2});moveNodes(p,child,[id],{x:0,y:18});
  }
  if(operation==='smooth')applySmoothing(p,smoothPreview(p,[child.id],4));
  const endpoint=child.nodes[start?0:child.nodes.length-1],q=p.nodes[endpoint];
  const other=addFeature(p,child.category,[{...q},{x:q.x+(start?-75:75),y:q.y-30}]);
  child=connectPaths(p,child,other,endpoint,other.nodes[0]);
  for(let round=0;round<2;round++){
    continueCheck(p,own,!start);
    applySmoothing(p,smoothPreview(p,[own.id],4));
    applySimplification(p,simplifyPreview(p,[own.id],3));
  }
  for(const old of untouched)assert.deepEqual(saved(p,p.features.find(f=>f.id===old.id)),old);
});
for(const start of [false,true])for(const reverseOrder of [false,true])
test(`split family source joins ordinary road ${start}/${reverseOrder} and remains independent`,()=>{
  const {p,source}=fixture(),[left,right]=disconnectSmartRoadAt(p,source,source.nodes[3]);
  const own=start?left:right,otherFamily=start?right:left;
  const endpoint=own.nodes[start?0:own.nodes.length-1],q=p.nodes[endpoint];
  const plain=addFeature(p,own.category,[{...q},{x:q.x+(start?-100:100),y:q.y-40}]);
  const joined=reverseOrder?mergeSmartRoadsAtNodes(p,plain,own,plain.nodes[0],endpoint)
    :mergeSmartRoadsAtNodes(p,own,plain,endpoint,plain.nodes[0]);
  // The production topology pass materialises the newly joined interval.
  connectSmartRoadCrossings(p,joined);
  // Ordinary intersections can insert shared crossing nodes. Independence
  // applies to the subsequent family edits, after that topology transaction.
  const untouched=[otherFamily,...members(p,otherFamily)].map(f=>saved(p,f));
  for(const atStart of [false,true])continueCheck(p,joined,atStart);
  applySmoothing(p,smoothPreview(p,[joined.id],4));
  applySimplification(p,simplifyPreview(p,[joined.id],3));
  for(const old of untouched)assert.deepEqual(saved(p,p.features.find(f=>f.id===old.id)),old);
});
for(const edited of [false,true])test(`automatic crossing node moved away and back preserves manual intervals ${edited}`,()=>{
  const {p,source}=fixture(),child=members(p,source)[0];
  if(edited)moveNodes(p,child,[child.nodes[2]],{x:5,y:18});
  p.defaults[child.category]={smartRoadEnabled:false};
  addFeature(p,child.category,[{x:250,y:-100},{x:250,y:100}]);
  connectSmartRoadCrossings(p,source);
  const id=child.nodes.find(id=>p.nodes[id].generatedBy==='road-crossing');
  assert.ok(id,'test must exercise a real automatically inserted intersection');
  const before=manualIntervals(p,child),point={...p.nodes[id]};
  const [moved]=moveNodes(p,child,[id],{x:5,y:10});
  if(!edited)assert.ok(manualIntervals(p,child).length>before.length,'moving the crossing must be a real local edit');
  moveNodes(p,child,[moved],{x:-5,y:-10});
  assert.ok(same(p.nodes[moved],point));
  assert.deepEqual(manualIntervals(p,child),before);
  for(const atStart of [false,true])continueCheck(p,source,atStart);
});
