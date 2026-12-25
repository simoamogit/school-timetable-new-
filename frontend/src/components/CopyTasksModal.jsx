import { useEffect, useMemo, useRef, useState } from 'react';
import { fromIso, TASK_KINDS } from '../utils/dates.js';
import { normalizeSubject } from '../utils/materials.js';
import { getNoteSubject, sortTasksByUrgency } from '../utils/tasks.js';
import { formatTasksForLlm } from '../utils/taskExport.js';
import { ShortcutKbdHint, useConfirmShortcut } from '../hooks/useConfirmShortcut.jsx';
import { ModalOverlay, ModalPanel, SlidingPill } from './motion.jsx';

function formatShortDate(iso) {
  if (!iso) return 'Senza data';
  const dt = fromIso(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  const wd = dt.toLocaleDateString('it-IT', { weekday: 'short' }).replace('.', '');
  const d = dt.toLocaleDateString('it-IT', { day: 'numeric', month: 'short' }).replace('.', '');
  return `${wd.charAt(0).toUpperCase() + wd.slice(1)} ${d}`;
}

async function copyTextToClipboard(text) {
  if (navigator?.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fall through to legacy textarea copy
    }
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-9999px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return Boolean(ok);
  } catch {
    return false;
  }
}

export default function CopyTasksModal({
  open,
  onClose,
  allTasks = [],
  slots = [],
  attachmentsByNote = null,
  colorBySubject = new Map(),
  todayIso = '',
  tomorrowIso = '',
  initialStatus = 'todo',
  initialTypeFilter = 'all',
  initialSubjectFilter = 'all',
}) {
  const [scope, setScope] = useState(initialStatus === 'done' ? 'done' : 'todo'); // 'todo' | 'done' | 'all'
  const [subjectFilter, setSubjectFilter] = useState(initialSubjectFilter || 'all');
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [groupBy, setGroupBy] = useState('date'); // 'date' | 'subject'
  const [includeHeader, setIncludeHeader] = useState(true);
  const [includeAttachments, setIncludeAttachments] = useState(true);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState('');
  const copiedTimerRef = useRef(null);

  const sortedAll = useMemo(() => [...allTasks].sort(sortTasksByUrgency), [allTasks]);

  const subjects = useMemo(() => {
    const map = new Map();
    for (const t of sortedAll) {
      const subj = getNoteSubject(t, slots);
      if (!subj) continue;
      const key = normalizeSubject(subj);
      if (!map.has(key)) map.set(key, subj);
    }
    return [...map.values()].sort((a, b) => a.localeCompare(b, 'it'));
  }, [sortedAll, slots]);

  const visibleTasks = useMemo(() => {
    return sortedAll.filter(t => {
      if (scope === 'todo' && t.done) return false;
      if (scope === 'done' && !t.done) return false;
      if (subjectFilter !== 'all') {
        const subj = getNoteSubject(t, slots);
        if (normalizeSubject(subj) !== normalizeSubject(subjectFilter)) return false;
      }
      return true;
    });
  }, [sortedAll, scope, subjectFilter, slots]);

  // Initialize selection each time the modal opens, respecting the current page filters
  useEffect(() => {
    if (!open) return undefined;
    const nextScope = initialStatus === 'done' ? 'done' : 'todo';
    const nextSubject = initialSubjectFilter || 'all';
    setScope(nextScope);
    setSubjectFilter(nextSubject);
    setCopied(false);
    setCopyError('');

    const initialSelected = sortedAll
      .filter(t => {
        if (nextScope === 'todo' && t.done) return false;
        if (nextScope === 'done' && !t.done) return false;
        if (initialTypeFilter !== 'all' && t.kind !== initialTypeFilter) return false;
        if (nextSubject !== 'all') {
          const subj = getNoteSubject(t, slots);
          if (normalizeSubject(subj) !== normalizeSubject(nextSubject)) return false;
        }
        return true;
      })
      .map(t => t.id);

    setSelectedIds(new Set(initialSelected));
    return undefined;
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const selectedVisibleTasks = useMemo(
    () => visibleTasks.filter(t => selectedIds.has(t.id)),
    [visibleTasks, selectedIds]
  );

  const outputText = useMemo(
    () => formatTasksForLlm(selectedVisibleTasks, {
      slots,
      attachmentsByNote,
      groupBy,
      includeHeader,
      includeAttachments,
      todayIso,
      tomorrowIso,
    }),
    [selectedVisibleTasks, slots, attachmentsByNote, groupBy, includeHeader, includeAttachments, todayIso, tomorrowIso]
  );

  const allVisibleSelected = visibleTasks.length > 0 && selectedVisibleTasks.length === visibleTasks.length;

  const toggleTask = (id) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setCopied(false);
    setCopyError('');
  };

  const selectAllVisible = () => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      for (const t of visibleTasks) next.add(t.id);
      return next;
    });
    setCopied(false);
    setCopyError('');
  };

  const clearVisible = () => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      for (const t of visibleTasks) next.delete(t.id);
      return next;
    });
    setCopied(false);
    setCopyError('');
  };

  const handleScopeChange = (nextScope) => {
    setScope(nextScope);
    // Keep UX effortless: when switching tab, auto-select matching tasks in the new view
    const ids = sortedAll
      .filter(t => {
        if (nextScope === 'todo' && t.done) return false;
        if (nextScope === 'done' && !t.done) return false;
        if (subjectFilter !== 'all') {
          const subj = getNoteSubject(t, slots);
          if (normalizeSubject(subj) !== normalizeSubject(subjectFilter)) return false;
        }
        return true;
      })
      .map(t => t.id);
    setSelectedIds(new Set(ids));
    setCopied(false);
    setCopyError('');
  };

  const handleCopy = async () => {
    if (!outputText) return;
    setCopyError('');
    const ok = await copyTextToClipboard(outputText);
    if (!ok) {
      setCopyError('Copia automatica non riuscita: seleziona il testo nel riquadro e premi Ctrl+C.');
      return;
    }
    setCopied(true);
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = setTimeout(() => setCopied(false), 2000);
  };

  useConfirmShortcut(handleCopy, open && Boolean(outputText));

  if (!open) return null;

  return (
    <ModalOverlay onBackdropClick={onClose} className="overlay !items-center !p-2 sm:!p-5 !z-[135]">
      <ModalPanel
        role="dialog"
        ariaLabel="Copia compiti come testo"
        className="w-full max-w-4xl max-h-[92dvh] flex flex-col rounded-3xl bg-surface-container-low border border-outline-variant shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-4 sm:px-6 py-3.5 border-b border-outline-variant bg-surface-container shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-primary-container text-on-primary-container flex items-center justify-center shrink-0">
              <span className="icon text-[20px]">content_copy</span>
            </div>
            <div className="min-w-0">
              <h2 className="font-display font-bold text-base sm:text-lg text-on-surface leading-tight truncate">
                Copia compiti come testo
              </h2>
              <div className="text-[11.5px] text-on-surface-variant truncate">
                Scegli cosa includere e incolla direttamente in un LLM o chat
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi finestra copia compiti"
            className="btn-icon w-9 h-9 shrink-0"
          >
            <span className="icon text-[20px]">close</span>
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto grid grid-cols-1 md:grid-cols-[1.08fr_1fr] divide-y md:divide-y-0 md:divide-x divide-outline-variant">
          {/* Left column: task picker */}
          <div className="flex flex-col min-h-0 p-4 sm:p-5 gap-3">
            {/* Scope + Subject controls */}
            <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="inline-flex items-center p-1 rounded-full bg-surface-container-highest">
                {[
                  { id: 'todo', label: 'Da fare' },
                  { id: 'done', label: 'Completati' },
                  { id: 'all', label: 'Tutti' },
                ].map(opt => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleScopeChange(opt.id)}
                    className={`relative px-3 py-1 min-h-[32px] rounded-full text-xs font-semibold transition-colors whitespace-nowrap ${
                      scope === opt.id ? 'text-primary' : 'text-on-surface-variant hover:text-on-surface'
                    }`}
                  >
                    {scope === opt.id && (
                      <SlidingPill
                        layoutId="copy-tasks-scope-pill"
                        className="absolute inset-0 rounded-full bg-surface-container-lowest shadow-xs"
                      />
                    )}
                    <span className="relative z-10">{opt.label}</span>
                  </button>
                ))}
              </div>

              {subjects.length > 1 && (
                <select
                  aria-label="Filtra compiti da copiare per materia"
                  value={subjectFilter}
                  onChange={e => setSubjectFilter(e.target.value)}
                  className="w-auto min-w-[130px] max-w-[180px] py-1.5 px-3 pr-7 text-xs font-semibold rounded-full bg-surface-container-lowest border border-outline-variant"
                  style={{ minHeight: 34 }}
                >
                  <option value="all">Tutte le materie</option>
                  {subjects.map(s => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              )}
            </div>

            {/* Select all / clear bar */}
            <div className="flex items-center justify-between gap-2 px-0.5 shrink-0">
              <span
                data-testid="copy-tasks-selected-count"
                className="font-mono text-[11px] font-bold text-on-surface-variant tabular-nums"
              >
                {selectedVisibleTasks.length} / {visibleTasks.length} selezionati
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={visibleTasks.length === 0 || allVisibleSelected}
                  onClick={selectAllVisible}
                  className="text-xs font-semibold text-primary hover:underline disabled:opacity-40 disabled:no-underline"
                >
                  Seleziona tutti
                </button>
                <span className="text-outline-variant" aria-hidden="true">·</span>
                <button
                  type="button"
                  disabled={selectedVisibleTasks.length === 0}
                  onClick={clearVisible}
                  className="text-xs font-semibold text-on-surface-variant hover:text-on-surface hover:underline disabled:opacity-40 disabled:no-underline"
                >
                  Deseleziona
                </button>
              </div>
            </div>

            {/* Scrollable checklist */}
            <div className="space-y-2 max-h-[260px] md:max-h-[380px] overflow-y-auto pr-1">
              {visibleTasks.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-outline-variant py-8 px-4 text-center text-sm text-on-surface-variant">
                  Nessun compito o verifica disponibile con questi filtri.
                </div>
              ) : (
                visibleTasks.map(t => {
                  const checked = selectedIds.has(t.id);
                  const subj = getNoteSubject(t, slots);
                  const dotColor = subj ? colorBySubject.get(normalizeSubject(subj)) : null;
                  const attCount = attachmentsByNote?.get(Number(t.id))?.length || 0;
                  const isOverdue = Boolean(!t.done && t.note_date && todayIso && t.note_date < todayIso);
                  return (
                    <label
                      key={t.id}
                      data-testid={`copy-task-option-${t.id}`}
                      className={`flex items-start gap-2.5 rounded-2xl px-3 py-2.5 border cursor-pointer transition-colors ${
                        checked
                          ? 'bg-primary-container/35 border-primary/45 text-on-surface'
                          : 'bg-surface-container-lowest border-outline-variant/70 text-on-surface-variant hover:border-outline'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleTask(t.id)}
                        className="mt-1 w-4 h-4 accent-primary rounded shrink-0 cursor-pointer"
                      />
                      <div className="min-w-0 flex-1">
                        <div className={`text-[13.5px] font-medium leading-snug break-words text-on-surface ${t.done ? 'line-through opacity-75' : ''}`}>
                          {t.content}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-mono text-[10.5px] text-on-surface-variant tabular-nums">
                          <span className={t.kind === 'test' ? 'font-bold text-error' : ''}>
                            {TASK_KINDS[t.kind]?.short || 'COMPITO'}
                          </span>
                          {subj && (
                            <span className="inline-flex items-center gap-1">
                              {dotColor && (
                                <span
                                  aria-hidden="true"
                                  className="inline-block w-1.5 h-1.5 rounded-full"
                                  style={{ background: dotColor }}
                                />
                              )}
                              {subj}
                            </span>
                          )}
                          <span>· {formatShortDate(t.note_date)}</span>
                          {t.hour ? <span>· {t.hour}ª ora</span> : null}
                          {isOverdue && <span className="text-error font-bold">· SCADUTO</span>}
                          {attCount > 0 && (
                            <span className="inline-flex items-center gap-0.5">
                              · <span className="icon text-[12px]">attach_file</span>{attCount}
                            </span>
                          )}
                        </div>
                      </div>
                    </label>
                  );
                })
              )}
            </div>
          </div>

          {/* Right column: options + live preview */}
          <div className="flex flex-col min-h-0 p-4 sm:p-5 gap-3 bg-surface-container-lowest/40">
            <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
              <span className="font-mono text-[11px] font-bold tracking-[0.08em] uppercase text-on-surface-variant">
                Anteprima testo
              </span>
              <div className="inline-flex items-center p-0.5 rounded-full bg-surface-container-highest">
                {[
                  { id: 'date', label: 'Per data' },
                  { id: 'subject', label: 'Per materia' },
                ].map(opt => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setGroupBy(opt.id)}
                    className={`relative px-2.5 py-1 min-h-[28px] rounded-full text-[11.5px] font-semibold transition-colors whitespace-nowrap ${
                      groupBy === opt.id ? 'text-primary' : 'text-on-surface-variant hover:text-on-surface'
                    }`}
                  >
                    {groupBy === opt.id && (
                      <SlidingPill
                        layoutId="copy-tasks-group-pill"
                        className="absolute inset-0 rounded-full bg-surface-container-lowest shadow-xs"
                      />
                    )}
                    <span className="relative z-10">{opt.label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-on-surface-variant shrink-0">
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeHeader}
                  onChange={e => setIncludeHeader(e.target.checked)}
                  className="w-3.5 h-3.5 accent-primary rounded cursor-pointer"
                />
                Intestazione con data
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeAttachments}
                  onChange={e => setIncludeAttachments(e.target.checked)}
                  className="w-3.5 h-3.5 accent-primary rounded cursor-pointer"
                />
                Nomi allegati
              </label>
            </div>

            <textarea
              readOnly
              aria-label="Testo ordinato pronto da copiare"
              data-testid="copy-tasks-preview"
              value={outputText}
              placeholder="Seleziona almeno un compito o una verifica per vedere l'anteprima del testo."
              onFocus={e => e.currentTarget.select()}
              className="flex-1 min-h-[190px] md:min-h-[300px] w-full resize-none rounded-2xl border border-outline-variant bg-surface-container-lowest p-3.5 font-mono text-[12px] leading-relaxed text-on-surface focus:outline-none focus:border-primary"
            />

            {copyError && (
              <div className="text-xs text-error font-medium">{copyError}</div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 px-4 sm:px-6 py-3 border-t border-outline-variant bg-surface-container shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="btn-tonal px-4 py-2 text-sm min-h-[42px]"
          >
            Chiudi
          </button>

          <button
            type="button"
            data-testid="copy-tasks-confirm-btn"
            disabled={!outputText}
            onClick={handleCopy}
            className="btn-primary px-5 py-2 text-sm min-h-[42px] disabled:opacity-45"
          >
            <span className="icon text-[18px]">{copied ? 'check' : 'content_copy'}</span>
            <span>{copied ? 'Copiato!' : 'Copia testo'}</span>
            {!copied && <ShortcutKbdHint />}
          </button>
        </div>
      </ModalPanel>
    </ModalOverlay>
  );
}
