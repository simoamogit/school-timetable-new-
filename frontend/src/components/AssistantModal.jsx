import { useEffect, useRef, useState } from 'react';
import api from '../api/index.js';

const STARTER_PROMPTS = [
  'Quanto mi serve per arrivare a 6 in Matematica?',
  'Aggiungi una verifica di Storia per venerdì',
  'Ho preso 7+ allo scritto di Matematica oggi',
  'Che aula e materiale ho domani alla 1ª ora?',
];

function storageKey(username) {
  return `assistant_chat_${username || 'user'}`;
}

function readStoredMessages(username) {
  try {
    const raw = sessionStorage.getItem(storageKey(username));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export default function AssistantModal({ username, onClose, onApplyBundle }) {
  const [messages, setMessages] = useState(() => readStoredMessages(username));
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const listEndRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    try {
      sessionStorage.setItem(storageKey(username), JSON.stringify(messages.slice(-30)));
    } catch {
      // ignore storage quota errors
    }
  }, [messages, username]);

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, busy, error]);

  const sendMessage = async (textOverride = null) => {
    const text = String(textOverride !== null ? textOverride : input).trim();
    if (!text || busy) return;

    const historyForApi = messages
      .filter(m => m.role === 'user' || m.role === 'assistant')
      .slice(-10)
      .map(m => ({ role: m.role, text: m.text }));

    const userMsg = { id: `${Date.now()}-u`, role: 'user', text };
    setMessages(prev => [...prev, userMsg]);
    if (textOverride === null) setInput('');
    setError('');
    setBusy(true);

    try {
      const res = await api.post('/ai/chat', {
        message: text,
        history: historyForApi,
      });

      const { reply, actions = [], mutated = false, timetableData = null } = res.data || {};

      if (mutated && timetableData && onApplyBundle) {
        onApplyBundle(timetableData);
      }

      setMessages(prev => [
        ...prev,
        {
          id: `${Date.now()}-a`,
          role: 'assistant',
          text: String(reply || 'Fatto.'),
          actions: Array.isArray(actions) ? actions : [],
        },
      ]);
    } catch (err) {
      const msg = err?.response?.data?.error || 'Impossibile contattare l’assistente AI.';
      setError(msg);
    } finally {
      setBusy(false);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  };

  const clearChat = () => {
    setMessages([]);
    setError('');
    try {
      sessionStorage.removeItem(storageKey(username));
    } catch {
      // ignore
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  };

  return (
    <div
      className="overlay items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={e => e.target === e.currentTarget && onClose()}
    >
      <div
        data-testid="assistant-modal"
        role="dialog"
        aria-label="Assistente Scolastico AI"
        className="w-full sm:max-w-2xl h-[86dvh] sm:h-[78dvh] max-h-[720px] bg-surface-container-lowest border border-outline-variant rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-outline-variant/70 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-primary-container text-on-primary-container flex items-center justify-center shrink-0">
              <span className="icon text-[22px]">smart_toy</span>
            </div>
            <div className="min-w-0">
              <h2 className="font-display font-bold text-lg text-on-surface leading-tight truncate">
                Assistente Scolastico
              </h2>
              <p className="text-xs text-on-surface-variant truncate">
                Compiti, verifiche, supplenze, voti, aule e domande
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {messages.length > 0 && (
              <button
                type="button"
                onClick={clearChat}
                className="btn-ghost px-3 py-1.5 min-h-[36px] text-xs font-semibold"
                title="Nuova chat"
              >
                <span className="icon text-[16px]">refresh</span>
                <span className="hidden sm:inline">Nuova</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="btn-icon w-9 h-9 min-w-[36px] min-h-[36px]"
              aria-label="Chiudi assistente"
            >
              <span className="icon">close</span>
            </button>
          </div>
        </div>

        {/* Messages Scroll Area */}
        <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-5 py-4 space-y-3.5 bg-surface-container-low/50">
          {messages.length === 0 ? (
            <div className="py-4 space-y-4">
              <div className="rounded-2xl bg-surface-container-lowest border border-outline-variant/60 p-4 text-sm text-on-surface-variant leading-relaxed">
                Chiedimi qualsiasi cosa sul tuo orario o dimmi cosa vuoi registrare: posso aggiungere compiti, verifiche, supplenze, materie con aula, materiale nello zaino e voti, oppure calcolare quanto ti serve per raggiungere la media desiderata.
              </div>

              <div>
                <div className="font-mono text-[10px] font-bold tracking-[0.12em] text-on-surface-variant uppercase mb-2 px-1">
                  ESEMPI RAPIDI
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {STARTER_PROMPTS.map(prompt => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => sendMessage(prompt)}
                      disabled={busy}
                      className="text-left rounded-2xl bg-surface-container-lowest hover:bg-surface-container border border-outline-variant/70 px-3.5 py-3 text-xs sm:text-[13px] font-medium text-on-surface transition-colors min-h-[48px] flex items-center justify-between gap-2"
                    >
                      <span>{prompt}</span>
                      <span className="icon text-[16px] text-primary shrink-0">arrow_forward</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            messages.map(m => (
              <div
                key={m.id}
                className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[88%] sm:max-w-[80%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap break-words ${
                    m.role === 'user'
                      ? 'bg-primary text-on-primary rounded-br-md'
                      : 'bg-surface-container-lowest text-on-surface border border-outline-variant/70 rounded-bl-md'
                  }`}
                >
                  {m.text}
                </div>

                {Array.isArray(m.actions) && m.actions.length > 0 && (
                  <div className="mt-1.5 max-w-[88%] sm:max-w-[80%] flex flex-col gap-1">
                    {m.actions.map((act, i) => (
                      <div
                        key={i}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-success-container text-on-success-container px-2.5 py-1 text-[11.5px] font-medium"
                      >
                        <span className="icon text-[14px] shrink-0">check_circle</span>
                        <span>{act}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}

          {busy && (
            <div className="flex items-start">
              <div className="rounded-2xl rounded-bl-md bg-surface-container-lowest border border-outline-variant/70 px-4 py-2.5 text-xs font-mono text-on-surface-variant flex items-center gap-2">
                <span className="icon text-[16px] animate-spin">progress_activity</span>
                Elaborazione in corso...
              </div>
            </div>
          )}

          {error && (
            <div
              data-testid="assistant-error"
              className="rounded-2xl bg-error-container text-on-error-container px-4 py-3 text-xs sm:text-sm flex items-start gap-2.5 overflow-hidden"
            >
              <span className="icon text-[18px] shrink-0 mt-0.5">error</span>
              <span className="leading-relaxed min-w-0 break-words flex-1">{error}</span>
            </div>
          )}

          <div ref={listEndRef} />
        </div>

        {/* Composer */}
        <div className="px-4 sm:px-5 pt-3 pb-[calc(12px+env(safe-area-inset-bottom,0px))] border-t border-outline-variant/70 bg-surface-container-lowest shrink-0">
          <div className="flex items-end gap-2">
            <textarea
              ref={inputRef}
              rows={1}
              value={input}
              onChange={e => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Scrivi o chiedi (es. Ho preso 7+)..."
              disabled={busy}
              className="flex-1 resize-none min-h-[44px] max-h-28 py-2.5 px-3.5 text-sm rounded-2xl"
            />
            <button
              type="button"
              onClick={() => sendMessage()}
              disabled={busy || !input.trim()}
              aria-label="Invia messaggio"
              className="btn-primary w-11 h-11 min-w-[44px] min-h-[44px] p-0 rounded-2xl shrink-0"
            >
              <span className="icon text-[20px]">send</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
