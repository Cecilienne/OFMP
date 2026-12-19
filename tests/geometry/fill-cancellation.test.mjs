import test from 'node:test';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
import assert from 'node:assert/strict';
import { FillClient } from '../../src/editor/fill/client.js';
import { createProject } from '../../src/editor/model/model.js';
function useWorker(t, Calculator) {
  const before = globalThis.Worker;
  globalThis.Worker = Calculator;
  t.after(() => {
    if (before === undefined) delete globalThis.Worker;
    else globalThis.Worker = before;
  });
}

test('preview cancellation releases the calculator and the next request sends a fresh snapshot', async (t) => {
  const instances = [];
  class Calculator {
    constructor() {
      instances.push(this);
      this.messages = [];
      this.terminated = false;
    }
    postMessage(m) {
      this.messages.push(m);
    }
    terminate() {
      this.terminated = true;
    }
  }
  useWorker(t, Calculator);
  const client = new FillClient(),
    project = createProject();
  const old = client.request(project, 1, { previewOnly: true, point: { x: 10, y: 10 } });
  const cancelled = assert.rejects(old, /关闭/);
  assert.equal(client.cancelPreview(), true);
  await cancelled;
  assert.ok(instances[0].terminated);
  const latest = client.request(project, 1, { previewOnly: true, point: { x: 20, y: 20 } });
  assert.ok(instances[1].messages[0].snapshot, 'replacement worker lacks its map geometry');
  instances[1].onmessage({ data: { id: instances[1].messages[0].id, result: { area: 42 } } });
  assert.deepEqual(await latest, { area: 42 });
  assert.equal(client.cancelPreview(), false, 'an idle worker should retain its completed geometry cache');
  client.close();
});

test('pointer cancellation cannot terminate a generation already requested by a click', async (t) => {
  let worker;
  class Calculator {
    constructor() {
      worker = this;
    }
    postMessage(m) {
      this.message = m;
    }
    terminate() {
      this.terminated = true;
    }
  }
  useWorker(t, Calculator);
  const client = new FillClient(),
    result = client.request(createProject(), 1, { previewOnly: false, point: { x: 10, y: 10 } });
  assert.equal(client.cancelPreview(), false);
  assert.ok(!worker.terminated);
  worker.onmessage({ data: { id: worker.message.id, result: { buildings: [] } } });
  assert.deepEqual(await result, { buildings: [] });
  client.close();
});

test('late errors from an interrupted calculator cannot close its replacement', async (t) => {
  const instances = [];
  class Calculator {
    constructor() {
      instances.push(this);
    }
    postMessage(m) {
      this.message = m;
    }
    terminate() {
      this.terminated = true;
    }
  }
  useWorker(t, Calculator);
  const client = new FillClient(),
    project = createProject(),
    first = client.request(project, 1, { previewOnly: true });
  const cancelled = assert.rejects(first);
  client.cancelPreview();
  await cancelled;
  const second = client.request(project, 1, { previewOnly: true }).catch((error) => ({ error: error.message }));
  instances[0].onerror({ message: 'late error from the terminated task' });
  instances[1].onmessage({ data: { id: instances[1].message.id, result: { area: 100 } } });
  assert.deepEqual(await second, { area: 100 }, 'old task cancelled the latest calculation');
  client.close();
});
