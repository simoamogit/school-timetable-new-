import { useState, useMemo } from 'react';
import DatePicker from './DatePicker.jsx';
import { fromIso, TASK_KINDS } from '../utils/dates.js';
import { getUniqueSubjects, normalizeSubject } from '../utils/materials.js';
import { getSubjectDays, nextDateForDay, resolveTaskPlacement } from '../utils/tasks.js';
import { getContrastText } from '../constants/colors.js';

function defaultDay(schoolDays) {
  const today = new Date();
  for (let i = 0; i < 7; i++) {
    const candidate = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i);
    const name = ['Domenica', 'Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì', 'Sabato'][candidate.getDay()];
    if (schoolDays.includes(name)) return name;
  }
  return schoolDays[0] || '';
}

// Modal per aggiungere rapidamente una verifica, un compito o una nota:
// ricava automaticamente il giorno della settimana dalla data e trova l'ora
// corrispondente alla materia scelta.
export default function QuickAddModal({
  initialKind = 'test',
  schoolDays = [],
  hours = [],
  hiddenHours = [],
  slots = [],
  onClose,
  onAdd,
}) {
  const subjects = useMemo(() => getUniqueSubjects(slots), [slots]);
  const hasSubjects = subjects.length > 0;

  const initialSubject = useMemo(() => {
    if (!hasSubjects) return '__manual__';
    const d0 = defaultDay(schoolDays);
    const onD0 = slots.find(s => s.day === d0 && s.slot_type !== 'free' && s.subject?.trim());
    return onD0 ? onD0.subject.trim() : subjects[0].subject;
  }, [hasSubjects, schoolDays, slots, subjects]);

  const [kind, setKind] = useState(initialKind);
  const [subjectChoice, setSubjectChoice] = useState(initialSubject);
  const [date, setDate] = useState(() => {
    if (initialKind === 'note') return '';
    if (initialSubject !== '__manual__') {
      const subjDays = getSubjectDays({ subject: initialSubject, slots, hiddenHours, schoolDays });
      if (subjDays.length > 0) return nextDateForDay(subjDays[0]);
    }
    return nextDateForDay(defaultDay(schoolDays));
  });
  const [manualDay, setManualDay] = useState(() => defaultDay(schoolDays));
  const [selectedHour, setSelectedHour] = useState(hours[0] || 1);
  const [content, setContent] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const isManual = subjectChoice === '__manual__' || !hasSubjects;
  const activeSubject = isManual ? '' : subjectChoice;

  const subjectDays = useMemo(() => (
    isManual ? [] : getSubjectDays({ subject: activeSubject, slots, hiddenHours, schoolDays })
  ), [isManual, activeSubject, slots, hiddenHours, schoolDays]);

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

  const changeKind = (k) => {
    setKind(k);
    if (k !== 'note' && !date) {
      const nextD = subjectDays[0] || defaultDay(schoolDays);
      setDate(nextDateForDay(nextD));
    }
  };

  const handleDateChange = (iso) => {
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
    if (nextSubj !== '__manual__') {
      const next = resolveTaskPlacement({
        dateIso: date,
        subject: nextSubj,
        currentDay: manualDay,
        currentHour: null,
        schoolDays,
        slots,
        hiddenHours,
        availableHours: hours,
      });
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
      await onAdd({
        day: resolvedDay,
        hour: resolvedHour,
        content: content.trim(),
        note_date: date || null,
        kind,
        subject: activeSubject || targetSlotSubject || null,
      });
      onClose();
    } catch {
      setError('Non sono riuscito a salvare. Riprova.');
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

  return (
    <div className="overlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-label="Aggiungi nota, compito o verifica"
        style={{ maxHeight: '90dvh', overflowY: 'auto', maxWidth: 520 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <h2 style={{ fontSize: 20, fontWeight: 400 }}>Aggiungi</h2>
          <button className="btn-icon" onClick={onClose} aria-label="Chiudi"><span className="icon">close</span></button>
        </div>

        <div style={{ display: 'flex', gap: 6, marginBottom: 'var(--space-200)' }}>
          {Object.entries(TASK_KINDS).map(([k, v]) => (
            <button key={k} type="button" onClick={() => changeKind(k)} className={kind === k ? 'btn-tonal' : 'btn-ghost'}
              style={{ flex: 1, padding: 9, fontSize: 13, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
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

        <div className="form-group">
          <label className="label" htmlFor="qa-date">{dateLabel}</label>
          <DatePicker
            value={date}
            onChange={handleDateChange}
            allowClear={kind === 'note'}
            placeholder={kind === 'note' ? 'Nessuna data' : 'Seleziona data'}
          />
          {date && !dateOk && (
            <div style={{ fontSize: 12, color: 'var(--error)', marginTop: 6 }}>
              {placement.day} non è un giorno di scuola: scegli un'altra data.
            </div>
          )}
        </div>

        {hasSubjects && (
          <div className="form-group">
            <label className="label" htmlFor="qa-subject">Materia</label>
            <select
              id="qa-subject"
              value={subjectChoice}
              onChange={e => handleSubjectChange(e.target.value)}
            >
              {subjects.map(s => (
                <option key={s.subject} value={s.subject}>{s.subject}</option>
              ))}
              <option value="__manual__">Scegli giorno/ora manualmente...</option>
            </select>
            {!isManual && subjectDays.length > 0 && (
              <div style={{ fontFamily: 'var(--mono)', fontSize: 10, color: 'var(--text3)', marginTop: 5 }}>
                In orario: {subjectDays.join(', ')}
              </div>
            )}
          </div>
        )}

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
              borderRadius: 'var(--radius-md)',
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

        {error && <div style={{ fontSize: 12, color: 'var(--error)', marginBottom: 8 }}>{error}</div>}

        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="btn-ghost" onClick={onClose} style={{ flex: 1, padding: 12 }}>Annulla</button>
          <button type="button" className="btn-primary" onClick={submit} disabled={!canSave} style={{ flex: 2, padding: 12 }}>
            {busy ? 'Salvataggio...' : `Aggiungi ${meta.label.toLowerCase()}`}
          </button>
        </div>
      </div>
    </div>
  );
}
