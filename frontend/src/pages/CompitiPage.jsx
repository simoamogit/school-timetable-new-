import { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { addDays, fromIso, toIso, todayIso, TASK_KINDS, isTask } from '../utils/dates.js';
import { getWeekBounds } from '../utils/weeks.js';
import { getUniqueSubjects, normalizeSubject } from '../utils/materials.js';
import {
  computeRescheduleTarget,
  getNoteSubject,
  groupTasksByHorizon,
  summarizeTasks,
} from '../utils/tasks.js';
import { useConfirm } from '../components/ConfirmProvider.jsx';
import AttachmentsStrip from '../components/AttachmentsStrip.jsx';
import CopyTasksModal from '../components/CopyTasksModal.jsx';
import { groupAttachmentsByNote } from '../utils/attachments.js';
import {
  LAST_COMPITI_TAB_KEY,
  VALID_COMPITI_TABS,
  readStoredTab,
  writeStoredTab,
} from '../utils/navigationState.js';
import { CheckPop, EASE_OUT, SlidingPill, SPRING_SNAPPY } from '../components/motion.jsx';

function formatTaskDate(iso) {
  if (!iso) return '';
  const dt = fromIso(iso);
  const wd = dt.toLocaleDateString('it-IT', { weekday: 'short' }).replace('.', '');
  const d = dt.toLocaleDateString('it-IT', { day: 'numeric', month: 'short' }).replace('.', '');
  return `${wd.charAt(0).toUpperCase() + wd.slice(1)} ${d}`;
}

const HORIZON_SECTIONS = [
  { key: 'overdue', label: 'IN RITARDO', tone: 'error' },
  { key: 'today', label: 'OGGI', tone: 'primary' },
  { key: 'tomorrow', label: 'DOMANI', tone: 'default' },
  { key: 'thisWeek', label: 'QUESTA SETTIMANA', tone: 'default' },
  { key: 'later', label: 'PROSSIMAMENTE', tone: 'default' },
  { key: 'undated', label: 'SENZA DATA', tone: 'muted' },
];

export default function CompitiPage({
  settings,
  slots = [],
  notes = [],
  attachments = [],
  hiddenHours = [],
  extraHours = 0,
  onToggleTask,
  onQuickAdd,
  onEditNote,
  onRescheduleNote,
  onDeleteNote,
  onRegisterGrade,
  onPreviewAttachment,
}) {
  const confirmDialog = useConfirm();
  const [statusTab, setStatusTab] = useState(
    () => readStoredTab(LAST_COMPITI_TAB_KEY, VALID_COMPITI_TABS) || 'todo'
  ); // 'todo' | 'done'
  const chooseStatusTab = (next) => {
    writeStoredTab(LAST_COMPITI_TAB_KEY, next, VALID_COMPITI_TABS);
    setStatusTab(next);
  };
  const [typeFilter, setTypeFilter] = useState('all'); // 'all' | 'test' | 'homework'
  const [subjectFilter, setSubjectFilter] = useState('all');
  const [busyId, setBusyId] = useState(null);
  const [copyModalOpen, setCopyModalOpen] = useState(false);

  const today = todayIso();
  const tomorrow = useMemo(() => toIso(addDays(new Date(), 1)), []);
  const weekEnd = useMemo(() => getWeekBounds(0).endIso, []);
  const schoolDays = settings?.schoolDays || [];
  const maxHour = Math.min((settings?.hoursPerDay || 6) + extraHours, 10);
  const availableHours = useMemo(
    () => Array.from({ length: maxHour }, (_, i) => i + 1).filter(h => !hiddenHours.includes(h)),
    [maxHour, hiddenHours]
  );

  const uniqueSubjects = useMemo(() => getUniqueSubjects(slots), [slots]);
  const colorBySubject = useMemo(() => {
    const map = new Map();
    for (const s of uniqueSubjects) map.set(normalizeSubject(s.subject), s.color);
    return map;
  }, [uniqueSubjects]);

  const attachmentsByNote = useMemo(() => groupAttachmentsByNote(attachments), [attachments]);
  const allTasks = useMemo(() => notes.filter(isTask), [notes]);
  const summary = useMemo(
    () => summarizeTasks(allTasks, { todayIso: today, tomorrowIso: tomorrow }),
    [allTasks, today, tomorrow]
  );

  const taskSubjects = useMemo(() => {
    const map = new Map();
    for (const t of allTasks) {
      const subj = getNoteSubject(t, slots);
      if (!subj) continue;
      const key = normalizeSubject(subj);
      if (!map.has(key)) map.set(key, subj);
    }
    return [...map.values()].sort((a, b) => a.localeCompare(b, 'it'));
  }, [allTasks, slots]);

  const filteredTasks = useMemo(() => {
    return allTasks.filter(t => {
      if (typeFilter !== 'all' && t.kind !== typeFilter) return false;
      if (subjectFilter !== 'all') {
        const subj = getNoteSubject(t, slots);
        if (normalizeSubject(subj) !== normalizeSubject(subjectFilter)) return false;
      }
      return true;
    });
  }, [allTasks, typeFilter, subjectFilter, slots]);

  const groupedTodo = useMemo(
    () => groupTasksByHorizon(filteredTasks, { todayIso: today, tomorrowIso: tomorrow, weekEndIso: weekEnd }),
    [filteredTasks, today, tomorrow, weekEnd]
  );

  const doneTasks = useMemo(() => {
    return filteredTasks
      .filter(t => t.done)
      .sort((a, b) => (b.note_date || '').localeCompare(a.note_date || '') || new Date(b.created_at) - new Date(a.created_at));
  }, [filteredTasks]);

  const hasActiveFilters = typeFilter !== 'all' || subjectFilter !== 'all';
  const resetFilters = () => { setTypeFilter('all'); setSubjectFilter('all'); };

  const handleReschedule = async (task, mode = 'next_lesson') => {
    if (!onRescheduleNote || busyId === task.id) return;
    const target = computeRescheduleTarget({
      task,
      mode,
      slots,
      hiddenHours,
      schoolDays,
      availableHours,
      todayIso: today,
    });
    if (!target) return;
    setBusyId(task.id);
    try {
      await onRescheduleNote(task.id, {
        content: task.content,
        note_date: target.note_date,
        kind: task.kind,
        day: target.day,
        hour: target.hour,
        subject: target.subject,
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (task) => {
    if (!onDeleteNote || busyId === task.id) return;
    const label = TASK_KINDS[task.kind]?.label?.toLowerCase() || 'attività';
    const ok = await confirmDialog(
      `Eliminare "${task.content}"?`,
      { title: `Eliminare ${label}?`, danger: true, confirmLabel: 'Elimina' }
    );
    if (!ok) return;
    setBusyId(task.id);
    try {
      await onDeleteNote(task.id);
    } finally {
      setBusyId(null);
    }
  };

  const renderTaskCard = (t, { isOverdue = false } = {}) => {
    const subj = getNoteSubject(t, slots);
    const dotColor = subj ? colorBySubject.get(normalizeSubject(subj)) : null;
    const dateText = formatTaskDate(t.note_date);
    const metaParts = [
      TASK_KINDS[t.kind]?.short || 'COMPITO',
      subj || null,
      dateText || null,
      t.hour ? `${t.hour}ª ora` : null,
    ].filter(Boolean);

    return (
      <motion.div
        key={t.id}
        layout
        initial={{ opacity: 0, y: 10, scale: 0.985 }}
        animate={{ opacity: t.done ? 0.65 : 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.14, ease: EASE_OUT } }}
        transition={{ duration: 0.22, ease: EASE_OUT }}
        data-testid={`task-card-${t.id}`}
        className={`rounded-2xl px-3.5 py-3 flex items-start gap-2 ${
          isOverdue ? 'ring-1 ring-error/45' : ''
        }`}
        style={{
          background: `var(--${t.kind}-container)`,
          color: `var(--on-${t.kind}-container)`,
        }}
      >
        {/* 44x44 accessible tap wrapper around task-check */}
        <motion.button
          type="button"
          whileTap={{ scale: 0.84 }}
          transition={SPRING_SNAPPY}
          onClick={() => onToggleTask(t.id, !t.done)}
          aria-label={t.done ? `Segna "${t.content}" come da fare` : `Segna "${t.content}" come completato`}
          className="w-10 h-10 -ml-1.5 -mt-1 flex items-center justify-center shrink-0 rounded-full hover:bg-black/5 dark:hover:bg-white/5"
          style={{ color: 'inherit' }}
        >
          <span className={`task-check${t.done ? ' on' : ''}`}>
            <CheckPop checked={t.done} className="inline-flex">
              {t.done && <span className="icon text-[14px]">check</span>}
            </CheckPop>
          </span>
        </motion.button>

        <div
          className="flex-1 min-w-0 pt-0.5 cursor-pointer"
          onClick={() => onEditNote?.(t)}
        >
          <div className={`text-[15px] font-medium leading-snug break-words ${t.done ? 'line-through' : ''}`}>
            {t.content}
          </div>
          <div className="mt-1 font-mono text-[11px] opacity-85 tabular-nums leading-relaxed">
            {dotColor && (
              <span
                aria-hidden="true"
                className="inline-block w-2 h-2 rounded-full mr-1.5 align-middle -mt-0.5"
                style={{ background: dotColor }}
              />
            )}
            <span>{metaParts.join(' · ')}</span>
            {isOverdue && (
              <span className="font-bold text-error ml-1.5">· IN RITARDO</span>
            )}
          </div>

          <AttachmentsStrip
            compact
            attachments={attachmentsByNote.get(Number(t.id)) || []}
            onPreview={onPreviewAttachment}
          />

          {(() => {
            const canRecordGrade = onRegisterGrade && t.kind === 'test' && (t.done || (t.note_date && t.note_date <= today));
            const canReschedule = onRescheduleNote && !t.done;
            if (!canRecordGrade && !canReschedule) return null;
            return (
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                {canRecordGrade && (
                  <button
                    type="button"
                    data-testid={`task-register-grade-${t.id}`}
                    onClick={e => { e.stopPropagation(); onRegisterGrade(t); }}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-full bg-primary text-on-primary hover:brightness-110 transition min-h-[34px]"
                  >
                    <span className="icon text-[15px]">grade</span>
                    Registra voto
                  </button>
                )}
                {canReschedule && isOverdue && (
                  <>
                    <button
                      type="button"
                      disabled={busyId === t.id}
                      data-testid={`task-postpone-lesson-${t.id}`}
                      onClick={e => { e.stopPropagation(); handleReschedule(t, 'next_lesson'); }}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-full bg-surface-container-lowest text-on-surface border border-outline-variant hover:border-primary transition-colors min-h-[34px]"
                    >
                      <span className="icon text-[15px]">event_repeat</span>
                      Prossima lezione
                    </button>
                    <button
                      type="button"
                      disabled={busyId === t.id}
                      data-testid={`task-postpone-day-${t.id}`}
                      onClick={e => { e.stopPropagation(); handleReschedule(t, 'next_day'); }}
                      className="inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1.5 rounded-full bg-surface-container-lowest/80 text-on-surface border border-outline-variant/80 hover:border-primary transition-colors min-h-[34px]"
                    >
                      <span className="icon text-[14px]">today</span>
                      Domani
                    </button>
                  </>
                )}
                {canReschedule && !isOverdue && (
                  <>
                    <button
                      type="button"
                      disabled={busyId === t.id}
                      data-testid={`task-postpone-day-${t.id}`}
                      onClick={e => { e.stopPropagation(); handleReschedule(t, 'next_day'); }}
                      title={t.note_date && t.note_date > today ? 'Sposta al giorno scolastico successivo' : 'Sposta a domani'}
                      aria-label={`Sposta "${t.content}" al giorno successivo`}
                      className="inline-flex items-center gap-1 text-[11.5px] font-medium px-2.5 py-1 rounded-full bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15 transition-colors min-h-[30px]"
                    >
                      <span className="icon text-[14px]">redo</span>
                      {t.note_date && t.note_date > today ? '+1 gg' : 'Domani'}
                    </button>
                    {subj && (
                      <button
                        type="button"
                        disabled={busyId === t.id}
                        data-testid={`task-postpone-lesson-${t.id}`}
                        onClick={e => { e.stopPropagation(); handleReschedule(t, 'next_lesson'); }}
                        title="Sposta alla prossima lezione di questa materia"
                        aria-label={`Sposta "${t.content}" alla prossima lezione`}
                        className="inline-flex items-center gap-1 text-[11.5px] font-medium px-2.5 py-1 rounded-full bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15 transition-colors min-h-[30px]"
                      >
                        <span className="icon text-[14px]">event_repeat</span>
                        Prossima lezione
                      </button>
                    )}
                  </>
                )}
              </div>
            );
          })()}
        </div>

        <div className="flex items-center shrink-0 -mr-1 -mt-0.5">
          {onEditNote && (
            <button
              type="button"
              onClick={() => onEditNote(t)}
              title="Modifica"
              aria-label={`Modifica ${t.content}`}
              className="btn-icon w-10 h-10 min-w-[40px] min-h-[40px]"
              style={{ color: 'inherit' }}
            >
              <span className="icon text-[18px]">edit</span>
            </button>
          )}
          {onDeleteNote && (
            <button
              type="button"
              disabled={busyId === t.id}
              onClick={() => handleDelete(t)}
              title="Elimina"
              aria-label={`Elimina ${t.content}`}
              className="btn-icon w-10 h-10 min-w-[40px] min-h-[40px]"
              style={{ color: 'inherit' }}
            >
              <span className="icon text-[18px]">delete</span>
            </button>
          )}
        </div>
      </motion.div>
    );
  };

  const activeTotalFiltered = HORIZON_SECTIONS.reduce((acc, s) => acc + groupedTodo[s.key].length, 0);

  return (
    <div className="w-full max-w-4xl mx-auto">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3 mb-5">
        <div>
          <div className="font-mono text-[11px] font-bold tracking-[0.12em] text-primary uppercase mb-1">
            AGENDA SCOLASTICA
          </div>
          <h1 className="font-display font-bold text-2xl sm:text-[32px] leading-tight text-on-surface">
            Compiti e Verifiche
          </h1>
          <div className="font-mono text-xs text-on-surface-variant mt-1 tabular-nums">
            {summary.todoCount === 0
              ? 'Nessuna attività in sospeso'
              : `${summary.homeworkCount} ${summary.homeworkCount === 1 ? 'compito' : 'compiti'} · ${summary.testsCount} ${summary.testsCount === 1 ? 'verifica' : 'verifiche'}`}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {allTasks.length > 0 && (
            <button
              type="button"
              data-testid="compiti-copy-btn"
              onClick={() => setCopyModalOpen(true)}
              className="btn-tonal min-h-[44px] px-4 py-2.5 text-sm whitespace-nowrap shrink-0"
            >
              <span className="icon text-[18px]">content_copy</span>
              Copia testo
            </button>
          )}
          {onQuickAdd && (
            <button
              type="button"
              data-testid="compiti-add-btn"
              onClick={() => onQuickAdd(typeFilter === 'test' ? 'test' : 'homework', subjectFilter !== 'all' ? subjectFilter : '')}
              className="btn-primary min-h-[44px] px-5 py-2.5 text-sm whitespace-nowrap shrink-0"
            >
              <span className="icon text-[19px]">add</span>
              Aggiungi
            </button>
          )}
        </div>
      </div>

      {/* Overdue Attention Callout */}
      <AnimatePresence initial={false}>
        {statusTab === 'todo' && summary.overdueCount > 0 && (
          <motion.div
            key="overdue-callout"
            initial={{ opacity: 0, y: -8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.98 }}
            transition={{ duration: 0.2, ease: EASE_OUT }}
            data-testid="overdue-callout"
            className="rounded-2xl px-4 py-3 mb-5 bg-error-container text-on-error-container flex items-center gap-3"
          >
            <span className="icon text-[20px] shrink-0">warning</span>
            <div className="text-xs sm:text-sm font-medium">
              Hai <strong>{summary.overdueCount}</strong> {summary.overdueCount === 1 ? 'attività scaduta' : 'attività scadute'}: spuntala se completata oppure spostala alla prossima lezione.
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Filter & View Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div className="inline-flex items-center p-1 rounded-full bg-surface-container-highest">
          {[
            { id: 'todo', label: `Da fare (${summary.todoCount})` },
            { id: 'done', label: `Completati (${summary.doneCount})` },
          ].map(opt => (
            <button
              key={opt.id}
              type="button"
              onClick={() => chooseStatusTab(opt.id)}
              className={`relative px-3.5 py-1.5 min-h-[36px] rounded-full text-xs font-semibold transition-colors tabular-nums whitespace-nowrap ${
                statusTab === opt.id ? 'text-primary' : 'text-on-surface-variant hover:text-on-surface'
              }`}
            >
              {statusTab === opt.id && (
                <SlidingPill
                  layoutId="compiti-status-pill"
                  className="absolute inset-0 rounded-full bg-surface-container-lowest shadow-xs"
                />
              )}
              <span className="relative z-10">{opt.label}</span>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center p-1 rounded-full bg-surface-container-highest">
            {[
              { id: 'all', label: 'Tutti' },
              { id: 'test', label: 'Verifiche' },
              { id: 'homework', label: 'Compiti' },
            ].map(f => (
              <button
                key={f.id}
                type="button"
                onClick={() => setTypeFilter(f.id)}
                className={`relative px-3 py-1.5 min-h-[34px] rounded-full text-xs font-semibold transition-colors whitespace-nowrap ${
                  typeFilter === f.id ? 'text-primary' : 'text-on-surface-variant hover:text-on-surface'
                }`}
              >
                {typeFilter === f.id && (
                  <SlidingPill
                    layoutId="compiti-type-pill"
                    className="absolute inset-0 rounded-full bg-surface-container-lowest shadow-xs"
                  />
                )}
                <span className="relative z-10">{f.label}</span>
              </button>
            ))}
          </div>

          {taskSubjects.length > 1 && (
            <select
              aria-label="Filtra per materia"
              value={subjectFilter}
              onChange={e => setSubjectFilter(e.target.value)}
              className="w-auto min-w-[140px] max-w-[200px] py-2 px-3 pr-8 text-xs font-semibold rounded-full bg-surface-container-lowest border border-outline-variant"
              style={{ minHeight: 38 }}
            >
              <option value="all">Tutte le materie</option>
              {taskSubjects.map(s => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* Main List */}
      {statusTab === 'todo' ? (
        activeTotalFiltered === 0 ? (
          <div className="rounded-3xl bg-surface-container-low border border-dashed border-outline-variant py-12 px-6 text-center">
            <div className="w-12 h-12 rounded-2xl bg-secondary-container text-on-secondary-container mx-auto mb-3 flex items-center justify-center">
              <span className="icon text-[24px]">{hasActiveFilters ? 'filter_list_off' : 'task_alt'}</span>
            </div>
            <div className="font-display font-bold text-lg text-on-surface mb-1">
              {hasActiveFilters ? 'Nessuna attività con questi filtri' : 'Tutto in regola!'}
            </div>
            <div className="text-sm text-on-surface-variant mb-4">
              {hasActiveFilters
                ? 'Prova a rimuovere i filtri per vedere tutti i compiti e le verifiche.'
                : 'Non hai compiti o verifiche da completare.'}
            </div>
            {hasActiveFilters ? (
              <button type="button" onClick={resetFilters} className="btn-tonal px-5 py-2.5 text-sm">
                Mostra tutti
              </button>
            ) : onQuickAdd ? (
              <button type="button" onClick={() => onQuickAdd('homework')} className="btn-primary px-5 py-2.5 text-sm">
                <span className="icon text-[18px]">add</span>
                Aggiungi compito o verifica
              </button>
            ) : null}
          </div>
        ) : (
          <div className="space-y-6">
            {HORIZON_SECTIONS.map(sec => {
              const items = groupedTodo[sec.key];
              if (!items || items.length === 0) return null;
              return (
                <section key={sec.key} aria-label={sec.label}>
                  <div className="flex items-center justify-between gap-2 mb-2.5 px-0.5">
                    <h2
                      className={`font-mono text-[11px] font-bold tracking-[0.12em] uppercase ${
                        sec.tone === 'error'
                          ? 'text-error'
                          : sec.tone === 'primary'
                            ? 'text-primary'
                            : 'text-on-surface-variant'
                      }`}
                    >
                      {sec.label} ({items.length})
                    </h2>
                  </div>
                  <div className="space-y-2.5">
                    <AnimatePresence initial={false}>
                      {items.map(t => renderTaskCard(t, { isOverdue: sec.key === 'overdue' }))}
                    </AnimatePresence>
                  </div>
                </section>
              );
            })}
          </div>
        )
      ) : doneTasks.length === 0 ? (
        <div className="rounded-3xl bg-surface-container-low border border-dashed border-outline-variant py-12 px-6 text-center">
          <div className="w-12 h-12 rounded-2xl bg-surface-container text-on-surface-variant mx-auto mb-3 flex items-center justify-center">
            <span className="icon text-[24px]">inventory_2</span>
          </div>
          <div className="font-display font-bold text-lg text-on-surface mb-1">
            {hasActiveFilters ? 'Nessun completato con questi filtri' : 'Ancora nessun compito completato'}
          </div>
          <div className="text-sm text-on-surface-variant">
            {hasActiveFilters ? 'Prova a cambiare filtro.' : 'Quando spunti un compito o una verifica completata, la ritrovi qui.'}
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          <AnimatePresence initial={false}>
            {doneTasks.map(t => renderTaskCard(t))}
          </AnimatePresence>
        </div>
      )}

      <CopyTasksModal
        open={copyModalOpen}
        onClose={() => setCopyModalOpen(false)}
        allTasks={allTasks}
        slots={slots}
        attachmentsByNote={attachmentsByNote}
        colorBySubject={colorBySubject}
        todayIso={today}
        tomorrowIso={tomorrow}
        initialStatus={statusTab}
        initialTypeFilter={typeFilter}
        initialSubjectFilter={subjectFilter}
      />
    </div>
  );
}
