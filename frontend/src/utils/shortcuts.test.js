import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIRM_SHORTCUT,
  DISABLED_CONFIRM_SHORTCUT,
  eventToShortcutCombo,
  formatShortcutLabel,
  isValidConfirmShortcut,
  matchesShortcut,
  normalizeShortcutCombo,
  parseShortcutCombo,
} from './shortcuts.js';

test('normalizeShortcutCombo canonicalizes modifiers and keys consistently', () => {
  assert.equal(normalizeShortcutCombo('ctrl+enter'), 'Mod+Enter');
  assert.equal(normalizeShortcutCombo('Cmd + s'), 'Mod+S');
  assert.equal(normalizeShortcutCombo('shift+alt+k'), 'Alt+Shift+K');
  assert.equal(normalizeShortcutCombo('f2'), 'F2');
  assert.equal(normalizeShortcutCombo('none'), DISABLED_CONFIRM_SHORTCUT);
  assert.equal(normalizeShortcutCombo(''), DEFAULT_CONFIRM_SHORTCUT);
});

test('isValidConfirmShortcut allows safe combos and blocks bare typing keys', () => {
  assert.equal(isValidConfirmShortcut('Mod+Enter'), true);
  assert.equal(isValidConfirmShortcut('Mod+S'), true);
  assert.equal(isValidConfirmShortcut('Alt+Enter'), true);
  assert.equal(isValidConfirmShortcut('Alt+S'), true);
  assert.equal(isValidConfirmShortcut('Shift+Enter'), true);
  assert.equal(isValidConfirmShortcut('F2'), true);
  assert.equal(isValidConfirmShortcut('none'), true);

  // Unsafe bare keys that would interfere with normal typing
  assert.equal(isValidConfirmShortcut('Enter'), false);
  assert.equal(isValidConfirmShortcut('S'), false);
  assert.equal(isValidConfirmShortcut('Escape'), false);
  assert.equal(isValidConfirmShortcut('Mod+Backspace'), false);
});

test('eventToShortcutCombo and matchesShortcut work across Win/Linux and Mac', () => {
  assert.equal(eventToShortcutCombo({ key: 'Control', ctrlKey: true }), null);
  assert.equal(eventToShortcutCombo({ key: 'Enter', ctrlKey: true }), 'Mod+Enter');
  assert.equal(eventToShortcutCombo({ key: 's', metaKey: true }), 'Mod+S');
  // macOS Option+S yields 'ß' as e.key but e.code is 'KeyS'
  assert.equal(eventToShortcutCombo({ key: 'ß', code: 'KeyS', altKey: true }), 'Alt+S');
  assert.equal(eventToShortcutCombo({ key: 'F2' }), 'F2');

  assert.equal(matchesShortcut({ key: 'Enter', ctrlKey: true }, 'Mod+Enter'), true);
  assert.equal(matchesShortcut({ key: 'Enter', metaKey: true }, 'Mod+Enter'), true);
  assert.equal(matchesShortcut({ key: 'Enter', ctrlKey: true, shiftKey: true }, 'Mod+Enter'), false);
  assert.equal(matchesShortcut({ key: 'ß', code: 'KeyS', altKey: true }, 'Alt+S'), true);
  assert.equal(matchesShortcut({ key: 's', altKey: true }, 'Alt+S'), true);
  assert.equal(matchesShortcut({ key: 'F2' }, 'F2'), true);
  assert.equal(matchesShortcut({ key: 'Enter', ctrlKey: true }, DISABLED_CONFIRM_SHORTCUT), false);

  const parsed = parseShortcutCombo('Mod+Shift+Enter');
  assert.deepEqual(parsed, {
    normalized: 'Mod+Shift+Enter',
    mod: true,
    alt: false,
    shift: true,
    key: 'Enter',
  });
});

test('formatShortcutLabel produces readable Italian labels for desktop and compact chips', () => {
  assert.equal(formatShortcutLabel('Mod+Enter', { isMac: false }), 'Ctrl + Invio');
  assert.equal(formatShortcutLabel('Mod+Enter', { isMac: true }), '⌘ + Invio');
  assert.equal(formatShortcutLabel('Mod+Enter', { isMac: false, compact: true }), 'Ctrl+↵');
  assert.equal(formatShortcutLabel('Alt+S', { isMac: false }), 'Alt + S');
  assert.equal(formatShortcutLabel('F2', { isMac: false }), 'F2');
  assert.equal(formatShortcutLabel('none'), 'Disattivata');
});
