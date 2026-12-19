import test from 'node:test';
import assert from 'node:assert/strict';
import {PlanetVectorClient} from '../../src/planet/vector-client.js';

test('style-only worker updates do not clone the unchanged atlas index',async()=>{
  const Original=globalThis.Worker;
  class FakeWorker {
    constructor(){this.packets=[];queueMicrotask(()=>this.onmessage({data:{boot:true}}));}
    postMessage(packet){this.packets.push(structuredClone(packet));queueMicrotask(()=>this.onmessage({data:{id:packet.id,ready:true}}));}
    terminate(){}
  }
  globalThis.Worker=FakeWorker;
  const client=new PlanetVectorClient();
  try {
    const atlas={nodes:{n:[1,2]},features:{f:{id:'f',geometry:'point',nodes:['n']}},references:{},tiles:{'1:2':['f']},fineTiles:{'4:5':['f']},wide:[],wideFine:[],fineLevel:12,geometryRevision:1};
    const project={id:'p',styles:{},extensions:{planetAtlas:atlas,planet:{},display:{}}};
    await client.sync(project,'first');assert.ok(client.worker.packets[0].index);
    project.styles={f:{color:'#ff0000'}};
    await client.sync(project,'style');
    const packet=client.worker.packets[1];
    assert.equal(packet.index,undefined,'unchanged topology should not be copied to the worker');
    assert.deepEqual(packet.features,{});assert.deepEqual(packet.nodes,{});
    atlas.nodes.n=[3,4];atlas.features.f={...atlas.features.f,name:'changed'};atlas.geometryRevision++;
    await client.sync(project,'geometry');
    assert.ok(client.worker.packets[2].index);
    assert.deepEqual(client.worker.packets[2].nodes.n,[3,4]);
  } finally {client.dispose();globalThis.Worker=Original;}
});

test('neighboring render windows share transferred records without including outside features', () => {
  const client = Object.create(PlanetVectorClient.prototype);
  const a = { id: 'a', nodes: ['a'] }, b = { id: 'b', nodes: ['b'] }, c = { id: 'c', nodes: ['c'] };
  const nodes = { a: [1, 1], b: [2, 2], c: [3, 3] };
  const window = features => ({ extensions: { planetAtlas: {
    features: Object.fromEntries(features.map(f => [f.id, f])),
    nodes: Object.fromEntries(features.map(f => [f.id, nodes[f.id]])),
    nodeUse: { a: 1, b: 1, c: 1 }, nativeNodes: {},
  } } });
  const first = client.windowPacket(window([a, b]), 'state');
  const second = client.windowPacket(window([b, c]), 'state');
  assert.equal(second.poolVersion, first.poolVersion);
  assert.deepEqual(second.candidateIds, ['b', 'c']);
  assert.deepEqual(Object.keys(second.window.extensions.planetAtlas.features), ['c']);
  assert.deepEqual(Object.keys(second.window.extensions.planetAtlas.nodes), ['c']);
  const afterEdit = client.windowPacket(window([b, c]), 'edited');
  assert.notEqual(afterEdit.poolVersion, first.poolVersion);
  assert.deepEqual(Object.keys(afterEdit.window.extensions.planetAtlas.features), ['b', 'c']);
});
