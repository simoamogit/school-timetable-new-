import { useEffect, useState } from 'react';
import {
  CONFIRM_SHORTCUT_PRESETS,
  DEFAULT_CONFIRM_SHORTCUT,
  DISABLED_CONFIRM_SHORTCUT,
  detectIsMac,
  eventToShortcutCombo,
} from '../utils/shortcuts.js';
import { useConfirmShortcutPreference } from '../hooks/useConfirmShortcut.jsx';

export default function ConfirmShortcutCard() {
  const { shortcut, isEnabled, label, setShortcut } = useConfirmShortcutPreference();
  const [recording, setRecording] = useState(false);
  const [hintError, setHintError] = useState('');
  const isMac = detectIsMac();

  useEffect(() => {
    if (!recording) return undefined;
    const onKey = (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        setRecording(false);
        setHintError('');
        return;
      }
      if (e.key === 'Control' || e.key === 'Shift' || e.key === 'Alt' || e.key === 'Meta') {
        return;
      }
      const combo = eventToShortcutCombo(e);
      if (!combo) {
        setHintError('Usa Ctrl/Cmd o Alt con un tasto, Shift+Invio oppure F1–F12.');
        return;
      }
      setShortcut(combo);
      setHintError('');
      setRecording(false);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [recording, setShortcut]);

  return (
    <div
      data-testid="confirm-shortcut-card"
      data-shortcut-recorder={recording ? 'true' : undefined}
      className="rounded-2xl border border-outline-variant bg-surface-container-low p-3.5 mb-3 hidden sm:block"
    >
      <div className="flex items-center justify-between gap-2 mb-2">
        <span className="font-mono text-[10.5px] font-bold tracking-[0.08em] uppercase text-on-surface-variant flex items-center gap-1.5">
          <span className="icon text-[15px] text-primary">keyboard</span>
          Scorciatoia conferma (Desktop)
        </span>
        <kbd
          data-testid="confirm-shortcut-badge"
          className={`font-mono text-[11px] font-bold px-2.5 py-0.5 rounded-lg border ${
            isEnabled
              ? 'bg-surface-container-lowest border-primary/40 text-primary'
              : 'bg-surface-container border-outline-variant text-on-surface-variant'
          }`}
        >
          {label}
        </kbd>
      </div>

      <p className="text-[11.5px] text-on-surface-variant leading-snug mb-2.5">
        Premila in qualsiasi finestra (anche mentre scrivi) per salvare compiti, voti, orari o confermare un avviso senza usare il mouse.
      </p>

      <div className="flex flex-wrap items-center gap-1.5 mb-2.5">
        <button
          type="button"
          data-testid="confirm-shortcut-record-btn"
          onClick={() => {
            setRecording(prev => !prev);
            setHintError('');
          }}
          className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors min-h-[34px] inline-flex items-center gap-1.5 ${
            recording
              ? 'bg-primary text-on-primary border-primary animate-pulse'
              : 'bg-surface-container-lowest text-on-surface border-outline-variant hover:border-primary'
          }`}
        >
          <span className="icon text-[15px]">{recording ? 'radio_button_checked' : 'edit'}</span>
          {recording ? 'Premi i tasti... (Esc per annullare)' : 'Personalizza'}
        </button>

        {shortcut !== DEFAULT_CONFIRM_SHORTCUT && (
          <button
            type="button"
            onClick={() => {
              setShortcut(DEFAULT_CONFIRM_SHORTCUT);
              setRecording(false);
              setHintError('');
            }}
            className="px-2.5 py-1.5 rounded-full text-[11.5px] font-medium text-primary hover:bg-primary/10 transition-colors min-h-[34px]"
          >
            Ripristina
          </button>
        )}

        {isEnabled && (
          <button
            type="button"
            onClick={() => {
              setShortcut(DISABLED_CONFIRM_SHORTCUT);
              setRecording(false);
              setHintError('');
            }}
            className="px-2.5 py-1.5 rounded-full text-[11.5px] font-medium text-on-surface-variant hover:text-error transition-colors min-h-[34px]"
          >
            Disattiva
          </button>
        )}
      </div>

      {hintError && (
        <div className="text-[11px] font-medium text-error mb-2">
          {hintError}
        </div>
      )}

      <div className="flex flex-wrap gap-1.5">
        {CONFIRM_SHORTCUT_PRESETS.map(p => {
          const active = shortcut === p.combo;
          return (
            <button
              key={p.combo}
              type="button"
              onClick={() => {
                setShortcut(p.combo);
                setRecording(false);
                setHintError('');
              }}
              className={`px-2.5 py-1 rounded-full font-mono text-[10.5px] font-semibold border transition-colors ${
                active
                  ? 'bg-primary-container text-on-primary-container border-primary/50'
                  : 'bg-surface-container-lowest text-on-surface-variant border-outline-variant/80 hover:border-primary/50 hover:text-on-surface'
              }`}
            >
              {isMac ? p.macLabel : p.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
