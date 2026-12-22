import { useState, useMemo } from 'react';
import DatePicker from './DatePicker.jsx';
import { addDays, dayName, fromIso, toIso, TASK_KINDS } from '../utils/dates.js';
import { getUniqueSubjects, normalizeSubject } from '../utils/materials.js';
import {
  RECURRENCE_OPTIONS,
  generateRecurringDates,
  getNoteSubject,
  getSubjectDays,
  getUpcomingLessonDates,
  nextLessonDate,
  resolveTaskPlacement,
} from '../utils/tasks.js';
import { useConfirm } from './ConfirmProvider.jsx';
import { getContrastText } from '../constants/colors.js';
import { ModalOverlay, ModalPanel } from './motion.jsx';
import AttachmentsStrip from './AttachmentsStrip.jsx';
import { ShortcutKbdHint, useConfirmShortcut } from '../hooks/useConfirmShortcut.jsx';

function defaultDay(schoolDays) {
  const today = new Date();
  for (let i = 1; i <= 7; i++) {
    const candidate = addDays(today, i);
    const name = dayName(candidate);
    if (schoolDays.includes(name)) return name;
  }
  return schoolDays[0] || '';
}

function formatShortChipDate(iso, isTomorrow) {
  const dt = fromIso(iso);
  const wd = dt.toLocaleDateString('it-IT', { weekday: 'short' }).replace('.', '');
  const dm = dt.toLocaleDateString('it-IT', { day: 'numeric', month: 'short' }).replace('.', '');
  const capWd = wd.charAt(0).toUpperCase() + wd.slice(1);
  return isTomorrow ? `Domani · ${dm}` : `${capWd} ${dm}`;
}

// Modal unificata per creare o modificare rapidamente una verifica, un compito o una nota:
// propone materie rapide, prossime date reali di lezione e aggiorna automaticamente giorno/ora.
export default function QuickAddModal({
  initialKind = 'homework',
  initialTask = null,
  initialSubject = '',
  schoolDays = [],
  hours = [],
  hiddenHours = [],
  slots = [],
  onClose,
  onAdd,
  onAddBatch,
  onEdit,
  onDelete,
  onRegisterGrade,
  attachments = [],
  onUploadAttachments,
  onDeleteAttachment,
  onPreviewAttachment,
}) {
  const confirmDialog = useConfirm();
  const isEdit = Boolean(initialTask?.id);
  const subjects = useMemo(() => getUniqueSubjects(slots), [slots]);
  const hasSubjects = subjects.length > 0;

  const computedInitialSubject = useMemo(() => {
    if (isEdit) {
      const existingSubj = getNoteSubject(initialTask, slots);
      if (existingSubj) {
        const match = subjects.find(s => normalizeSubject(s.subject) === normalizeSubject(existingSubj));
        if (match) return match.subject;
      }
      return '__manual__';
    }
    if (!hasSubjects) return '__manual__';
    if (initialSubject) {
      const match = subjects.find(s => normalizeSubject(s.subject) === normalizeSubject(initialSubject));
      if (match) return match.subject;
    }
    const tomorrowDay = dayName(addDays(new Date(), 1));
    const onTomorrow = slots.find(s => s.day === tomorrowDay && s.slot_type !== 'free' && s.subject?.trim());
    if (onTomorrow) return onTomorrow.subject.trim();
    const d0 = defaultDay(schoolDays);
    const onD0 = slots.find(s => s.day === d0 && s.slot_type !== 'free' && s.subject?.trim());
    return onD0 ? onD0.subject.trim() : subjects[0].subject;
  }, [isEdit, initialTask, initialSubject, hasSubjects, schoolDays, slots, subjects]);

  const initialKindValue = isEdit ? (initialTask.kind || 'homework') : initialKind;
  const fallbackCustomSubject = isEdit && computedInitialSubject === '__manual__'
    ? (initialTask.subject || '')
    : '';

  const [kind, setKind] = useState(initialKindValue);
  const [subjectChoice, setSubjectChoice] = useState(computedInitialSubject);
  const [dateTouched, setDateTouched] = useState(isEdit);
  const [date, setDate] = useState(() => {
    if (isEdit) return initialTask.note_date || '';
    if (initialKindValue === 'note') return '';
    return nextLessonDate({
      subject: computedInitialSubject !== '__manual__' ? computedInitialSubject : '',
      slots,
      hiddenHours,
      schoolDays,
    });
  });
  const [manualDay, setManualDay] = useState(() => (
    isEdit ? (initialTask.day || defaultDay(schoolDays)) : defaultDay(schoolDays)
  ));
  const [selectedHour, setSelectedHour] = useState(() => {
    if (isEdit && initialTask.hour) return Number(initialTask.hour);
    const subj = computedInitialSubject !== '__manual__' ? computedInitialSubject : '';
    const initDate = initialKindValue === 'note'
      ? ''
      : nextLessonDate({ subject: subj, slots, hiddenHours, schoolDays });
    if (initDate && subj) {
      const p = resolveTaskPlacement({
        dateIso: initDate,
        subject: subj,
        schoolDays,
        slots,
        hiddenHours,
        availableHours: hours,
      });
      return p.hour;
    }
    return hours[0] || 1;
  });
  const [content, setContent] = useState(() => (isEdit ? (initialTask.content || '') : ''));
  const [recurrence, setRecurrence] = useState('none');
  const [recurrenceCount, setRecurrenceCount] = useState(4);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [pendingFiles, setPendingFiles] = useState([]);

  const noteAttachments = useMemo(
    () => (isEdit ? attachments.filter(a => Number(a.note_id) === Number(initialTask.id)) : []),
    [isEdit, attachments, initialTask?.id]
  );

  const isManual = subjectChoice === '__manual__' || !hasSubjects;
  const activeSubject = isManual ? '' : subjectChoice;

  const subjectDays = useMemo(() => (
    isManual ? [] : getSubjectDays({ subject: activeSubject, slots, hiddenHours, schoolDays })
  ), [isManual, activeSubject, slots, hiddenHours, schoolDays]);

  const upcomingDates = useMemo(() => (
    getUpcomingLessonDates({
      subject: activeSubject,
      slots,
      hiddenHours,
      schoolDays,
      limit: 4,
    })
  ), [activeSubject, slots, hiddenHours, schoolDays]);

  const placement = useMemo(() => resolveTaskPlacement({
    dateIso: date,
    subject: activeSubject,
    currentDay: manualDay,
    currentHour: selectedHour,
    schoolDays,
    slots,
    hiddenHours,
    availableHours: hours,
  }), [date, activeSubject, manualDay, selectedHour, schoolDays, slots, hiddenHours, hours]);

  const resolvedDay = date ? placement.day : manualDay;
  const resolvedHour = !isManual && placement.subjectFoundOnDay
    ? (placement.matchingHours.includes(selectedHour) ? selectedHour : placement.hour)
    : selectedHour;

  const slotOf = (d, h) => slots.find(s => s.day === d && s.hour === h);
  const hourOptionLabel = (d, h) => {
    const s = slotOf(d, h);
    const what = s?.slot_type === 'free' ? 'ora libera' : s?.subject || 'vuota';
    return `${h}ª ora — ${what}`;
  };

  const subjectObj = useMemo(
    () => subjects.find(s => normalizeSubject(s.subject) === normalizeSubject(activeSubject)),
    [subjects, activeSubject]
  );

  const canRecur = !isEdit && kind === 'homework' && Boolean(date) && placement.isSchoolDay;
  const availableRecurrenceOptions = useMemo(
    () => RECURRENCE_OPTIONS.filter(opt => opt.id !== 'every_lesson' || (!isManual && subjectDays.length > 0)),
    [isManual, subjectDays.length]
  );
  const effectiveRecurrence = (canRecur && availableRecurrenceOptions.some(o => o.id === recurrence))
    ? recurrence
    : 'none';
  const recurringDates = useMemo(() => {
    if (!canRecur || effectiveRecurrence === 'none') return [];
    return generateRecurringDates({
      startIso: date,
      recurrence: effectiveRecurrence,
      count: recurrenceCount,
      subject: activeSubject,
      slots,
      hiddenHours,
      schoolDays,
    });
  }, [canRecur, effectiveRecurrence, date, recurrenceCount, activeSubject, slots, hiddenHours, schoolDays]);

  const changeKind = (k) => {
    setKind(k);
    if (!isEdit && !dateTouched) {
      if (k === 'note') {
        setDate('');
      } else {
        const nextIso = nextLessonDate({
          subject: activeSubject,
          slots,
          hiddenHours,
          schoolDays,
        });
        setDate(nextIso);
        const next = resolveTaskPlacement({
          dateIso: nextIso,
          subject: activeSubject,
          currentDay: manualDay,
          currentHour: null,
          schoolDays,
          slots,
          hiddenHours,
          availableHours: hours,
        });
        if (next.day) setManualDay(next.day);
        setSelectedHour(next.hour);
      }
      return;
    }
    if (k !== 'note' && !date) {
      const nextIso = nextLessonDate({
        subject: activeSubject,
        slots,
        hiddenHours,
        schoolDays,
      });
      setDate(nextIso);
    }
  };

  const handleDateChange = (iso) => {
    setDateTouched(true);
    setDate(iso);
    if (iso) {
      const next = resolveTaskPlacement({
        dateIso: iso,
        subject: activeSubject,
        currentDay: manualDay,
        currentHour: null,
        schoolDays,
        slots,
        hiddenHours,
        availableHours: hours,
      });
      if (next.day) setManualDay(next.day);
      setSelectedHour(next.hour);
    }
  };

  const handleSubjectChange = (nextSubj) => {
    setSubjectChoice(nextSubj);
    const isNextManual = nextSubj === '__manual__';
    let targetDate = date;
    if (!isEdit && !dateTouched && kind !== 'note') {
      targetDate = nextLessonDate({
        subject: isNextManual ? '' : nextSubj,
        slots,
        hiddenHours,
        schoolDays,
      });
      setDate(targetDate);
    }
    if (!isNextManual) {
      const next = resolveTaskPlacement({
        dateIso: targetDate,
        subject: nextSubj,
        currentDay: manualDay,
        currentHour: null,
        schoolDays,
        slots,
        hiddenHours,
        availableHours: hours,
      });
      if (next.day) setManualDay(next.day);
      setSelectedHour(next.hour);
    }
  };

  const handleManualDayChange = (d) => {
    setManualDay(d);
    if (!isManual) {
      const next = resolveTaskPlacement({
        dateIso: '',
        subject: activeSubject,
        currentDay: d,
        currentHour: null,
        schoolDays,
        slots,
        hiddenHours,
        availableHours: hours,
      });
      setSelectedHour(next.hour);
    }
  };

  const dateOk = !date || placement.isSchoolDay;
  const canSave = content.trim().length > 0 && Boolean(resolvedDay) && Boolean(resolvedHour) && dateOk && !busy;
  const meta = TASK_KINDS[kind];

  const submit = async () => {
    if (!canSave) return;
    setBusy(true);
    setError('');
    try {
      const targetSlotSubject = slotOf(resolvedDay, resolvedHour)?.subject || '';
      const payload = {
        day: resolvedDay,
        hour: resolvedHour,
        content: content.trim(),
        note_date: date || null,
        kind,
        subject: activeSubject || fallbackCustomSubject || targetSlotSubject || null,
      };
      if (isEdit && onEdit) {
        await onEdit(initialTask.id, payload);
      } else if (effectiveRecurrence !== 'none' && recurringDates.length > 1) {
        const items = recurringDates.map(iso => {
          const p = resolveTaskPlacement({
            dateIso: iso,
            subject: activeSubject,
            currentDay: resolvedDay,
            currentHour: resolvedHour,
            schoolDays,
            slots,
            hiddenHours,
            availableHours: hours,
          });
          return {
            day: p.day || resolvedDay,
            hour: p.subjectFoundOnDay ? p.hour : resolvedHour,
            content: content.trim(),
            note_date: iso,
            kind,
            subject: activeSubject || fallbackCustomSubject || slotOf(p.day || resolvedDay, p.subjectFoundOnDay ? p.hour : resolvedHour)?.subject || null,
          };
        });
        if (onAddBatch) {
          const firstId = await onAddBatch(items);
          if (firstId && pendingFiles.length > 0 && onUploadAttachments) {
            await onUploadAttachments(firstId, pendingFiles);
          }
        } else if (onAdd) {
          let firstId = null;
          for (const item of items) {
            const id = await onAdd(item);
            if (!firstId) firstId = id;
          }
          if (firstId && pendingFiles.length > 0 && onUploadAttachments) {
            await onUploadAttachments(firstId, pendingFiles);
          }
        }
      } else if (onAdd) {
        const newId = await onAdd(payload);
        if (newId && pendingFiles.length > 0 && onUploadAttachments) {
          await onUploadAttachments(newId, pendingFiles);
        }
      }
      onClose();
    } catch (err) {
      setError(err?.response?.data?.error || 'Non sono riuscito a salvare. Riprova.');
      setBusy(false);
    }
  };

  useConfirmShortcut(() => submit(), canSave);

  const handleDelete = async () => {
    if (!isEdit || !onDelete || busy) return;
    const ok = await confirmDialog(
      `Eliminare "${initialTask.content}"?`,
      { title: `Eliminare ${meta.label.toLowerCase()}?`, danger: true, confirmLabel: 'Elimina' }
    );
    if (!ok) return;
    setBusy(true);
    try {
      await onDelete(initialTask.id);
      onClose();
    } catch {
      setError('Errore durante l\'eliminazione.');
      setBusy(false);
    }
  };

  const placeholder = kind === 'test'
    ? 'Es. Verifica sulle derivate'
    : kind === 'homework'
      ? 'Es. Esercizi pag. 20 n. 1-8'
      : 'Scrivi la nota...';
  const dateLabel = kind === 'note'
    ? 'Data (opzionale · eliminata il giorno dopo)'
    : kind === 'test'
      ? 'Data della verifica'
      : 'Data di consegna';

  const dateHuman = date
    ? fromIso(date).toLocaleDateString('it-IT', { day: '2-digit', month: 'short', year: 'numeric' })
    : '';
  const todayStr = toIso(new Date());
  const isOverdueEdit = isEdit && date && date < todayStr && !initialTask?.done;

  return (
    <ModalOverlay onBackdropClick={onClose}>
      <ModalPanel
        className="modal"
        role="dialog"
        ariaLabel={isEdit ? `Modifica ${meta.label.toLowerCase()}` : 'Aggiungi nota, compito o verifica'}
        style={{ maxHeight: '90dvh', overflowY: 'auto', maxWidth: 520 }}
      >
        <div className="flex justify-between items-center mb-4">
          <h2 className="font-display text-xl font-bold text-on-surface">
            {isEdit ? `Modifica ${meta.label.toLowerCase()}` : 'Aggiungi'}
          </h2>
          <button type="button" className="btn-icon" onClick={onClose} aria-label="Chiudi">
            <span className="icon">close</span>
          </button>
        </div>

        <div className="flex gap-1.5 mb-4">
          {Object.entries(TASK_KINDS).map(([k, v]) => (
            <button
              key={k}
              type="button"
              onClick={() => changeKind(k)}
              className={kind === k ? 'btn-tonal' : 'btn-ghost'}
              style={{ flex: 1, padding: '9px 10px', fontSize: 13 }}
            >
              <span className="icon" style={{ fontSize: 16 }}>{v.icon}</span> {v.label}
            </button>
          ))}
        </div>

        <div className="form-group">
          <label className="label" htmlFor="qa-content">{meta.label}</label>
          <textarea
            id="qa-content"
            placeholder={placeholder}
            value={content}
            rows={3}
            style={{ resize: 'vertical' }}
            onChange={e => setContent(e.target.value)}
          />
        </div>

        {hasSubjects && (
          <div className="form-group">
            <label className="label">Materia</label>
            <div data-testid="qa-subject-chips" className="flex flex-wrap gap-1.5">
              {subjects.map(s => {
                const selected = subjectChoice === s.subject;
                return (
                  <button
                    key={s.subject}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => handleSubjectChange(s.subject)}
                    className={`chip${selected ? ' selected' : ''}`}
                    style={{
                      padding: '6px 12px',
                      fontSize: 12.5,
                      minHeight: 36,
                      borderColor: selected ? s.color : undefined,
                    }}
                  >
                    <span
                      aria-hidden="true"
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: '50%',
                        background: s.color,
                        flexShrink: 0,
                      }}
                    />
                    {s.subject}
                  </button>
                );
              })}
              <button
                type="button"
                aria-pressed={subjectChoice === '__manual__'}
                onClick={() => handleSubjectChange('__manual__')}
                className={`chip${subjectChoice === '__manual__' ? ' selected' : ''}`}
                style={{ padding: '6px 12px', fontSize: 12.5, minHeight: 36 }}
              >
                Altro
              </button>
            </div>
            {!isManual && subjectDays.length > 0 && (
              <div style={{ fontFamily: 'var(--mono)', fontSize: 10.5, color: 'var(--text3)', marginTop: 6 }}>
                In orario: {subjectDays.join(', ')}
              </div>
            )}
          </div>
        )}

        <div className="form-group">
          <label className="label" htmlFor="qa-date">{dateLabel}</label>

          {upcomingDates.length > 0 && (
            <div data-testid="qa-quick-dates" className="flex flex-wrap gap-1.5 mb-2">
              {upcomingDates.map(u => {
                const selected = date === u.iso;
                return (
                  <button
                    key={u.iso}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => handleDateChange(u.iso)}
                    className={`chip${selected ? ' selected' : ''}`}
                    style={{ padding: '5px 11px', fontSize: 12, minHeight: 34 }}
                  >
                    {formatShortChipDate(u.iso, u.isTomorrow)}
                  </button>
                );
              })}
            </div>
          )}

          <DatePicker
            value={date}
            onChange={handleDateChange}
            allowClear={kind === 'note'}
            placeholder={kind === 'note' ? 'Nessuna data' : 'Seleziona data'}
          />
          {isOverdueEdit && (
            <div style={{ fontSize: 12, color: 'var(--error)', marginTop: 6, fontWeight: 500 }}>
              Questa data è già passata: usa le date rapide qui sopra per spostarla alla prossima lezione.
            </div>
          )}
          {date && !dateOk && (
            <div style={{ fontSize: 12, color: 'var(--error)', marginTop: 6 }}>
              {placement.day} non è un giorno di scuola: scegli un'altra data.
            </div>
          )}
        </div>

        {/* Automatic placement summary OR manual fallback */}
        {isManual ? (
          <div className="form-row">
            <div className="form-group">
              <label className="label" htmlFor="qa-day">Giorno</label>
              <select
                id="qa-day"
                value={resolvedDay}
                disabled={Boolean(date && dateOk)}
                onChange={e => handleManualDayChange(e.target.value)}
              >
                {schoolDays.map(d => <option key={d} value={d}>{d}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label className="label" htmlFor="qa-hour">Ora</label>
              <select
                id="qa-hour"
                value={resolvedHour}
                onChange={e => setSelectedHour(Number(e.target.value))}
              >
                {hours.map(h => <option key={h} value={h}>{hourOptionLabel(resolvedDay, h)}</option>)}
              </select>
            </div>
          </div>
        ) : !date ? (
          <div className="form-group">
            <label className="label" htmlFor="qa-day-undated">Giorno (nessuna data impostata)</label>
            <select
              id="qa-day-undated"
              value={manualDay}
              onChange={e => handleManualDayChange(e.target.value)}
            >
              {schoolDays.map(d => <option key={d} value={d}>{d}</option>)}
            </select>
          </div>
        ) : null}

        {dateOk && !isManual && resolvedDay && (
          <div
            data-testid="qa-auto-placement"
            style={{
              background: placement.subjectFoundOnDay ? 'var(--secondary-container)' : 'var(--warning-container)',
              color: placement.subjectFoundOnDay ? 'var(--on-secondary-container)' : 'var(--on-warning-container)',
              borderRadius: 'var(--r-md)',
              padding: '10px 12px',
              marginBottom: 'var(--space-150)',
              fontSize: 12,
            }}
          >
            {placement.subjectFoundOnDay ? (
              <>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span style={{
                    width: 10, height: 10, borderRadius: '50%', flexShrink: 0,
                    background: subjectObj?.color || 'var(--primary)',
                    border: `1px solid ${getContrastText(subjectObj?.color)}`,
                  }} />
                  <span style={{ fontWeight: 600 }}>
                    {resolvedDay}{dateHuman ? ` ${dateHuman}` : ''} · {resolvedHour}ª ora
                  </span>
                  <span style={{ fontFamily: 'var(--mono)', fontSize: 10, opacity: 0.85 }}>
                    ({activeSubject})
                  </span>
                </div>
                {placement.matchingHours.length > 1 && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
                    <span style={{ fontSize: 11, opacity: 0.85 }}>Ora della lezione:</span>
                    {placement.matchingHours.map(h => (
                      <button
                        key={h}
                        type="button"
                        className={`chip${resolvedHour === h ? ' selected' : ''}`}
                        style={{ padding: '3px 9px', fontSize: 11 }}
                        onClick={() => setSelectedHour(h)}
                      >
                        {h}ª ora
                      </button>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <div>
                <div style={{ fontWeight: 600, marginBottom: 6 }}>
                  {resolvedDay}{dateHuman ? ` ${dateHuman}` : ''} · "{activeSubject}" non è in orario questo giorno
                </div>
                <select
                  aria-label="Ora di destinazione"
                  value={resolvedHour}
                  onChange={e => setSelectedHour(Number(e.target.value))}
                >
                  {hours.map(h => <option key={h} value={h}>{hourOptionLabel(resolvedDay, h)}</option>)}
                </select>
              </div>
            )}
          </div>
        )}

        {canRecur && (
          <div className="form-group" data-testid="qa-recurrence-section">
            <label className="label">Ripeti</label>
            <div className="flex flex-wrap gap-1.5">
              {availableRecurrenceOptions.map(opt => {
                const selected = effectiveRecurrence === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={selected}
                    data-testid={`qa-recur-${opt.id}`}
                    onClick={() => setRecurrence(opt.id)}
                    className={`chip${selected ? ' selected' : ''}`}
                    style={{ padding: '5px 11px', fontSize: 12, minHeight: 34 }}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
            {effectiveRecurrence !== 'none' && (
              <div className="mt-2.5 rounded-2xl bg-surface-container-low border border-outline-variant/80 px-3 py-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap mb-2">
                  <span className="text-[11.5px] font-medium text-on-surface-variant">Quante volte:</span>
                  <div className="flex gap-1">
                    {[2, 3, 4, 6, 8].map(n => (
                      <button
                        key={n}
                        type="button"
                        aria-pressed={recurrenceCount === n}
                        data-testid={`qa-recur-count-${n}`}
                        onClick={() => setRecurrenceCount(n)}
                        className={`px-2.5 py-1 rounded-full font-mono text-[11px] font-bold border transition-colors min-h-[28px] ${
                          recurrenceCount === n
                            ? 'bg-primary text-on-primary border-primary'
                            : 'bg-surface-container-lowest text-on-surface-variant border-outline-variant hover:border-primary'
                        }`}
                      >
                        {n}
                      </button>
                    ))}
                  </div>
                </div>
                {recurringDates.length > 0 && (
                  <div className="font-mono text-[10.5px] text-on-surface-variant leading-relaxed" data-testid="qa-recur-preview">
                    {recurringDates.map(iso => formatShortChipDate(iso, false)).join(' · ')}
                  </div>
                )}
                {pendingFiles.length > 0 && (
                  <div className="text-[11px] text-on-surface-variant mt-1.5 opacity-85">
                    Gli allegati verranno collegati solo alla 1ª data per non duplicare spazio.
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        <div className="mb-4">
          <AttachmentsStrip
            attachments={noteAttachments}
            pendingFiles={pendingFiles}
            onPreview={onPreviewAttachment}
            onUploadFiles={isEdit && onUploadAttachments ? (files) => onUploadAttachments(initialTask.id, files) : undefined}
            onDelete={isEdit ? onDeleteAttachment : undefined}
            onAddPending={!isEdit ? (files) => setPendingFiles(prev => [...prev, ...files]) : undefined}
            onRemovePending={!isEdit ? (idx) => setPendingFiles(prev => prev.filter((_, i) => i !== idx)) : undefined}
          />
        </div>

        {error && <div style={{ fontSize: 12, color: 'var(--error)', marginBottom: 8 }}>{error}</div>}

        {isEdit && initialTask?.kind === 'test' && onRegisterGrade && (
          <div className="mb-3">
            <button
              type="button"
              onClick={() => {
                const taskCopy = { ...initialTask };
                onClose();
                onRegisterGrade(taskCopy);
              }}
              className="btn-tonal w-full min-h-[40px] flex items-center justify-center gap-2 text-xs font-semibold"
            >
              <span className="icon text-[17px]">grade</span>
              Registra voto per questa verifica
            </button>
          </div>
        )}

        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {isEdit && onDelete && (
            <button
              type="button"
              className="btn-danger"
              onClick={handleDelete}
              disabled={busy}
              aria-label={`Elimina ${meta.label.toLowerCase()}`}
              style={{ padding: '12px 14px' }}
            >
              <span className="icon" style={{ fontSize: 18 }}>delete</span>
            </button>
          )}
          <button type="button" className="btn-ghost" onClick={onClose} style={{ flex: 1, padding: 12 }}>
            Annulla
          </button>
          <button type="button" className="btn-primary" onClick={submit} disabled={!canSave} data-testid="qa-save-btn" style={{ flex: 2, padding: 12 }}>
            {busy
              ? 'Salvataggio...'
              : isEdit
                ? 'Salva modifiche'
                : effectiveRecurrence !== 'none' && recurringDates.length > 1
                  ? `Aggiungi (${recurringDates.length} date)`
                  : `Aggiungi ${meta.label.toLowerCase()}`}
            <ShortcutKbdHint />
          </button>
        </div>
      </ModalPanel>
    </ModalOverlay>
  );
}
