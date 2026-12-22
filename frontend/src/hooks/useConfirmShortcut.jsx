import { useEffect, useRef, useState } from 'react';
import {
  DISABLED_CONFIRM_SHORTCUT,
  formatShortcutLabel,
  loadConfirmShortcut,
  matchesShortcut,
  saveConfirmShortcut,
  subscribeConfirmShortcut,
} from '../utils/shortcuts.js';

// LIFO stack: only the topmost active dialog/form handles the global confirm shortcut.
const handlerStack = [];
let globalBound = false;

function onGlobalKeyDown(e) {
  if (e.isComposing || e.repeat) return;
  if (handlerStack.length === 0) return;

  // Never trigger while the user is actively recording a new shortcut in Settings.
  if (typeof document !== 'undefined' && document.querySelector('[data-shortcut-recorder="true"]')) {
    return;
  }

  const activeCombo = loadConfirmShortcut();
  if (!activeCombo || activeCombo === DISABLED_CONFIRM_SHORTCUT) return;
  if (!matchesShortcut(e, activeCombo)) return;

  const top = handlerStack[handlerStack.length - 1];
  if (!top) return;

  e.preventDefault();
  e.stopPropagation();
  top.callback(e);
}

function ensureGlobalListener() {
  if (globalBound || typeof window === 'undefined') return;
  window.addEventListener('keydown', onGlobalKeyDown, true);
  globalBound = true;
}

function releaseGlobalListenerIfEmpty() {
  if (!globalBound || handlerStack.length > 0 || typeof window === 'undefined') return;
  window.removeEventListener('keydown', onGlobalKeyDown, true);
  globalBound = false;
}

/**
 * Registers a confirm/save callback on top of the active modal stack.
 * Fires when the user presses their configured desktop confirm shortcut,
 * even while focused inside an input/textarea/select.
 */
export function useConfirmShortcut(callback, enabled = true) {
  const cbRef = useRef(callback);
  useEffect(() => {
    cbRef.current = callback;
  }, [callback]);

  useEffect(() => {
    if (!enabled) return undefined;
    const entry = { callback: (e) => cbRef.current?.(e) };
    handlerStack.push(entry);
    ensureGlobalListener();
    return () => {
      const idx = handlerStack.indexOf(entry);
      if (idx >= 0) handlerStack.splice(idx, 1);
      releaseGlobalListenerIfEmpty();
    };
  }, [enabled]);
}

/**
 * Reactive state hook for reading and updating the user's configured confirm shortcut.
 */
export function useConfirmShortcutPreference() {
  const [shortcut, setShortcut] = useState(() => loadConfirmShortcut());

  useEffect(() => {
    const unsub = subscribeConfirmShortcut(setShortcut);
    const onStorage = (e) => {
      if (e.key === 'confirmShortcut') {
        setShortcut(loadConfirmShortcut());
      }
    };
    window.addEventListener('storage', onStorage);
    return () => {
      unsub();
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const updateShortcut = (nextCombo) => {
    const saved = saveConfirmShortcut(nextCombo);
    setShortcut(saved);
    return saved;
  };

  return {
    shortcut,
    isEnabled: Boolean(shortcut && shortcut !== DISABLED_CONFIRM_SHORTCUT),
    label: formatShortcutLabel(shortcut),
    compactLabel: formatShortcutLabel(shortcut, { compact: true }),
    setShortcut: updateShortcut,
  };
}

/**
 * Tiny desktop-only <kbd> hint badge to place inside confirm/save buttons.
 */
export function ShortcutKbdHint({ className = '', style = undefined }) {
  const { isEnabled, compactLabel } = useConfirmShortcutPreference();
  if (!isEnabled) return null;
  return (
    <kbd
      aria-hidden="true"
      className={`hidden sm:inline-flex items-center font-mono text-[10px] font-semibold leading-none px-1.5 py-0.5 rounded border border-current/25 bg-black/10 opacity-85 ml-1.5 ${className}`}
      style={style}
    >
      {compactLabel}
    </kbd>
  );
}
