import test from 'node:test';
import assert from 'node:assert/strict';
import { matchesKeyRelease, matchesKey, releasesShortcutTrigger, additiveModifierActive } from '../../src/editor/input/bindings.js';
import { COMMAND_DEFAULTS } from '../../src/editor/input/command-shortcuts.js';
import { settings } from '../../src/editor/state/settings.js';
import { shortcutSettingFields } from '../../src/editor/ui/project-settings.js';
import { normalizeSavedBinding, shortcutKeyPattern } from '../../src/editor/input/bindings.js';

const keyEvent = (type, key, modifiers = {}) => ({ type, key, ...modifiers });

test('search completes on the trigger release after an exact chord press', () => {
  const binding = 'shift+space';
  assert.equal(matchesKey(keyEvent('keydown', ' ', { shiftKey: true }), binding), true);
  assert.equal(matchesKey(keyEvent('keydown', ' ', { shiftKey: true, ctrlKey: true }), binding), false);
  assert.equal(releasesShortcutTrigger(keyEvent('keyup', 'Shift'), binding), false);
  assert.equal(releasesShortcutTrigger(keyEvent('keyup', ' '), binding), true);
  assert.equal(releasesShortcutTrigger(keyEvent('keydown', ' '), binding), false);
});

test('Alt standalone shortcut waits for release and Alt+Space is a distinct chord', () => {
  const altDown = keyEvent('keydown', 'Alt', { altKey: true }),
    altUp = keyEvent('keyup', 'Alt'),
    spaceDown = keyEvent('keydown', ' ', { altKey: true }),
    spaceUp = keyEvent('keyup', ' ', { altKey: true });
  assert.equal(matchesKey(altDown, 'alt'), true, 'legacy keydown matcher remains available to held modifiers');
  assert.equal(matchesKeyRelease(altDown, 'alt'), false);
  assert.equal(matchesKeyRelease(altUp, 'alt'), true);
  assert.equal(matchesKeyRelease(spaceDown, 'alt+space'), false);
  assert.equal(matchesKeyRelease(spaceUp, 'alt+space'), true);
  assert.equal(matchesKeyRelease(altUp, 'alt+space'), false);
  assert.equal(matchesKeyRelease(keyEvent('keyup', 'Control', { ctrlKey: true, shiftKey: true }), 'ctrl+shift'), true,
    'modifier-only chords release correctly when Control is released first');
  assert.equal(matchesKeyRelease(keyEvent('keyup', 'Shift', { ctrlKey: true, shiftKey: true }), 'ctrl+shift'), true,
    'modifier-only chords release correctly when Shift is released first');
});

test('modifier-only Ctrl+Shift selection binding is configurable and held-state matchable', () => {
  assert.equal(COMMAND_DEFAULTS.addSelection, 'ctrl+shift');
  const fields = shortcutSettingFields({ extensions: {} });
  assert.ok(fields.some((field) => field.id === 'key_addSelection' &&
    field.options?.some(([value]) => value === 'ctrl+shift')));
  const binding = settings({ extensions: { display: { shortcuts: { addSelection: 'ctrl+shift' } } } })
    .shortcuts.addSelection;
  assert.equal(binding, 'ctrl+shift');
  const held = new Set(['ctrl', 'shift']);
  assert.ok(binding.split('+').every((part) => held.has(part)));
  assert.equal(additiveModifierActive(keyEvent('pointerdown', '', { shiftKey: true }), 'ctrl+shift'), true,
    'the default Ctrl / Shift option accepts Shift');
  assert.equal(additiveModifierActive(keyEvent('pointerdown', '', { ctrlKey: true }), 'ctrl+shift'), true,
    'the default Ctrl / Shift option accepts Ctrl');
  assert.equal(additiveModifierActive(keyEvent('pointerdown', '', { shiftKey: true }), 'ctrl'), false,
    'selecting Ctrl disables Shift-only additive selection');
  assert.equal(additiveModifierActive(keyEvent('pointerdown', '', { ctrlKey: true }), 'ctrl'), true);
  assert.equal(additiveModifierActive(keyEvent('pointerdown', '', { ctrlKey: true }), 'shift'), false);
});

test('shortcut normalization accepts modifier-only chords and arbitrary named or punctuation keys', () => {
  for (const [input, expected] of [
    ['Shift+Control', 'ctrl+shift'],
    ['Alt+Shift+Control+PageUp', 'ctrl+shift+alt+pageup'],
    ['Ctrl+Shift+?', 'ctrl+shift+question'],
    ['Alt+NumpadEnter', 'alt+numpadenter'],
    ['Ctrl+Ж', 'ctrl+ж'],
  ]) {
    const normalized = normalizeSavedBinding(input);
    assert.equal(normalized, expected);
    assert.ok(shortcutKeyPattern.test(normalized.split('+').at(-1)), `${normalized} should validate`);
  }
});
