import { createContext, useCallback, useContext, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { EASE_OUT, SPRING_SNAPPY } from './motion.jsx';

const SnackbarContext = createContext(null);

export function SnackbarProvider({ children }) {
  const [items, setItems] = useState([]);
  const idRef = useRef(0);

  const dismiss = useCallback((id) => {
    setItems(prev => prev.filter(it => it.id !== id));
  }, []);

  const showSnackbar = useCallback((message, opts = {}) => {
    const id = ++idRef.current;
    const item = { id, message, actionLabel: opts.actionLabel, onAction: opts.onAction };
    setItems(prev => [...prev, item]);
    const duration = opts.duration || 4000;
    setTimeout(() => dismiss(id), duration);
  }, [dismiss]);

  return (
    <SnackbarContext.Provider value={showSnackbar}>
      {children}
      <div className="snackbar-host">
        <AnimatePresence initial={false}>
          {items.map(it => (
            <motion.div
              key={it.id}
              layout
              initial={{ opacity: 0, y: 18, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1, transition: SPRING_SNAPPY }}
              exit={{ opacity: 0, y: 10, scale: 0.96, transition: { duration: 0.16, ease: EASE_OUT } }}
              className="snackbar"
            >
              <span>{it.message}</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                {it.actionLabel && (
                  <button className="snackbar-action" onClick={() => { it.onAction?.(); dismiss(it.id); }}>
                    {it.actionLabel}
                  </button>
                )}
                {/* "x" per nascondere manualmente — utile soprattutto su mobile,
                    dove aspettare i 4s del timeout può risultare scomodo se la
                    snackbar copre qualcosa che si vuole toccare subito. */}
                <button className="snackbar-close" onClick={() => dismiss(it.id)} aria-label="Chiudi">
                  <span className="icon" style={{ fontSize: 16 }}>close</span>
                </button>
              </div>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </SnackbarContext.Provider>
  );
}

// Uso: const showSnackbar = useSnackbar(); showSnackbar('Nota eliminata');
// Con azione: showSnackbar('Nota eliminata', { actionLabel: 'Annulla', onAction: undo })
export function useSnackbar() {
  const ctx = useContext(SnackbarContext);
  if (!ctx) throw new Error('useSnackbar deve stare dentro <SnackbarProvider>');
  return ctx;
}