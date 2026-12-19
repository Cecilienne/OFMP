import test from 'node:test';
import assert from 'node:assert/strict';
import { COMMAND_DEFAULTS, COMMAND_SHORTCUTS } from '../../src/editor/input/command-shortcuts.js';
import { shortcutSettingFields } from '../../src/editor/ui/project-settings.js';
import { settings } from '../../src/editor/state/settings.js';

test('horizontal and vertical flip commands have configurable defaults in the edit section', () => {
  assert.equal(COMMAND_DEFAULTS.flipHorizontal, 'shift+h');
  assert.equal(COMMAND_DEFAULTS.flipVertical, 'shift+v');
  assert.equal(COMMAND_SHORTCUTS.flipHorizontal[1], '水平翻转');
  assert.equal(COMMAND_SHORTCUTS.flipVertical[1], '垂直翻转');
  const fields = shortcutSettingFields({ extensions: {} });
  assert.ok(fields.some((field) => field.id === 'key_flipHorizontal'));
  assert.ok(fields.some((field) => field.id === 'key_flipVertical'));
});

test('former default flip bindings migrate away from existing command collisions', () => {
  const migrated = settings({ extensions: { display: { shortcuts: {
    flipHorizontal: 'ctrl+alt+h',
    flipVertical: 'ctrl+alt+v',
  } } } }).shortcuts;
  assert.equal(migrated.flipHorizontal, COMMAND_DEFAULTS.flipHorizontal);
  assert.equal(migrated.flipVertical, COMMAND_DEFAULTS.flipVertical);
  const custom = settings({ extensions: { display: { shortcuts: {
    flipHorizontal: 'alt+h',
    flipVertical: 'alt+v',
  } } } }).shortcuts;
  assert.equal(custom.flipHorizontal, 'alt+h');
  assert.equal(custom.flipVertical, 'alt+v');
});
