// Pure helpers + localStorage persistence for the customizable desktop confirm shortcut.

export const CONFIRM_SHORTCUT_KEY = 'confirmShortcut';
export const DEFAULT_CONFIRM_SHORTCUT = 'Mod+Enter';
export const DISABLED_CONFIRM_SHORTCUT = 'none';

export const CONFIRM_SHORTCUT_PRESETS = [
  { combo: 'Mod+Enter', label: 'Ctrl + Invio', macLabel: '⌘ + Invio' },
  { combo: 'Mod+S', label: 'Ctrl + S', macLabel: '⌘ + S' },
  { combo: 'Alt+Enter', label: 'Alt + Invio', macLabel: '⌥ + Invio' },
  { combo: 'Alt+S', label: 'Alt + S', macLabel: '⌥ + S' },
  { combo: 'Shift+Enter', label: 'Shift + Invio', macLabel: '⇧ + Invio' },
  { combo: 'F2', label: 'F2', macLabel: 'F2' },
];

const BARE_MODIFIERS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'NumLock']);
const BLOCKED_KEYS = new Set(['Escape', 'Tab', 'Backspace', 'Delete', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', 'Insert']);
const FUNCTION_KEY_RE = /^F([1-9]|1[0-2])$/i;

export function detectIsMac() {
  if (typeof navigator === 'undefined') return false;
  const plat = String(navigator.platform || navigator.userAgent || '');
  return /mac|iphone|ipad|ipod/i.test(plat);
}

function normalizeMainKey(rawKey) {
  if (!rawKey) return '';
  const k = String(rawKey);
  const lower = k.toLowerCase();
  if (k === ' ' || lower === 'spacebar' || lower === 'space') return 'Space';
  if (lower === 'enter' || lower === 'return') return 'Enter';
  if (FUNCTION_KEY_RE.test(k)) return k.toUpperCase();
  if (k.length === 1) return k.toUpperCase();
  return k;
}

/**
 * Normalizza una combinazione scritta come stringa canonica:
 * es. "Mod+Enter", "Ctrl+S" -> "Mod+S", "alt+shift+k" -> "Alt+Shift+K", "f2" -> "F2", "none" -> "none".
 */
export function normalizeShortcutCombo(raw) {
  if (raw === null || raw === undefined) return DEFAULT_CONFIRM_SHORTCUT;
  const str = String(raw).trim();
  if (!str) return DEFAULT_CONFIRM_SHORTCUT;
  if (str.toLowerCase() === DISABLED_CONFIRM_SHORTCUT) return DISABLED_CONFIRM_SHORTCUT;

  const parts = str.split('+').map(p => p.trim()).filter(Boolean);
  if (!parts.length) return DEFAULT_CONFIRM_SHORTCUT;

  let mod = false;
  let alt = false;
  let shift = false;
  let mainKey = '';

  for (const part of parts) {
    const lower = part.toLowerCase();
    if (lower === 'mod' || lower === 'ctrl' || lower === 'control' || lower === 'cmd' || lower === 'meta' || lower === 'command') {
      mod = true;
    } else if (lower === 'alt' || lower === 'option' || lower === 'opt') {
      alt = true;
    } else if (lower === 'shift') {
      shift = true;
    } else {
      mainKey = normalizeMainKey(part);
    }
  }

  if (!mainKey) return '';
  const ordered = [];
  if (mod) ordered.push('Mod');
  if (alt) ordered.push('Alt');
  if (shift) ordered.push('Shift');
  ordered.push(mainKey);
  return ordered.join('+');
}

export function parseShortcutCombo(combo) {
  const norm = normalizeShortcutCombo(combo);
  if (!norm || norm === DISABLED_CONFIRM_SHORTCUT) return null;
  const parts = norm.split('+');
  const key = parts[parts.length - 1];
  const mods = new Set(parts.slice(0, -1));
  return {
    normalized: norm,
    mod: mods.has('Mod'),
    alt: mods.has('Alt'),
    shift: mods.has('Shift'),
    key,
  };
}

/**
 * Evita combinazioni che romperebbero la normale digitazione (es. singola lettera o Invio nudo).
 */
export function isValidConfirmShortcut(combo) {
  const norm = normalizeShortcutCombo(combo);
  if (norm === DISABLED_CONFIRM_SHORTCUT) return true;
  const parsed = parseShortcutCombo(norm);
  if (!parsed) return false;
  if (BARE_MODIFIERS.has(parsed.key) || BLOCKED_KEYS.has(parsed.key)) return false;

  const isFunc = FUNCTION_KEY_RE.test(parsed.key);
  if (!parsed.mod && !parsed.alt && !isFunc) {
    // Allow Shift+Enter as a popular safe form-confirm alternative
    if (parsed.shift && parsed.key === 'Enter') return true;
    return false;
  }
  return true;
}

/**
 * Converte un KeyboardEvent nella stringa canonica della combinazione, oppure null se incompleta/non valida.
 */
export function eventToShortcutCombo(e) {
  if (!e || !e.key || BARE_MODIFIERS.has(e.key)) return null;
  if (BLOCKED_KEYS.has(e.key)) return null;

  let mainKey = normalizeMainKey(e.key);
  // On macOS Option+letter can yield special chars (e.g. Option+S -> 'ß'), so prefer e.code for letters/digits
  if (e.altKey && e.code) {
    if (/^Key([A-Z])$/.test(e.code)) mainKey = e.code.slice(3);
    else if (/^Digit([0-9])$/.test(e.code)) mainKey = e.code.slice(5);
  }

  const parts = [];
  if (e.ctrlKey || e.metaKey) parts.push('Mod');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  parts.push(mainKey);

  const combo = normalizeShortcutCombo(parts.join('+'));
  return isValidConfirmShortcut(combo) ? combo : null;
}

export function matchesShortcut(e, combo) {
  if (!e || !combo || combo === DISABLED_CONFIRM_SHORTCUT) return false;
  const parsed = parseShortcutCombo(combo);
  if (!parsed) return false;

  const hasMod = Boolean(e.ctrlKey || e.metaKey);
  if (hasMod !== parsed.mod) return false;
  if (Boolean(e.altKey) !== parsed.alt) return false;
  if (Boolean(e.shiftKey) !== parsed.shift) return false;

  let key = normalizeMainKey(e.key);
  if (parsed.alt && e.code) {
    if (/^Key([A-Z])$/.test(e.code)) key = e.code.slice(3);
    else if (/^Digit([0-9])$/.test(e.code)) key = e.code.slice(5);
  }
  return key === parsed.key;
}

export function formatShortcutLabel(combo, { isMac = detectIsMac(), compact = false } = {}) {
  const norm = normalizeShortcutCombo(combo);
  if (!norm || norm === DISABLED_CONFIRM_SHORTCUT) return 'Disattivata';
  const parsed = parseShortcutCombo(norm);
  if (!parsed) return 'Disattivata';

  const keyLabel = parsed.key === 'Enter'
    ? (compact ? '↵' : 'Invio')
    : parsed.key === 'Space'
      ? 'Spazio'
      : parsed.key;

  const tokens = [];
  if (parsed.mod) tokens.push(isMac ? '⌘' : 'Ctrl');
  if (parsed.alt) tokens.push(isMac ? '⌥' : 'Alt');
  if (parsed.shift) tokens.push(isMac ? '⇧' : 'Shift');
  tokens.push(keyLabel);
  return tokens.join(compact ? '+' : ' + ');
}

// --- Client persistence + cross-component pub/sub ---

const listeners = new Set();

export function loadConfirmShortcut() {
  if (typeof localStorage === 'undefined') return DEFAULT_CONFIRM_SHORTCUT;
  try {
    const raw = localStorage.getItem(CONFIRM_SHORTCUT_KEY);
    if (!raw) return DEFAULT_CONFIRM_SHORTCUT;
    const norm = normalizeShortcutCombo(raw);
    return isValidConfirmShortcut(norm) ? norm : DEFAULT_CONFIRM_SHORTCUT;
  } catch {
    return DEFAULT_CONFIRM_SHORTCUT;
  }
}

export function saveConfirmShortcut(combo) {
  const norm = normalizeShortcutCombo(combo);
  const safe = isValidConfirmShortcut(norm) ? norm : DEFAULT_CONFIRM_SHORTCUT;
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(CONFIRM_SHORTCUT_KEY, safe);
    } catch { /* ignore quota */ }
  }
  for (const fn of listeners) {
    try { fn(safe); } catch { /* ignore listener errors */ }
  }
  return safe;
}

export function subscribeConfirmShortcut(cb) {
  if (typeof cb !== 'function') return () => {};
  listeners.add(cb);
  return () => listeners.delete(cb);
}
