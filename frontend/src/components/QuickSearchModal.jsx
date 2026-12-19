import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { fromIso, isTask, TASK_KINDS } from '../utils/dates.js';
import { getNoteSubject } from '../utils/tasks.js';
import { getUniqueSubjects } from '../utils/materials.js';
import { getContrastText } from '../constants/colors.js';
import { DIALOG_VARIANTS, OVERLAY_VARIANTS, SPRING_SNAPPY } from './motion.jsx';

function Icon({ name, size = 18, filled = false, className = '' }) {
  return (
    <span
      aria-hidden="true"
      className={`icon${filled ? ' filled' : ''} ${className}`}
      style={{ fontSize: size }}
    >
      {name}
    </span>
  );
}

function normalizeQuery(str = '') {
  return String(str)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

export default function QuickSearchModal({
  slots = [],
  notes = [],
  grades = [],
  onClose,
  onSelectNote,
  onSelectSubject,
  onQuickAction,
  onNavigate,
}) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef(null);
  const listRef = useRef(null);

  useEffect(() => {
    const id = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, []);

  const subjects = useMemo(() => getUniqueSubjects(slots), [slots]);

  const gradeCountBySubject = useMemo(() => {
    const map = new Map();
    for (const g of grades) {
      const key = normalizeQuery(g.subject);
      map.set(key, (map.get(key) || 0) + 1);
    }
    return map;
  }, [grades]);

  const lessonCountBySubject = useMemo(() => {
    const map = new Map();
    for (const s of slots) {
      if (s.slot_type === 'free' || !s.subject) continue;
      const key = normalizeQuery(s.subject);
      map.set(key, (map.get(key) || 0) + 1);
    }
    return map;
  }, [slots]);

  const quickActions = useMemo(() => [
    { id: 'act-test', group: 'Azioni rapide', title: 'Nuova verifica', subtitle: 'Aggiungi una verifica in calendario', icon: 'quiz', tone: 'test', run: () => onQuickAction?.('test') },
    { id: 'act-hw', group: 'Azioni rapide', title: 'Nuovo compito', subtitle: 'Aggiungi un compito per data', icon: 'assignment', tone: 'homework', run: () => onQuickAction?.('homework') },
    { id: 'act-note', group: 'Azioni rapide', title: 'Nuova nota', subtitle: 'Appunto veloce su una lezione', icon: 'sticky_note_2', tone: 'neutral', run: () => onQuickAction?.('note') },
    { id: 'act-grade', group: 'Azioni rapide', title: 'Nuovo voto', subtitle: 'Registra un voto e aggiorna la media', icon: 'school', tone: 'primary', run: () => onQuickAction?.('grade') },
    { id: 'act-ai', group: 'Azioni rapide', title: 'Chiedi all\'Assistente AI', subtitle: 'Modifica orario o chiedi aiuto', icon: 'smart_toy', tone: 'primary', run: () => onQuickAction?.('ai') },
    { id: 'nav-today', group: 'Viste', title: 'Vai a Oggi', subtitle: 'Lezioni di oggi e campanella live', icon: 'today', tone: 'neutral', run: () => onNavigate?.('today') },
    { id: 'nav-week', group: 'Viste', title: 'Vai a Orario settimanale', subtitle: 'Griglia completa della settimana', icon: 'calendar_view_week', tone: 'neutral', run: () => onNavigate?.('week') },
    { id: 'nav-tasks', group: 'Viste', title: 'Vai a Compiti', subtitle: 'Scadenze, verifiche e cose da fare', icon: 'checklist', tone: 'neutral', run: () => onNavigate?.('tasks') },
    { id: 'nav-backpack', group: 'Viste', title: 'Vai a Zaino', subtitle: 'Materiale da portare e checklist', icon: 'backpack', tone: 'neutral', run: () => onNavigate?.('backpack') },
    { id: 'nav-stats', group: 'Viste', title: 'Vai a Statistiche e Voti', subtitle: 'Medie, ore di lezione e assenze', icon: 'bar_chart', tone: 'neutral', run: () => onNavigate?.('stats') },
  ], [onQuickAction, onNavigate]);

  const sections = useMemo(() => {
    const q = normalizeQuery(query);
    const matches = (fields) => !q || fields.some(f => normalizeQuery(f).includes(q));

    const out = [];

    // 1. Verifiche e Compiti (pending first, then done, sorted by nearest date)
    const sortedNotes = [...notes].sort((a, b) => {
      const aDone = isTask(a) && a.done ? 1 : 0;
      const bDone = isTask(b) && b.done ? 1 : 0;
      if (aDone !== bDone) return aDone - bDone;
      if (a.note_date && b.note_date) return a.note_date.localeCompare(b.note_date);
      if (a.note_date) return -1;
      if (b.note_date) return 1;
      return (b.id || 0) - (a.id || 0);
    });

    const noteItems = sortedNotes
      .filter(n => {
        const subj = getNoteSubject(n, slots) || '';
        const kLabel = TASK_KINDS[n.kind || 'note']?.label || 'Nota';
        return matches([n.content, subj, kLabel, n.day, n.note_date]);
      })
      .slice(0, q ? 8 : 5)
      .map(n => {
        const kind = n.kind || 'note';
        const subj = getNoteSubject(n, slots) || '';
        const dateStr = n.note_date
          ? fromIso(n.note_date).toLocaleDateString('it-IT', { weekday: 'short', day: '2-digit', month: 'short' })
          : n.day || 'Senza data';
        const meta = [TASK_KINDS[kind]?.short || 'Nota', subj, dateStr, isTask(n) && n.done ? 'Fatto' : null]
          .filter(Boolean)
          .join(' · ');
        return {
          id: `note-${n.id}`,
          title: n.content,
          subtitle: meta,
          icon: TASK_KINDS[kind]?.icon || 'sticky_note_2',
          tone: kind === 'test' ? 'test' : kind === 'homework' ? 'homework' : 'neutral',
          done: isTask(n) && n.done,
          run: () => onSelectNote?.(n),
        };
      });

    if (noteItems.length > 0) {
      out.push({ label: q ? 'Compiti, verifiche e note' : 'Prossime scadenze e note', items: noteItems });
    }

    // 2. Materie
    const subjectItems = subjects
      .filter(s => matches([s.subject, ...(slots.filter(sl => normalizeQuery(sl.subject) === normalizeQuery(s.subject)).map(sl => sl.room))]))
      .slice(0, q ? 8 : 5)
      .map(s => {
        const key = normalizeQuery(s.subject);
        const lCount = lessonCountBySubject.get(key) || 0;
        const gCount = gradeCountBySubject.get(key) || 0;
        const meta = [
          `${lCount} ${lCount === 1 ? 'ora' : 'ore'}/sett`,
          gCount > 0 ? `${gCount} ${gCount === 1 ? 'voto' : 'voti'}` : null,
        ].filter(Boolean).join(' · ');
        return {
          id: `subj-${s.subject}`,
          title: s.subject,
          subtitle: meta,
          color: s.color,
          icon: 'menu_book',
          tone: 'subject',
          run: () => onSelectSubject?.(s.subject),
        };
      });

    if (subjectItems.length > 0) {
      out.push({ label: 'Materie', items: subjectItems });
    }

    // 3. Azioni rapide & Viste
    const filteredActions = quickActions
      .filter(a => matches([a.title, a.subtitle, a.group]))
      .slice(0, q ? 6 : 5);

    if (filteredActions.length > 0) {
      out.push({ label: 'Azioni e viste', items: filteredActions });
    }

    return out;
  }, [query, notes, slots, subjects, gradeCountBySubject, lessonCountBySubject, quickActions, onSelectNote, onSelectSubject]);

  const flatItems = useMemo(() => sections.flatMap(s => s.items), [sections]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (activeIndex === 0) {
      if (listRef.current) listRef.current.scrollTop = 0;
      return;
    }
    const el = listRef.current?.querySelector(`[data-idx="${activeIndex}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  const runItem = (item) => {
    if (!item) return;
    onClose?.();
    item.run?.();
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose?.();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (flatItems.length) setActiveIndex(i => (i + 1) % flatItems.length);
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (flatItems.length) setActiveIndex(i => (i - 1 + flatItems.length) % flatItems.length);
      return;
    }
    if (e.key === 'Enter' && flatItems[activeIndex]) {
      e.preventDefault();
      runItem(flatItems[activeIndex]);
    }
  };

  let runningIdx = 0;

  return (
    <motion.div
      className="fixed inset-0 z-[120] bg-[#100c15]/55 backdrop-blur-sm flex items-start justify-center px-4 pt-[12vh] pb-6"
      variants={OVERLAY_VARIANTS}
      initial="hidden"
      animate="visible"
      exit="exit"
      onClick={e => { if (e.target === e.currentTarget) onClose?.(); }}
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-label="Ricerca rapida"
        data-testid="quick-search-modal"
        variants={DIALOG_VARIANTS}
        initial="hidden"
        animate="visible"
        exit="exit"
        onKeyDown={handleKeyDown}
        className="w-full max-w-xl rounded-3xl bg-surface-container-lowest border border-outline-variant shadow-2xl overflow-hidden flex flex-col max-h-[72vh]"
      >
        {/* Search Input Row */}
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-outline-variant/80 focus-within:border-primary/60 transition-colors">
          <Icon name="search" size={22} className="text-on-surface-variant shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Cerca compiti, verifiche, materie o azioni..."
            aria-label="Cerca compiti, verifiche, materie o azioni"
            data-testid="quick-search-input"
            className="quick-search-input flex-1 text-[15px] text-on-surface placeholder:text-on-surface-variant/70"
          />
          {query && (
            <button
              type="button"
              onClick={() => { setQuery(''); inputRef.current?.focus(); }}
              aria-label="Cancella ricerca"
              className="w-7 h-7 rounded-full flex items-center justify-center text-on-surface-variant hover:bg-surface-container transition-colors"
            >
              <Icon name="close" size={16} />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi ricerca rapida"
            className="hidden sm:inline-flex items-center justify-center font-mono text-[11px] font-semibold text-on-surface-variant bg-surface-container border border-outline-variant/70 rounded-lg px-2 py-1 hover:bg-surface-container-high transition-colors"
          >
            Esc
          </button>
        </div>

        {/* Results */}
        <div ref={listRef} className="overflow-y-auto px-2.5 pt-3 pb-2.5 space-y-3 flex-1">
          {sections.length === 0 ? (
            <div className="py-12 px-4 text-center">
              <div className="w-12 h-12 rounded-2xl bg-surface-container text-on-surface-variant flex items-center justify-center mx-auto mb-3">
                <Icon name="search_off" size={24} />
              </div>
              <p className="text-sm font-semibold text-on-surface">Nessun risultato per &ldquo;{query}&rdquo;</p>
              <p className="text-xs text-on-surface-variant mt-1">
                Prova con il nome di una materia, un compito o un&apos;azione rapida.
              </p>
            </div>
          ) : (
            <AnimatePresence initial={false}>
              {sections.map(sec => (
                <div key={sec.label} className="space-y-1">
                  <div className="px-3 pt-1 pb-0.5 text-[11px] font-semibold text-on-surface-variant tracking-wide">
                    {sec.label}
                  </div>
                  {sec.items.map(item => {
                    const idx = runningIdx++;
                    const active = idx === activeIndex;
                    const badgeStyle = item.tone === 'test'
                      ? { background: 'var(--test-container)', color: 'var(--on-test-container)' }
                      : item.tone === 'homework'
                        ? { background: 'var(--homework-container)', color: 'var(--on-homework-container)' }
                        : item.tone === 'primary'
                          ? { background: 'var(--primary-container)', color: 'var(--on-primary-container)' }
                          : item.tone === 'subject' && item.color
                            ? { background: item.color, color: getContrastText(item.color) }
                            : undefined;

                    return (
                      <motion.button
                        key={item.id}
                        type="button"
                        data-idx={idx}
                        data-testid={`quick-search-item-${item.id}`}
                        whileTap={{ scale: 0.985 }}
                        transition={SPRING_SNAPPY}
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={() => runItem(item)}
                        className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-2xl text-left transition-colors ${
                          active
                            ? 'bg-secondary-container/75 text-on-surface'
                            : 'hover:bg-surface-container text-on-surface'
                        }`}
                      >
                        <span
                          className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                            badgeStyle ? '' : 'bg-surface-container-high text-on-surface-variant'
                          }`}
                          style={badgeStyle}
                        >
                          {item.tone === 'subject' && item.color ? (
                            <span className="font-display text-sm font-bold leading-none drop-shadow-sm">
                              {item.title.slice(0, 1).toUpperCase()}
                            </span>
                          ) : (
                            <Icon name={item.icon} size={18} />
                          )}
                        </span>

                        <div className="flex-1 min-w-0">
                          <div className={`text-sm font-semibold truncate ${item.done ? 'line-through opacity-65' : ''}`}>
                            {item.title}
                          </div>
                          <div className="text-xs text-on-surface-variant truncate tabular-nums">
                            {item.subtitle}
                          </div>
                        </div>

                        <Icon
                          name="arrow_forward"
                          size={16}
                          className={`shrink-0 transition-all duration-150 ${
                            active ? 'text-primary opacity-100 translate-x-0' : 'opacity-0 -translate-x-1'
                          }`}
                        />
                      </motion.button>
                    );
                  })}
                </div>
              ))}
            </AnimatePresence>
          )}
        </div>

        {/* Footer keyboard hints */}
        <div className="hidden sm:flex items-center justify-between px-4 py-2.5 border-t border-outline-variant/70 bg-surface-container-low/60 text-[11px] text-on-surface-variant">
          <div className="flex items-center gap-4">
            <span><kbd className="font-mono font-semibold text-on-surface">↑↓</kbd> naviga</span>
            <span><kbd className="font-mono font-semibold text-on-surface">↵</kbd> apri</span>
            <span><kbd className="font-mono font-semibold text-on-surface">Esc</kbd> chiudi</span>
          </div>
          <span className="tabular-nums">{flatItems.length} risultati</span>
        </div>
      </motion.div>
    </motion.div>
  );
}
