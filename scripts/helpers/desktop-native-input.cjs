// Browser-level input for desktop regression tests.
//
// Do not call element.click(), dispatch synthetic PointerEvents, or invoke an
// editor handler directly from an interaction test.  Those shortcuts bypass
// SVG hit testing, capture/bubble ordering, pointer capture and Chromium's
// coalescing behaviour.  This helper talks to the loaded renderer through
// the DevTools Input domain, which is the same input path used by a real
// mouse.  Geometry/state reads are still allowed in a test, but input must go
// through this module.
async function createNativeInput(webContents, { wait = (ms = 16) => new Promise((resolve) => setTimeout(resolve, ms)) } = {}) {
  const debuggerApi = webContents.debugger;
  if (!debuggerApi.isAttached()) debuggerApi.attach('1.3');

  const send = (method, params = {}) => debuggerApi.sendCommand(method, params);
  const point = (p) => ({ x: Math.round(p.x), y: Math.round(p.y) });
  const heldModifiers = new Set();
  const mergedModifiers = (modifiers = []) => [...new Set([...heldModifiers, ...modifiers])];

  const modifierMask = (modifiers = []) => [...modifiers].reduce((mask, name) => mask | ({ alt: 1, control: 2, ctrl: 2, meta: 4, shift: 8 }[String(name).toLowerCase()] || 0), 0);
  const normalizedKey = (keyValue) => {
    const value = String(keyValue);
    if (value.toLowerCase() === 'space') return ' ';
    if (value.length === 1 && /[a-z]/i.test(value)) return value.toLowerCase();
    return value;
  };
  const keyCodeName = (keyValue, code) => {
    if (code && code !== keyValue) return code;
    const value = normalizedKey(keyValue);
    if (value === ' ') return 'Space';
    if (value.length === 1 && /[a-z]/.test(value)) return `Key${value.toUpperCase()}`;
    if (value.length === 1 && /[0-9]/.test(value)) return `Digit${value}`;
    const punctuation = { '.':'Period', ',':'Comma', '-':'Minus', '=':'Equal', '\\':'Backslash', '[':'BracketLeft', ']':'BracketRight' };
    if (punctuation[value]) return punctuation[value];
    return value;
  };
  const virtualKeyCode = (keyValue, explicit = 0) => explicit || ({
      Enter: 13, Escape: 27, Tab: 9, Backspace: 8, Delete: 46, Space: 32,
    ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39,
    Home: 36, End: 35, PageUp: 33, PageDown: 34,
    Control: 17, Shift: 16, Alt: 18, Space: 32, '.':190, ',':188, '-':189, '=':187, '\\':220, '[':219, ']':221,
  }[keyValue] || (String(keyValue).length === 1 ? String(keyValue).toUpperCase().charCodeAt(0) : 0));
  const move = async (p, buttons = 0, modifiers = []) => {
    const q = point(p);
    await send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      ...q,
      buttons,
      modifiers: modifierMask(mergedModifiers(modifiers)),
      pointerType: 'mouse',
    });
  };

  const down = async (p, button = 'left', clickCount = 1, modifiers = []) => {
    const q = point(p);
    await send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      ...q,
      button,
      buttons: button === 'left' ? 1 : button === 'middle' ? 4 : 2,
      clickCount,
      modifiers: modifierMask(mergedModifiers(modifiers)),
      pointerType: 'mouse',
    });
  };

  const up = async (p, button = 'left', clickCount = 1, modifiers = []) => {
    const q = point(p);
    await send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      ...q,
      button,
      buttons: 0,
      clickCount,
      modifiers: modifierMask(mergedModifiers(modifiers)),
      pointerType: 'mouse',
    });
  };

  const click = async (p, { count = 1, button = 'left', settle = 80, modifiers = [] } = {}) => {
    await move(p, 0, modifiers);
    // A real pointer remains over the hit target before pressing. This also
    // prevents Chromium from coalescing move/down/up into a single click.
    await wait(50);
    await down(p, button, count, modifiers);
    await wait(24);
    await up(p, button, count, modifiers);
    await wait(settle);
  };

  const drag = async (from, to, { steps = 24, stepDelay = 16, settle = 100, button = 'left', modifiers = [] } = {}) => {
    await move(from, 0, modifiers);
    await wait(60);
    await down(from, button, 1, modifiers);
    await wait(24);
    for (let index = 1; index <= steps; index++) {
      const t = index / steps;
      const q = { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
      await move(q, button === 'left' ? 1 : button === 'middle' ? 4 : 2, modifiers);
      await wait(stepDelay);
    }
    await up(to, button, 1, modifiers);
    await wait(settle);
  };

  const key = async (keyValue, { code, keyCode = 0, text } = {}) => {
    await keyDown(keyValue, { code, keyCode, text });
    await keyUp(keyValue, { code, keyCode });
    await wait(32);
  };
  const keyDown = async (keyValue, { code = keyCodeName(keyValue), keyCode = 0, text } = {}) => {
    keyCode = virtualKeyCode(keyValue, keyCode);
    const key = normalizedKey(keyValue);
    const modifiers = modifierMask(heldModifiers);
    await send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key,
      code,
      windowsVirtualKeyCode: keyCode,
      nativeVirtualKeyCode: keyCode,
      modifiers,
      ...(text === undefined ? {} : { text }),
    });
    const normalized = String(keyValue).toLowerCase();
    if (normalized === 'control' || normalized === 'ctrl') heldModifiers.add('control');
    if (normalized === 'shift') heldModifiers.add('shift');
    if (normalized === 'alt') heldModifiers.add('alt');
    await wait(24);
  };
  const keyUp = async (keyValue, { code = keyCodeName(keyValue), keyCode = 0 } = {}) => {
    keyCode = virtualKeyCode(keyValue, keyCode);
    const key = normalizedKey(keyValue);
    const modifiers = modifierMask(heldModifiers);
    await send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key,
      code,
      windowsVirtualKeyCode: keyCode,
      nativeVirtualKeyCode: keyCode,
      modifiers,
    });
    const normalized = String(keyValue).toLowerCase();
    if (normalized === 'control' || normalized === 'ctrl') heldModifiers.delete('control');
    if (normalized === 'shift') heldModifiers.delete('shift');
    if (normalized === 'alt') heldModifiers.delete('alt');
    await wait(24);
  };

  const wheel = async (p, deltaY, deltaX = 0) => {
    const q = point(p);
    await send('Input.dispatchMouseEvent', {
      type: 'mouseWheel',
      ...q,
      deltaX,
      deltaY,
      buttons: 0,
      pointerType: 'mouse',
    });
    await wait(80);
  };

  return { move, down, up, click, drag, key, keyDown, keyUp, wheel, close: () => debuggerApi.isAttached() && debuggerApi.detach() };
}

module.exports = { createNativeInput };
