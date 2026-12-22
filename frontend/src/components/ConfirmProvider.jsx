import { createContext, useCallback, useContext, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { DIALOG_VARIANTS, OVERLAY_VARIANTS } from './motion.jsx';
import { ShortcutKbdHint, useConfirmShortcut } from '../hooks/useConfirmShortcut.jsx';

const ConfirmContext = createContext(null);

export function ConfirmProvider({ children }) {
  const [dialog, setDialog] = useState(null);
  const resolveRef = useRef(null);

  const confirm = useCallback((message, opts = {}) => {
    return new Promise(resolve => {
      resolveRef.current = resolve;
      setDialog({
        title: opts.title || 'Conferma',
        message,
        confirmLabel: opts.confirmLabel || 'Conferma',
        cancelLabel: opts.cancelLabel || 'Annulla',
        danger: !!opts.danger,
      });
    });
  }, []);

  const close = useCallback((result) => {
    resolveRef.current?.(result);
    resolveRef.current = null;
    setDialog(null);
  }, []);

  useConfirmShortcut(() => close(true), Boolean(dialog));

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <AnimatePresence>
        {dialog && (
          <motion.div
            key="confirm-overlay"
            className="dialog-overlay"
            variants={OVERLAY_VARIANTS}
            initial="hidden"
            animate="visible"
            exit="exit"
            onClick={() => close(false)}
          >
            <motion.div
              className="dialog"
              variants={DIALOG_VARIANTS}
              initial="hidden"
              animate="visible"
              exit="exit"
              onClick={e => e.stopPropagation()}
            >
              <div className="dialog-icon">
                <span className="icon" style={{ fontSize: 24 }}>{dialog.danger ? 'warning' : 'help'}</span>
              </div>
              <div className="dialog-title">{dialog.title}</div>
              <div className="dialog-body">{dialog.message}</div>
              <div className="dialog-actions">
                <button className="btn-ghost" style={{ border: 'none', color: 'var(--primary)' }} onClick={() => close(false)}>
                  {dialog.cancelLabel}
                </button>
                <button
                  className={dialog.danger ? 'btn-danger' : 'btn-tonal'}
                  onClick={() => close(true)}>
                  {dialog.confirmLabel}
                  <ShortcutKbdHint />
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </ConfirmContext.Provider>
  );
}

// Uso: const confirm = useConfirm();
// const ok = await confirm('Eliminare questa materia?', { danger: true, confirmLabel: 'Elimina' });
// if (!ok) return;
export function useConfirm() {
  const ctx = useContext(ConfirmContext);
  if (!ctx) throw new Error('useConfirm deve stare dentro <ConfirmProvider>');
  return ctx;
}