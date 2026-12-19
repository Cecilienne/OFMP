const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createWindowsSpaceRouter, installWindowsSpaceShortcuts } = require('../../electron/keyboard-routing.cjs');

function fixture() {
  const events = [];
  const router = createWindowsSpaceRouter(batch => events.push(...batch));
  const input = (type, modifiers, key = ' ') => {
    let prevented = false;
    router.handle({ preventDefault() { prevented = true; } }, { type, key, modifiers });
    return prevented;
  };
  return { input, events, reset: router.reset };
}

test('when the Windows IME swallows keydown, a modified Space release restores the complete chord', () => {
  const { input, events } = fixture();
  assert.equal(input('keyUp', ['shift']), true);
  assert.deepEqual(events.map(({ type, code, shiftKey, ctrlKey, altKey }) =>
    [type, code, shiftKey, ctrlKey, altKey]), [
    ['keydown', 'Space', true, false, false],
    ['keyup', 'Space', true, false, false],
  ]);
});

test('normal Space delivery and unmodified Space releases remain native', () => {
  const { input, events } = fixture();
  for (const modifiers of [[], ['shift'], ['control', 'shift'], ['alt', 'shift']]) {
    assert.equal(input('keyDown', modifiers), false);
    assert.equal(input('keyUp', modifiers), false);
  }
  assert.equal(input('keyUp', []), false);
  assert.deepEqual(events, []);
});

test('an IME-swallowed Space press keeps the chord after the modifiers roll off first', () => {
  const { input, events } = fixture();
  input('keyDown', ['control'], 'Control');
  input('keyDown', ['control', 'shift'], 'Shift');
  input('keyUp', ['control'], 'Shift');
  input('keyUp', [], 'Control');
  assert.equal(input('keyUp', []), true);
  assert.deepEqual(events.map(({ type, shiftKey, ctrlKey }) => [type, shiftKey, ctrlKey]),
    [['keydown', true, true], ['keyup', false, false]]);
});

test('a new key press or losing focus discards modifiers from the previous input', () => {
  const { input, reset, events } = fixture();
  input('keyUp', [], 'Shift');
  input('keyDown', [], 'x');
  assert.equal(input('keyUp', []), false);
  input('keyUp', [], 'Shift');
  reset();
  assert.equal(input('keyUp', []), false);
  assert.deepEqual(events, []);
});

test('live modifiers on a missing Space press take precedence over an earlier release', () => {
  const { input, events } = fixture();
  input('keyUp', ['shift'], 'Control');
  assert.equal(input('keyUp', ['shift']), true);
  assert.equal(events[0].ctrlKey, false);
  assert.equal(events[0].shiftKey, true);
});

test('reserved Alt+Space is forwarded exactly once and retains actual modifier state on release', () => {
  const { input, events, reset } = fixture();
  assert.equal(input('keyDown', ['alt']), true);
  assert.deepEqual(events.map(e => e.type), ['keydown']);
  assert.equal(input('keyUp', []), true);
  assert.deepEqual(events.map(e => [e.type, e.altKey]), [['keydown', true], ['keyup', false]]);
  input('keyDown', ['alt']);
  reset();
  assert.equal(input('keyUp', []), false);
});

test('Windows hotkeys follow focus and scope and consume the native trailing Space release', () => {
  const win = new EventEmitter(), ipc = new EventEmitter(), registered = new Map(), sent = [];
  let focused = true;
  win.webContents = new EventEmitter();
  win.webContents.send = (_, batch) => sent.push(...batch);
  win.isFocused = () => focused;
  installWindowsSpaceShortcuts(win, ipc, {
    register(accelerator, listener) { registered.set(accelerator, listener); return true; },
    unregister(accelerator) { registered.delete(accelerator); },
  });
  const scope = value => ipc.emit('shortcut-space-scope', { sender: win.webContents }, value);
  scope(['shift+space']);
  assert.deepEqual([...registered.keys()], ['Shift+Space']);
  registered.get('Shift+Space')();
  let prevented = false;
  win.webContents.emit('before-input-event', { preventDefault() { prevented = true; } },
    { type: 'keyUp', key: ' ', modifiers: ['shift'] });
  assert.equal(prevented, true);
  assert.deepEqual(sent.map(({ type }) => type), ['keydown', 'keyup']);
  scope('capture');
  assert.equal(registered.size, 7);
  focused = false;
  win.emit('blur');
  assert.equal(registered.size, 0);
  focused = true;
  win.emit('focus');
  assert.equal(registered.size, 7);
  scope([]);
  assert.equal(registered.size, 0);
  win.emit('closed');
  assert.equal(ipc.listenerCount('shortcut-space-scope'), 0);
});
