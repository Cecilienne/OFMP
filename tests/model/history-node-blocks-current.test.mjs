import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import { HistoryCodec } from '../../src/editor/state/history-codec.js';
import { createProject } from '../../src/editor/model/model.js';

test('full node captures preserve in-place edits, extra fields, deletions and old snapshots', () => {
  const codec = new HistoryCodec(), p = createProject();
  for (let i = 0; i < 6000; i++) p.nodes['node-' + i] = { x: i * 1.23, y: -(i + 1) / 7 };
  const before = structuredClone(p.nodes), first = codec.capture(p);
  p.nodes['node-10'].x += 23;
  p.nodes['node-11'].note = { text: 'extra " field' };
  for (let i = 100; i < 900; i++) delete p.nodes['node-' + i];
  p.nodes.added = { x: 1, y: 2, height: 17 };
  const after = structuredClone(p.nodes), second = codec.capture(p);
  assert.deepEqual(codec.restore(first).nodes, before);
  assert.deepEqual(codec.restore(second).nodes, after);
  // A large-to-small map followed by an incremental capture must not revive
  // any old hashed buckets.
  p.nodes = { last: { x: 3, y: 7 } };
  const small = codec.capture(p);
  assert.deepEqual(codec.restore(small).nodes, p.nodes);
});

test('incremental node buckets match full captures, including removed and newly occupied buckets', () => {
  const codec = new HistoryCodec(), nodes = {};
  for (let i = 0; i < 5000; i++) nodes['node-' + i] = { x: i, y: i / 3 };
  const first = codec.compactNodes(nodes, 'map');
  const before = structuredClone(nodes);
  const changed = new Set(['node-1', 'node-2', 'new-node']);
  nodes['node-1'].x = 4; delete nodes['node-2']; nodes['new-node'] = { x: 3, y: 6, tag: 'retained' };
  const next = codec.compactNodes(nodes, 'map', changed);
  assert.deepEqual(codec.restoreNodes(first.__ofmp_node_blocks), before);
  assert.deepEqual(codec.restoreNodes(next.__ofmp_node_blocks), nodes);
  const full = codec.compactNodes(nodes, 'map');
  assert.deepEqual(codec.restoreNodes(full.__ofmp_node_blocks), nodes);
});
