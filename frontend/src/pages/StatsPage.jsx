import { useEffect, useMemo, useState } from 'react';
import { addDays, dayName, fromIso, mondayOf, toIso, todayIso, TASK_KINDS, isTask } from '../utils/dates.js';
import { getNoteSubject } from '../utils/tasks.js';
import { getUniqueSubjects, normalizeSubject } from '../utils/materials.js';
import {
  GRADE_KINDS,
  ABSENCE_KINDS,
  normalizeGradeValue,
  formatGradeDisplay,
  formatAverage,
  computeWeightedAverage,
  neededGradeForTarget,
  summarizeGradesBySubject,
  simulateNextGrade,
  summarizeAbsences,
  getCurrentSchoolPeriod,
} from '../utils/grades.js';
import {
  LAST_STATS_SECTION_KEY,
  VALID_STATS_SECTIONS,
  readStoredTab,
  writeStoredTab,
} from '../utils/navigationState.js';
import { AnimatePresence, motion } from 'framer-motion';
import DatePicker from '../components/DatePicker.jsx';
import { useConfirm } from '../components/ConfirmProvider.jsx';
import { AnimatedValue, CheckPop, DirectionalSlide, EASE_OUT, ModalOverlay, ModalPanel, SPRING_SNAPPY, SlidingPill } from '../components/motion.jsx';
import { isScheduleChangeSub } from '../utils/bellSchedule.js';
import { ShortcutKbdHint, useConfirmShortcut } from '../hooks/useConfirmShortcut.jsx';

const WEEK_ORDER = ['Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì', 'Sabato', 'Domenica'];

function rangeFor(period, offset) {
  const today = new Date();
  if (period === 'week') {
    const start = addDays(mondayOf(today), offset * 7);
    return {
      start,
      dates: Array.from({ length: 7 }, (_, i) => addDays(start, i)),
      label: `${start.toLocaleDateString('it-IT', { day: '2-digit', month: 'short' })} – ${addDays(start, 6).toLocaleDateString('it-IT', { day: '2-digit', month: 'short' })}`,
    };
  }
  const first = new Date(today.getFullYear(), today.getMonth() + offset, 1);
  const n = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const label = first.toLocaleDateString('it-IT', { month: 'long', year: 'numeric' });
  return {
    start: first,
    dates: Array.from({ length: n }, (_, i) => addDays(first, i)),
    label: label.charAt(0).toUpperCase() + label.slice(1),
  };
}

function computeStats(dates, { settings, slots, substitutions, vacations, hiddenHours }) {
  const schoolDays = settings?.schoolDays || [];
  const subjects = new Map();
  const perDay = Object.fromEntries(WEEK_ORDER.map(d => [d, 0]));
  let totalHours = 0, freeHours = 0, schoolDaysCount = 0, vacationDays = 0, subs = 0;

  for (const date of dates) {
    const iso = toIso(date);
    const name = dayName(date);
    if (!schoolDays.includes(name)) continue;
    if (vacations.some(v => iso >= v.start_date && iso <= v.end_date)) { vacationDays++; continue; }
    schoolDaysCount++;
    for (const s of slots) {
      if (s.day !== name || hiddenHours.includes(s.hour)) continue;
      if (s.slot_type === 'free') { freeHours++; continue; }
      if (!s.subject || !s.subject.trim()) continue;
      const key = s.subject.trim();
      const e = subjects.get(key) || { hours: 0, color: s.color };
      e.hours++;
      subjects.set(key, e);
      totalHours++;
      perDay[name]++;
    }
    subs += substitutions.filter(x => x.sub_date === iso && !isScheduleChangeSub(x)).length;
  }
  const bySubject = [...subjects.entries()]
    .map(([name, v]) => ({ name, ...v }))
    .sort((a, b) => b.hours - a.hours || a.name.localeCompare(b.name));
  return { bySubject, perDay, totalHours, freeHours, schoolDaysCount, vacationDays, subs };
}

function KpiCard({ label, value, sub, icon, tone = 'primary' }) {
  const toneClass = tone === 'error'
    ? 'text-error'
    : tone === 'success'
      ? 'text-success'
      : 'text-primary';
  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24, ease: EASE_OUT }}
      className="card-surface p-4 sm:p-5 flex flex-col justify-between gap-2"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-on-surface-variant">{label}</span>
        <span className={`icon text-[18px] ${toneClass} opacity-85`}>{icon}</span>
      </div>
      <div className={`font-mono text-2xl sm:text-[28px] font-bold leading-none tabular-nums ${toneClass}`}>
        <AnimatedValue value={value} />
      </div>
      {sub && (
        <div className="font-mono text-[11px] text-on-surface-variant tabular-nums">
          {sub}
        </div>
      )}
    </motion.div>
  );
}

function averageTone(avg) {
  if (avg === null || avg === undefined) return 'neutral';
  if (avg >= 6) return 'success';
  if (avg >= 5.5) return 'warning';
  return 'error';
}

export function GradeModal({ initialGrade = null, initialSubject = '', defaultPeriod = 1, slots = [], onClose, onSave, onDelete }) {
  const confirmDialog = useConfirm();
  const isEdit = Boolean(initialGrade?.id);
  const subjects = useMemo(() => getUniqueSubjects(slots), [slots]);

  const [subject, setSubject] = useState(() => initialGrade?.subject || initialSubject || (subjects[0]?.subject || ''));
  const [valueInput, setValueInput] = useState(() => {
    if (!initialGrade) return '';
    if (initialGrade.value_raw) return initialGrade.value_raw;
    if (initialGrade.value !== undefined && initialGrade.value !== null && initialGrade.value !== '') {
      return formatGradeDisplay(initialGrade.value);
    }
    return '';
  });
  const [kind, setKind] = useState(() => initialGrade?.kind || 'scritto');
  const [weight, setWeight] = useState(() => (initialGrade?.weight ? Number(initialGrade.weight) : 1));
  const [period, setPeriod] = useState(() => Number(initialGrade?.period || defaultPeriod || 1));
  const [gradeDate, setGradeDate] = useState(() => initialGrade?.grade_date || todayIso());
  const [note, setNote] = useState(() => initialGrade?.note || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const parsedValue = useMemo(() => normalizeGradeValue(valueInput), [valueInput]);

  const submit = async (e) => {
    e?.preventDefault();
    const cleanSubj = String(subject || '').trim();
    if (!cleanSubj) {
      setError('Inserisci una materia');
      return;
    }
    if (parsedValue === null) {
      setError('Voto non valido (es. 7, 6+, 7½, 6/7, 8-)');
      return;
    }
    setError('');
    setBusy(true);
    try {
      await onSave({
        subject: cleanSubj,
        value: parsedValue,
        value_raw: String(valueInput).trim(),
        weight,
        kind,
        period,
        grade_date: gradeDate || todayIso(),
        note: String(note || '').trim(),
      });
      onClose();
    } catch (err) {
      setError(err?.response?.data?.error || 'Errore nel salvataggio del voto');
    } finally {
      setBusy(false);
    }
  };

  useConfirmShortcut(() => submit(), !busy && Boolean(subject.trim()) && parsedValue !== null);

  const remove = async () => {
    if (!initialGrade?.id || !onDelete) return;
    const ok = await confirmDialog(`Eliminare il voto ${initialGrade.value_raw || initialGrade.value} in ${initialGrade.subject}?`, {
      title: 'Eliminare voto?',
      danger: true,
      confirmLabel: 'Elimina',
    });
    if (!ok) return;
    setBusy(true);
    try {
      await onDelete(initialGrade.id);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalOverlay onBackdropClick={onClose}>
      <ModalPanel className="modal modal-flush" testId="grade-modal">
        <div className="flex justify-between items-start px-5 pt-5 pb-3 border-b border-outline-variant/60 shrink-0">
          <div>
            <div className="font-mono text-[10.5px] font-semibold text-on-surface-variant tracking-[0.1em] mb-1">
              {isEdit ? 'MODIFICA VOTO' : 'NUOVO VOTO'}
            </div>
            <h2 className="font-display text-xl font-bold text-on-surface">
              {isEdit ? initialGrade.subject : 'Registra valutazione'}
            </h2>
          </div>
          <button type="button" onClick={onClose} className="btn-icon" aria-label="Chiudi">
            <span className="icon">close</span>
          </button>
        </div>

        <form onSubmit={submit} className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-4">
          <div>
            <label className="label" htmlFor="grade-subject-input">Materia</label>
            <input
              id="grade-subject-input"
              type="text"
              placeholder="es. Matematica"
              value={subject}
              onChange={e => setSubject(e.target.value)}
            />
            {subjects.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mt-2">
                {subjects.map(s => {
                  const selected = normalizeSubject(subject) === normalizeSubject(s.subject);
                  return (
                    <button
                      key={s.subject}
                      type="button"
                      onClick={() => setSubject(s.subject)}
                      className={`chip${selected ? ' selected' : ''}`}
                      style={{ padding: '4px 10px', fontSize: 12 }}
                    >
                      <span
                        aria-hidden="true"
                        style={{ width: 8, height: 8, borderRadius: '50%', background: s.color }}
                      />
                      {s.subject}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label" htmlFor="grade-value-input">Voto</label>
              <input
                id="grade-value-input"
                type="text"
                inputMode="decimal"
                placeholder="es. 7+, 6.5, 6/7"
                value={valueInput}
                onChange={e => setValueInput(e.target.value)}
                autoFocus
              />
              <div className="font-mono text-[11px] mt-1 tabular-nums text-on-surface-variant">
                {valueInput.trim()
                  ? parsedValue !== null
                    ? `Valore: ${parsedValue.toFixed(2)}`
                    : 'Formato non valido'
                  : 'Supporta +, -, ½, /'}
              </div>
            </div>

            <div>
              <label className="label">Data</label>
              <DatePicker value={gradeDate} onChange={setGradeDate} />
            </div>
          </div>

          <div>
            <label className="label">Tipologia</label>
            <div className="grid grid-cols-3 gap-1.5">
              {Object.entries(GRADE_KINDS).map(([k, v]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setKind(k)}
                  className={kind === k ? 'btn-tonal' : 'btn-ghost'}
                  style={{ padding: '9px 8px', fontSize: 12.5, minHeight: 42 }}
                >
                  <span className="icon text-[16px]">{v.icon}</span>
                  {v.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">Peso</label>
              <div className="flex gap-1.5">
                {[0.5, 1, 1.5, 2].map(w => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => setWeight(w)}
                    className={`flex-1 py-2 rounded-xl font-mono text-xs font-semibold transition-colors min-h-[40px] ${
                      weight === w
                        ? 'bg-secondary-container text-on-secondary-container'
                        : 'bg-surface-container text-on-surface-variant hover:text-on-surface'
                    }`}
                  >
                    ×{w}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="label">Periodo</label>
              <div className="grid grid-cols-2 gap-1.5">
                {[1, 2].map(p => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setPeriod(p)}
                    className={`py-2 rounded-xl font-mono text-xs font-semibold transition-colors min-h-[40px] ${
                      period === p
                        ? 'bg-secondary-container text-on-secondary-container'
                        : 'bg-surface-container text-on-surface-variant hover:text-on-surface'
                    }`}
                  >
                    {p}° Quad.
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div>
            <label className="label" htmlFor="grade-note-input">Nota (opzionale)</label>
            <input
              id="grade-note-input"
              type="text"
              placeholder="es. Verifica su equazioni"
              value={note}
              onChange={e => setNote(e.target.value)}
            />
          </div>

          {error && (
            <div className="rounded-xl bg-error-container text-on-error-container px-3.5 py-2.5 text-xs font-medium">
              {error}
            </div>
          )}

          <div className="flex gap-2 pt-2 pb-1">
            {isEdit && onDelete && (
              <button
                type="button"
                disabled={busy}
                onClick={remove}
                className="btn-danger px-3.5 min-h-[44px]"
                aria-label="Elimina voto"
              >
                <span className="icon text-[18px]">delete</span>
              </button>
            )}
            <button type="button" onClick={onClose} className="btn-ghost flex-1 min-h-[44px]">
              Annulla
            </button>
            <button
              type="submit"
              disabled={busy || !subject.trim() || parsedValue === null}
              data-testid="grade-save-btn"
              className="btn-primary flex-[2] min-h-[44px]"
            >
              {busy ? 'Salvataggio...' : isEdit ? 'Salva modifiche' : 'Salva voto'}
              <ShortcutKbdHint />
            </button>
          </div>
        </form>
      </ModalPanel>
    </ModalOverlay>
  );
}

function AbsenceModal({ initialAbsence = null, defaultHours = 5, slots = [], onClose, onSave, onDelete }) {
  const confirmDialog = useConfirm();
  const isEdit = Boolean(initialAbsence?.id);
  const subjects = useMemo(() => getUniqueSubjects(slots), [slots]);

  const [kind, setKind] = useState(() => initialAbsence?.kind || 'absence');
  const [absenceDate, setAbsenceDate] = useState(() => initialAbsence?.absence_date || todayIso());
  const [hours, setHours] = useState(() => (
    initialAbsence?.hours ? Number(initialAbsence.hours) : (initialAbsence?.kind && initialAbsence.kind !== 'absence' ? 1 : defaultHours)
  ));
  const [subject, setSubject] = useState(() => initialAbsence?.subject || '');
  const [justified, setJustified] = useState(() => Boolean(initialAbsence?.justified));
  const [note, setNote] = useState(() => initialAbsence?.note || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const handleKindChange = (nextKind) => {
    setKind(nextKind);
    if (!isEdit) {
      setHours(nextKind === 'absence' ? defaultHours : 1);
    }
  };

  const submit = async (e) => {
    e?.preventDefault();
    const safeHours = Math.max(1, Math.min(12, parseInt(hours, 10) || 1));
    setError('');
    setBusy(true);
    try {
      await onSave({
        kind,
        absence_date: absenceDate || todayIso(),
        hours: safeHours,
        subject: String(subject || '').trim(),
        justified,
        note: String(note || '').trim(),
      });
      onClose();
    } catch (err) {
      setError(err?.response?.data?.error || 'Errore nel salvataggio');
    } finally {
      setBusy(false);
    }
  };

  useConfirmShortcut(() => submit(), !busy);

  const remove = async () => {
    if (!initialAbsence?.id || !onDelete) return;
    const label = ABSENCE_KINDS[initialAbsence.kind]?.label || 'Voce';
    const ok = await confirmDialog(`Eliminare ${label.toLowerCase()} del ${initialAbsence.absence_date}?`, {
      title: 'Eliminare voce?',
      danger: true,
      confirmLabel: 'Elimina',
    });
    if (!ok) return;
    setBusy(true);
    try {
      await onDelete(initialAbsence.id);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalOverlay onBackdropClick={onClose}>
      <ModalPanel className="modal modal-flush" testId="absence-modal">
        <div className="flex justify-between items-start px-5 pt-5 pb-3 border-b border-outline-variant/60 shrink-0">
          <div>
            <div className="font-mono text-[10.5px] font-semibold text-on-surface-variant tracking-[0.1em] mb-1">
              {isEdit ? 'MODIFICA REGISTRAZIONE' : 'NUOVA REGISTRAZIONE'}
            </div>
            <h2 className="font-display text-xl font-bold text-on-surface">
              {isEdit ? (ABSENCE_KINDS[kind]?.label || 'Assenza') : 'Registra assenza o ritardo'}
            </h2>
          </div>
          <button type="button" onClick={onClose} className="btn-icon" aria-label="Chiudi">
            <span className="icon">close</span>
          </button>
        </div>

        <form onSubmit={submit} className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-4">
          <div>
            <label className="label">Tipo</label>
            <div className="grid grid-cols-3 gap-1.5">
              {Object.entries(ABSENCE_KINDS).map(([k, v]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => handleKindChange(k)}
                  data-testid={`absence-kind-${k}`}
                  className={kind === k ? 'btn-tonal' : 'btn-ghost'}
                  style={{ padding: '9px 6px', fontSize: 12, minHeight: 42 }}
                >
                  <span className="icon text-[16px]">{v.icon}</span>
                  {v.short}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">Data</label>
              <DatePicker value={absenceDate} onChange={setAbsenceDate} />
            </div>

            <div>
              <label className="label" htmlFor="absence-hours-input">Ore coinvolte</label>
              <input
                id="absence-hours-input"
                type="number"
                min={1}
                max={12}
                value={hours}
                onChange={e => setHours(e.target.value)}
                data-testid="absence-hours-input"
              />
            </div>
          </div>

          <div>
            <label className="label" htmlFor="absence-subject-input">Materia (opzionale)</label>
            <input
              id="absence-subject-input"
              type="text"
              placeholder="es. Prima ora Matematica"
              value={subject}
              onChange={e => setSubject(e.target.value)}
            />
            {subjects.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mt-2">
                {subjects.map(s => {
                  const selected = normalizeSubject(subject) === normalizeSubject(s.subject);
                  return (
                    <button
                      key={s.subject}
                      type="button"
                      onClick={() => setSubject(selected ? '' : s.subject)}
                      className={`chip${selected ? ' selected' : ''}`}
                      style={{ padding: '4px 10px', fontSize: 12 }}
                    >
                      <span
                        aria-hidden="true"
                        style={{ width: 8, height: 8, borderRadius: '50%', background: s.color }}
                      />
                      {s.subject}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex items-center justify-between gap-3 rounded-2xl bg-surface-container-low px-4 py-3 border border-outline-variant/60">
            <div>
              <div className="text-sm font-semibold text-on-surface">Giustificata</div>
              <div className="text-xs text-on-surface-variant">Segna se hai già consegnato la giustifica</div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={justified}
              onClick={() => setJustified(j => !j)}
              data-testid="absence-justified-switch"
              className={`px-3.5 py-2 min-h-[38px] rounded-xl text-xs font-semibold transition-colors ${
                justified
                  ? 'bg-success-container text-on-success-container'
                  : 'bg-surface-container-highest text-on-surface-variant'
              }`}
            >
              {justified ? 'Sì, giustificata' : 'Da giustificare'}
            </button>
          </div>

          <div>
            <label className="label" htmlFor="absence-note-input">Nota (opzionale)</label>
            <input
              id="absence-note-input"
              type="text"
              placeholder="es. Visita medica, autobus in ritardo"
              value={note}
              onChange={e => setNote(e.target.value)}
              data-testid="absence-note-input"
            />
          </div>

          {error && (
            <div className="rounded-xl bg-error-container text-on-error-container px-3.5 py-2.5 text-xs font-medium">
              {error}
            </div>
          )}

          <div className="flex gap-2 pt-2 pb-1">
            {isEdit && onDelete && (
              <button
                type="button"
                disabled={busy}
                onClick={remove}
                className="btn-danger px-3.5 min-h-[44px]"
                aria-label="Elimina voce"
              >
                <span className="icon text-[18px]">delete</span>
              </button>
            )}
            <button type="button" onClick={onClose} className="btn-ghost flex-1 min-h-[44px]">
              Annulla
            </button>
            <button
              type="submit"
              disabled={busy}
              data-testid="absence-save-btn"
              className="btn-primary flex-[2] min-h-[44px]"
            >
              {busy ? 'Salvataggio...' : isEdit ? 'Salva modifiche' : 'Salva'}
              <ShortcutKbdHint />
            </button>
          </div>
        </form>
      </ModalPanel>
    </ModalOverlay>
  );
}

export default function StatsPage({
  settings,
  slots,
  notes,
  substitutions,
  vacations = [],
  hiddenHours = [],
  grades = [],
  absences = [],
  maxAbsences = 50,
  onToggleTask,
  onEditNote,
  onOpenTasks,
  onAddGrade,
  onEditGrade,
  onDeleteGrade,
  onAddAbsence,
  onEditAbsence,
  onDeleteAbsence,
  onUpdateMaxAbsences,
  onOpenAssistant,
}) {
  const SECTION_ORDER = ['overview', 'grades', 'absences'];
  const [section, setSection] = useState(
    () => readStoredTab(LAST_STATS_SECTION_KEY, VALID_STATS_SECTIONS) || 'overview'
  ); // 'overview' | 'grades' | 'absences'
  const [sectionDir, setSectionDir] = useState(1);
  const switchSection = (next) => {
    if (next === section) return;
    setSectionDir(SECTION_ORDER.indexOf(next) > SECTION_ORDER.indexOf(section) ? 1 : -1);
    writeStoredTab(LAST_STATS_SECTION_KEY, next, VALID_STATS_SECTIONS);
    setSection(next);
  };
  useEffect(() => {
    writeStoredTab(LAST_STATS_SECTION_KEY, section, VALID_STATS_SECTIONS);
  }, [section]);
  const [period, setPeriod] = useState('week');
  const [offset, setOffset] = useState(0);
  const [rangeDir, setRangeDir] = useState(1);
  const switchPeriod = (nextPeriod) => {
    if (nextPeriod === period) return;
    setRangeDir(nextPeriod === 'month' ? 1 : -1);
    setPeriod(nextPeriod);
    setOffset(0);
  };
  const shiftOffset = (delta) => {
    setRangeDir(delta >= 0 ? 1 : -1);
    setOffset(o => o + delta);
  };
  const resetOffset = () => {
    setRangeDir(offset > 0 ? -1 : 1);
    setOffset(0);
  };
  const [taskFilter, setTaskFilter] = useState('todo');

  const [gradePeriod, setGradePeriod] = useState(() => getCurrentSchoolPeriod()); // 0 = Tutto, 1 = 1°, 2 = 2°
  const [targetBySubject, setTargetBySubject] = useState({});
  const [simGradeBySubject, setSimGradeBySubject] = useState({});
  const [simWeightBySubject, setSimWeightBySubject] = useState({});
  const [gradeModal, setGradeModal] = useState(null); // null | { mode: 'add', subject } | { mode: 'edit', grade }

  const [absenceFilter, setAbsenceFilter] = useState('all'); // 'all' | 'absence' | 'late' | 'early_exit'
  const [absenceModal, setAbsenceModal] = useState(null); // null | { mode: 'add' } | { mode: 'edit', absence }
  const [maxAbsInput, setMaxAbsInput] = useState(() => String(maxAbsences || 50));
  const [savingMaxAbs, setSavingMaxAbs] = useState(false);

  useEffect(() => {
    setMaxAbsInput(String(maxAbsences || 50));
  }, [maxAbsences]);

  const range = useMemo(() => rangeFor(period, offset), [period, offset]);
  const st = useMemo(
    () => computeStats(range.dates, { settings, slots, substitutions, vacations, hiddenHours }),
    [range, settings, slots, substitutions, vacations, hiddenHours]
  );

  const filteredGrades = useMemo(() => (
    gradePeriod ? grades.filter(g => Number(g.period || 1) === Number(gradePeriod)) : grades
  ), [grades, gradePeriod]);

  const overallGradeStats = useMemo(() => computeWeightedAverage(filteredGrades), [filteredGrades]);
  const subjectSummaries = useMemo(
    () => summarizeGradesBySubject(grades, slots, { period: gradePeriod }),
    [grades, slots, gradePeriod]
  );
  const passingCount = useMemo(
    () => subjectSummaries.filter(s => s.average !== null && s.average >= 6).length,
    [subjectSummaries]
  );
  const gradedSubjectsCount = useMemo(
    () => subjectSummaries.filter(s => s.count > 0).length,
    [subjectSummaries]
  );

  const absenceSummary = useMemo(
    () => summarizeAbsences(absences, { maxAbsences }),
    [absences, maxAbsences]
  );

  const filteredAbsences = useMemo(() => {
    if (absenceFilter === 'all') return absences;
    return absences.filter(a => (a.kind || 'absence') === absenceFilter);
  }, [absences, absenceFilter]);

  const maxSubj = Math.max(1, ...st.bySubject.map(s => s.hours));
  const maxDay = Math.max(1, ...Object.values(st.perDay));
  const schoolWeekDays = WEEK_ORDER.filter(d => (settings?.schoolDays || []).includes(d));

  const tasks = notes.filter(isTask);
  const today = todayIso();
  const subjectOf = n => getNoteSubject(n, slots);
  const byDate = (a, b) => (a.note_date || '9999').localeCompare(b.note_date || '9999');
  const todo = tasks.filter(n => !n.done).sort(byDate);
  const done = tasks.filter(n => n.done).sort((a, b) => byDate(b, a));
  const overdue = todo.filter(n => n.note_date && n.note_date < today).length;
  const list = taskFilter === 'todo' ? todo : done;

  const saveMaxAbsThreshold = async (e) => {
    e?.preventDefault();
    if (!onUpdateMaxAbsences || savingMaxAbs) return;
    const parsed = parseInt(maxAbsInput, 10);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 250) return;
    setSavingMaxAbs(true);
    try {
      await onUpdateMaxAbsences(parsed);
    } finally {
      setSavingMaxAbs(false);
    }
  };

  return (
    <div className="w-full">
      {/* Header + Section Segmented Switch */}
      <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
        <div>
          <div className="font-mono text-[11px] font-bold tracking-[0.12em] text-primary uppercase mb-1">
            {section === 'grades'
              ? 'ANDAMENTO SCOLASTICO'
              : section === 'absences'
                ? 'FREQUENZA SCOLASTICA'
                : 'RIEPILOGO PERIODICO'}
          </div>
          <h1 className="font-display font-bold text-2xl sm:text-[32px] leading-tight text-on-surface">
            {section === 'grades'
              ? 'Voti e Media'
              : section === 'absences'
                ? 'Assenze e Ritardi'
                : 'Statistiche'}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex flex-wrap items-center p-1 rounded-2xl sm:rounded-full bg-surface-container-highest gap-0.5" role="tablist" aria-label="Sezione statistiche">
            <button
              type="button"
              role="tab"
              aria-selected={section === 'overview'}
              onClick={() => switchSection('overview')}
              className={`relative px-3.5 py-1.5 min-h-[36px] rounded-full text-xs font-semibold transition-colors whitespace-nowrap ${
                section === 'overview'
                  ? 'text-primary'
                  : 'text-on-surface-variant hover:text-on-surface'
              }`}
            >
              {section === 'overview' && <SlidingPill layoutId="stats-section-pill" className="absolute inset-0 rounded-full bg-surface-container-lowest shadow-xs" />}
              <span className="relative z-10">Orario e Compiti</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={section === 'grades'}
              onClick={() => switchSection('grades')}
              className={`relative px-3.5 py-1.5 min-h-[36px] rounded-full text-xs font-semibold transition-colors whitespace-nowrap inline-flex items-center gap-1.5 ${
                section === 'grades'
                  ? 'text-primary'
                  : 'text-on-surface-variant hover:text-on-surface'
              }`}
            >
              {section === 'grades' && <SlidingPill layoutId="stats-section-pill" className="absolute inset-0 rounded-full bg-surface-container-lowest shadow-xs" />}
              <span className="relative z-10 inline-flex items-center gap-1.5">
                <span>Voti &amp; Media</span>
                {grades.length > 0 && (
                  <span className="font-mono text-[10px] opacity-80 tabular-nums">
                    (<AnimatedValue value={formatAverage(overallGradeStats.average)} />)
                  </span>
                )}
              </span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={section === 'absences'}
              onClick={() => switchSection('absences')}
              data-testid="stats-tab-absences"
              className={`relative px-3.5 py-1.5 min-h-[36px] rounded-full text-xs font-semibold transition-colors whitespace-nowrap inline-flex items-center gap-1.5 ${
                section === 'absences'
                  ? 'text-primary'
                  : 'text-on-surface-variant hover:text-on-surface'
              }`}
            >
              {section === 'absences' && <SlidingPill layoutId="stats-section-pill" className="absolute inset-0 rounded-full bg-surface-container-lowest shadow-xs" />}
              <span className="relative z-10 inline-flex items-center gap-1.5">
                <span>Assenze &amp; Ritardi</span>
                {absences.length > 0 && (
                  <span className="font-mono text-[10px] opacity-80 tabular-nums">
                    ({absenceSummary.totalAbsenceDays})
                  </span>
                )}
              </span>
            </button>
          </div>
        </div>
      </div>

      <DirectionalSlide slideKey={`stats-section-${section}`} direction={sectionDir}>
      {section === 'grades' ? (
        <div className="space-y-6" data-testid="grades-section">
          {/* Action & Period Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center p-1 rounded-full bg-surface-container-highest">
              {[
                { id: 0, label: 'Tutto l\'anno' },
                { id: 1, label: '1° Periodo' },
                { id: 2, label: '2° Periodo' },
              ].map(p => (
                <button
                  key={p.id}
                  type="button"
                  data-testid={`grade-period-btn-${p.id}`}
                  aria-pressed={gradePeriod === p.id}
                  onClick={() => setGradePeriod(p.id)}
                  className={`relative px-3.5 py-1.5 min-h-[34px] rounded-full text-xs font-semibold transition-colors whitespace-nowrap ${
                    gradePeriod === p.id
                      ? 'text-primary'
                      : 'text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  {gradePeriod === p.id && (
                    <SlidingPill layoutId="stats-grade-period-pill" className="absolute inset-0 rounded-full bg-surface-container-lowest shadow-xs" />
                  )}
                  <span className="relative z-10">{p.label}</span>
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {onOpenAssistant && (
                <button
                  type="button"
                  onClick={onOpenAssistant}
                  className="btn-tonal px-3.5 py-2 min-h-[42px] text-xs font-semibold"
                >
                  <span className="icon text-[17px]">smart_toy</span>
                  Chiedi all'Assistente
                </button>
              )}
              {onAddGrade && (
                <button
                  type="button"
                  onClick={() => setGradeModal({ mode: 'add', subject: '' })}
                  className="btn-primary px-4 py-2 min-h-[42px] text-xs sm:text-sm font-semibold"
                >
                  <span className="icon text-[18px]">add</span>
                  Aggiungi voto
                </button>
              )}
            </div>
          </div>

          {/* Grades KPI Grid */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <KpiCard
              label="Media generale"
              value={formatAverage(overallGradeStats.average)}
              icon="school"
              tone={overallGradeStats.average === null ? 'primary' : overallGradeStats.average >= 6 ? 'success' : 'error'}
              sub={overallGradeStats.count ? `${overallGradeStats.count} valutazion${overallGradeStats.count === 1 ? 'e' : 'i'}` : 'Nessun voto'}
            />
            <KpiCard
              label="Sufficienze"
              value={gradedSubjectsCount ? `${passingCount}/${gradedSubjectsCount}` : '0'}
              icon="verified"
              tone={gradedSubjectsCount > 0 && passingCount === gradedSubjectsCount ? 'success' : 'primary'}
              sub={gradedSubjectsCount ? 'materie >= 6.00' : null}
            />
            <KpiCard
              label="Totale voti"
              value={filteredGrades.length}
              icon="grading"
            />
            <KpiCard
              label="Materie attive"
              value={subjectSummaries.length}
              icon="menu_book"
            />
          </div>

          {filteredGrades.length === 0 ? (
            <div className="card-surface p-8 text-center space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-primary-container text-on-primary-container flex items-center justify-center mx-auto">
                <span className="icon text-[24px]">school</span>
              </div>
              <div className="font-display font-bold text-lg text-on-surface">
                Nessun voto registrato{gradePeriod ? ` nel ${gradePeriod}° periodo` : ''}
              </div>
              <p className="text-sm text-on-surface-variant max-w-md mx-auto">
                Aggiungi i tuoi voti scritti, orali o pratici per tenere sotto controllo la media e calcolare subito quanto ti serve per raggiungere il tuo obiettivo.
              </p>
              {onAddGrade && (
                <button
                  type="button"
                  onClick={() => setGradeModal({ mode: 'add', subject: '' })}
                  className="btn-primary px-5 py-2.5 min-h-[44px]"
                >
                  <span className="icon text-[18px]">add</span>
                  Aggiungi il primo voto
                </button>
              )}
            </div>
          ) : null}

          {/* Subject Grade Cards */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <AnimatePresence initial={false}>
            {subjectSummaries.map(subj => {
              const tone = averageTone(subj.average);
              const targetVal = targetBySubject[subj.subject] ?? 6;
              const sim = subj.count > 0
                ? neededGradeForTarget({ grades: subj.grades, target: targetVal, nextWeight: 1 })
                : null;

              const avgColorClass = tone === 'success'
                ? 'bg-success-container text-on-success-container'
                : tone === 'warning'
                  ? 'bg-warning-container text-on-warning-container'
                  : tone === 'error'
                    ? 'bg-error-container text-on-error-container'
                    : 'bg-surface-container-high text-on-surface-variant';

              return (
                <motion.div
                  key={subj.subject}
                  layout
                  initial={{ opacity: 0, y: 12, scale: 0.97 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.96, y: -8 }}
                  whileHover={{ y: -2 }}
                  transition={SPRING_SNAPPY}
                  data-testid={`subject-grade-card-${subj.subject}`}
                  className="card-surface p-5 flex flex-col gap-4 transition-shadow duration-200 hover:shadow-lg hover:border-outline"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        aria-hidden="true"
                        className="w-3 h-3 rounded-full shrink-0"
                        style={{ background: subj.color }}
                      />
                      <div className="min-w-0">
                        <h3 className="font-display font-bold text-base text-on-surface truncate">
                          {subj.subject}
                        </h3>
                        <div className="font-mono text-[11px] text-on-surface-variant tabular-nums">
                          {subj.count} {subj.count === 1 ? 'voto' : 'voti'}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <motion.div
                        key={`avg-${subj.subject}-${formatAverage(subj.average)}`}
                        data-testid={`subject-avg-${subj.subject}`}
                        initial={{ scale: 1.18, opacity: 0.65 }}
                        animate={{ scale: 1, opacity: 1 }}
                        transition={SPRING_SNAPPY}
                        className={`font-mono text-lg font-bold px-3 py-1 rounded-xl tabular-nums transition-colors ${avgColorClass}`}
                      >
                        <AnimatedValue value={formatAverage(subj.average)} />
                      </motion.div>
                      {onAddGrade && (
                        <button
                          type="button"
                          onClick={() => setGradeModal({ mode: 'add', subject: subj.subject })}
                          className="btn-icon w-9 h-9 min-w-[36px] min-h-[36px] text-primary"
                          title={`Aggiungi voto in ${subj.subject}`}
                          aria-label={`Aggiungi voto in ${subj.subject}`}
                        >
                          <span className="icon text-[20px]">add_circle</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Target Simulator */}
                  {sim && (
                    <div className="rounded-xl bg-surface-container-low px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-1.5">
                        <span className="text-on-surface-variant font-medium">Obiettivo:</span>
                        {[6, 7, 8].map(t => (
                          <button
                            key={t}
                            type="button"
                            onClick={() => setTargetBySubject(prev => ({ ...prev, [subj.subject]: t }))}
                            className={`px-2 py-0.5 rounded-lg font-mono text-[11px] font-bold transition-colors ${
                              targetVal === t
                                ? 'bg-primary text-on-primary'
                                : 'bg-surface-container text-on-surface-variant hover:text-on-surface'
                            }`}
                          >
                            {t}
                          </button>
                        ))}
                      </div>
                      <div
                        data-testid={`subject-needed-${subj.subject}`}
                        className="font-mono text-[11.5px] font-semibold text-on-surface tabular-nums"
                      >
                        {sim.alreadyReached
                          ? `Già sopra ${targetVal.toFixed(1)}`
                          : sim.neededGrade <= 10
                            ? `Serve almeno ${formatGradeDisplay(sim.neededGrade)} (${sim.neededGrade.toFixed(2)})`
                            : `Serve ${sim.neededGrade.toFixed(2)} (servono più voti)`}
                      </div>
                    </div>
                  )}

                  {/* Interactive Next Grade Slider Simulator */}
                  {(() => {
                    const defaultSlider = subj.average !== null
                      ? Math.min(10, Math.max(1, Math.round(subj.average * 4) / 4))
                      : 6;
                    const simVal = simGradeBySubject[subj.subject] ?? defaultSlider;
                    const simWeight = simWeightBySubject[subj.subject] ?? 1;
                    const hasAdjusted = simGradeBySubject[subj.subject] !== undefined || simWeightBySubject[subj.subject] !== undefined;
                    const projection = simulateNextGrade({
                      grades: subj.grades,
                      nextValue: simVal,
                      nextWeight: simWeight,
                    });
                    const deltaSign = projection.delta > 0 ? '+' : '';
                    const deltaClass = projection.delta > 0
                      ? 'text-success'
                      : projection.delta < 0
                        ? 'text-error'
                        : 'text-on-surface-variant';

                    return (
                      <div
                        data-testid={`grade-simulator-${subj.subject}`}
                        className="rounded-xl bg-surface-container-low/80 border border-outline-variant/60 px-3.5 py-3 space-y-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-semibold text-on-surface">
                              Simula prossimo voto:
                            </span>
                            <span
                              data-testid={`grade-sim-value-${subj.subject}`}
                              className="font-mono text-xs font-bold px-2 py-0.5 rounded-lg bg-primary-container text-on-primary-container tabular-nums"
                            >
                              {formatGradeDisplay(simVal)} ({simVal.toFixed(2)})
                            </span>
                          </div>

                          <div className="flex items-center gap-1">
                            {[1, 1.5, 2].map(w => (
                              <button
                                key={w}
                                type="button"
                                onClick={() => setSimWeightBySubject(prev => ({ ...prev, [subj.subject]: w }))}
                                className={`px-2 py-0.5 rounded-lg font-mono text-[10.5px] font-bold transition-colors ${
                                  simWeight === w
                                    ? 'bg-secondary-container text-on-secondary-container'
                                    : 'bg-surface-container text-on-surface-variant hover:text-on-surface'
                                }`}
                              >
                                ×{w}
                              </button>
                            ))}
                            {hasAdjusted && (
                              <button
                                type="button"
                                onClick={() => {
                                  setSimGradeBySubject(prev => {
                                    const next = { ...prev };
                                    delete next[subj.subject];
                                    return next;
                                  });
                                  setSimWeightBySubject(prev => {
                                    const next = { ...prev };
                                    delete next[subj.subject];
                                    return next;
                                  });
                                }}
                                title="Ripristina simulatore"
                                aria-label="Ripristina simulatore"
                                className="btn-icon w-7 h-7 min-w-[28px] min-h-[28px] text-on-surface-variant"
                              >
                                <span className="icon text-[15px]">restart_alt</span>
                              </button>
                            )}
                          </div>
                        </div>

                        <input
                          type="range"
                          min={1}
                          max={10}
                          step={0.25}
                          value={simVal}
                          onChange={e => setSimGradeBySubject(prev => ({
                            ...prev,
                            [subj.subject]: Number(e.target.value),
                          }))}
                          aria-label={`Simula prossimo voto in ${subj.subject}`}
                          data-testid={`grade-sim-slider-${subj.subject}`}
                          className="w-full h-6 accent-[var(--primary)] cursor-pointer"
                        />

                        <div className="flex items-center justify-between text-[11.5px] font-mono tabular-nums">
                          <span className="text-on-surface-variant">
                            Media simulata:
                          </span>
                          <span
                            data-testid={`grade-sim-result-${subj.subject}`}
                            className="font-bold text-on-surface"
                          >
                            {projection.currentAverage !== null
                              ? `${formatAverage(projection.currentAverage)} → ${formatAverage(projection.simulatedAverage)} `
                              : `${formatAverage(projection.simulatedAverage)} `}
                            {projection.currentAverage !== null && (
                              <span className={deltaClass}>
                                ({deltaSign}{projection.delta.toFixed(2)})
                              </span>
                            )}
                          </span>
                        </div>
                      </div>
                    );
                  })()}

                  {/* Individual Grades List */}
                  {subj.grades.length > 0 && (
                    <div className="space-y-2">
                      <AnimatePresence initial={false}>
                      {subj.grades.map(g => {
                        const kindMeta = GRADE_KINDS[g.kind] || GRADE_KINDS.scritto;
                        const gTone = averageTone(Number(g.value));
                        const badgeClass = gTone === 'success'
                          ? 'bg-success-container text-on-success-container'
                          : gTone === 'warning'
                            ? 'bg-warning-container text-on-warning-container'
                            : 'bg-error-container text-on-error-container';
                        return (
                          <motion.div
                            key={g.id}
                            layout
                            initial={{ opacity: 0, y: 12, scale: 0.94 }}
                            animate={{ opacity: 1, y: 0, scale: 1 }}
                            exit={{ opacity: 0, scale: 0.92, y: -6 }}
                            whileHover={{ x: 2 }}
                            whileTap={{ scale: 0.985 }}
                            transition={SPRING_SNAPPY}
                            className="flex items-center justify-between gap-3 px-3 py-2 rounded-xl bg-surface-container-lowest border border-outline-variant/60 hover:border-primary/40 transition-colors"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <span className={`font-mono text-sm font-bold min-w-[42px] h-9 px-2 rounded-lg flex items-center justify-center tabular-nums shrink-0 ${badgeClass}`}>
                                {g.value_raw || formatGradeDisplay(g.value)}
                              </span>
                              <div className="min-w-0">
                                <div className="text-xs font-semibold text-on-surface flex items-center gap-1.5 flex-wrap">
                                  <span>{kindMeta.label}</span>
                                  {Number(g.weight || 1) !== 1 && (
                                    <span className="font-mono text-[10px] text-on-surface-variant tabular-nums">
                                      · ×{g.weight}
                                    </span>
                                  )}
                                  <span className="font-mono text-[10px] text-on-surface-variant tabular-nums">
                                    · {g.period || 1}° quad.
                                  </span>
                                </div>
                                <div className="text-[11px] text-on-surface-variant truncate">
                                  {g.grade_date
                                    ? fromIso(g.grade_date).toLocaleDateString('it-IT', { day: '2-digit', month: 'short' })
                                    : ''}
                                  {g.note ? `${g.grade_date ? ' · ' : ''}${g.note}` : ''}
                                </div>
                              </div>
                            </div>

                            {onEditGrade && (
                              <button
                                type="button"
                                onClick={() => setGradeModal({ mode: 'edit', grade: g })}
                                className="btn-icon w-9 h-9 min-w-[36px] min-h-[36px] text-on-surface-variant shrink-0"
                                aria-label={`Modifica voto ${g.value_raw || g.value}`}
                                title="Modifica voto"
                              >
                                <span className="icon text-[18px]">edit</span>
                              </button>
                            )}
                          </motion.div>
                        );
                      })}
                      </AnimatePresence>
                    </div>
                  )}
                </motion.div>
              );
            })}
            </AnimatePresence>
          </div>
        </div>
      ) : section === 'absences' ? (
        <div className="space-y-6" data-testid="absences-section">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center p-1 rounded-2xl sm:rounded-full bg-surface-container-highest gap-0.5">
              {[
                { id: 'all', label: 'Tutto' },
                { id: 'absence', label: 'Assenze' },
                { id: 'late', label: 'Ritardi' },
                { id: 'early_exit', label: 'Uscite ant.' },
              ].map(tab => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setAbsenceFilter(tab.id)}
                  className={`relative px-3.5 py-1.5 min-h-[34px] rounded-full text-xs font-semibold transition-colors whitespace-nowrap ${
                    absenceFilter === tab.id
                      ? 'text-primary'
                      : 'text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  {absenceFilter === tab.id && (
                    <SlidingPill layoutId="stats-absence-filter-pill" className="absolute inset-0 rounded-full bg-surface-container-lowest shadow-xs" />
                  )}
                  <span className="relative z-10">{tab.label}</span>
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {onOpenAssistant && (
                <button
                  type="button"
                  onClick={onOpenAssistant}
                  className="btn-tonal px-3.5 py-2 min-h-[42px] text-xs font-semibold"
                >
                  <span className="icon text-[17px]">smart_toy</span>
                  Chiedi all'Assistente
                </button>
              )}
              {onAddAbsence && (
                <button
                  type="button"
                  onClick={() => setAbsenceModal({ mode: 'add' })}
                  data-testid="add-absence-btn"
                  className="btn-primary px-4 py-2 min-h-[42px] text-xs sm:text-sm font-semibold"
                >
                  <span className="icon text-[18px]">add</span>
                  Registra
                </button>
              )}
            </div>
          </div>

          {/* Absences KPI Grid */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <KpiCard
              label="Giorni assenza"
              value={absenceSummary.totalAbsenceDays}
              icon="event_busy"
              tone={absenceSummary.overLimit ? 'error' : 'primary'}
              sub={`${absenceSummary.totalAbsenceHours} ore totali`}
            />
            <KpiCard
              label="Ritardi"
              value={absenceSummary.lateCount}
              icon="schedule"
              sub="ingressi posticipati"
            />
            <KpiCard
              label="Uscite anticipate"
              value={absenceSummary.earlyExitCount}
              icon="logout"
              tone={absenceSummary.unjustifiedCount > 0 ? 'error' : 'success'}
              sub={`${absenceSummary.unjustifiedCount} da giustificare`}
            />
            <KpiCard
              label="Margine annuale"
              value={`${absenceSummary.remainingDays} gg`}
              icon="verified_user"
              tone={absenceSummary.overLimit ? 'error' : absenceSummary.nearLimit ? 'primary' : 'success'}
              sub={`su ${absenceSummary.maxAbsences} consentiti`}
            />
          </div>

          {/* Annual Threshold Progress + Editable Max Days */}
          <div className="card-surface p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="font-mono text-[11px] font-bold tracking-[0.12em] text-on-surface-variant uppercase">
                  SOGLIA MASSIMA ASSENZE
                </div>
                <div className="text-sm font-semibold text-on-surface mt-0.5 tabular-nums">
                  {absenceSummary.totalAbsenceDays} / {absenceSummary.maxAbsences} giorni utilizzati ({absenceSummary.percentUsed}%)
                </div>
              </div>

              {onUpdateMaxAbsences && (
                <form onSubmit={saveMaxAbsThreshold} className="flex items-center gap-2">
                  <label htmlFor="max-absences-input" className="text-xs text-on-surface-variant whitespace-nowrap">
                    Limite annuo:
                  </label>
                  <input
                    id="max-absences-input"
                    type="number"
                    min={1}
                    max={250}
                    value={maxAbsInput}
                    onChange={e => setMaxAbsInput(e.target.value)}
                    data-testid="max-absences-input"
                    className="w-20 text-center font-mono text-xs py-1.5 px-2"
                  />
                  <button
                    type="submit"
                    disabled={savingMaxAbs}
                    data-testid="save-max-absences-btn"
                    className="btn-tonal px-3 py-1.5 min-h-[36px] text-xs font-semibold"
                  >
                    {savingMaxAbs ? '...' : 'Salva'}
                  </button>
                </form>
              )}
            </div>

            <div className="h-2.5 rounded-full bg-surface-container-highest overflow-hidden">
              <motion.div
                className="h-full rounded-full"
                initial={{ scaleX: 0 }}
                animate={{ scaleX: 1 }}
                transition={{ duration: 0.45, ease: EASE_OUT }}
                style={{
                  transformOrigin: 'left center',
                  width: `${Math.max(absenceSummary.totalAbsenceDays > 0 ? 4 : 0, absenceSummary.percentUsed)}%`,
                  background: absenceSummary.overLimit
                    ? 'var(--error)'
                    : absenceSummary.nearLimit
                      ? 'var(--warning)'
                      : 'var(--primary)',
                }}
              />
            </div>
          </div>

          {/* Absences / Delays List */}
          {filteredAbsences.length === 0 ? (
            <div className="card-surface p-8 text-center space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-primary-container text-on-primary-container flex items-center justify-center mx-auto">
                <span className="icon text-[24px]">event_available</span>
              </div>
              <div className="font-display font-bold text-lg text-on-surface">
                Nessuna registrazione trovata
              </div>
              <p className="text-sm text-on-surface-variant max-w-md mx-auto">
                Registra assenze, ritardi o uscite anticipate per monitorare la tua soglia annuale e ricordare le giustificazioni mancanti.
              </p>
              {onAddAbsence && (
                <button
                  type="button"
                  onClick={() => setAbsenceModal({ mode: 'add' })}
                  className="btn-primary px-5 py-2.5 min-h-[44px]"
                >
                  <span className="icon text-[18px]">add</span>
                  Aggiungi registrazione
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-2.5">
              <AnimatePresence initial={false}>
              {filteredAbsences.map(a => {
                const kindMeta = ABSENCE_KINDS[a.kind] || ABSENCE_KINDS.absence;
                return (
                  <motion.div
                    key={a.id}
                    layout
                    initial={{ opacity: 0, y: 10, scale: 0.97 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.95, y: -6 }}
                    transition={SPRING_SNAPPY}
                    data-testid={`absence-row-${a.id}`}
                    className="card-surface px-4 py-3.5 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <div
                        className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                          a.kind === 'absence'
                            ? 'bg-error-container text-on-error-container'
                            : 'bg-warning-container text-on-warning-container'
                        }`}
                      >
                        <span className="icon text-[20px]">{kindMeta.icon}</span>
                      </div>

                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-semibold text-sm text-on-surface">
                            {kindMeta.label}
                          </span>
                          <span className="font-mono text-xs text-on-surface-variant tabular-nums">
                            · {fromIso(a.absence_date).toLocaleDateString('it-IT', { weekday: 'short', day: '2-digit', month: 'short' })}
                          </span>
                          <span className="font-mono text-xs text-on-surface-variant tabular-nums">
                            · {a.hours || 1}h
                          </span>
                        </div>
                        {(a.subject || a.note) && (
                          <div className="text-xs text-on-surface-variant truncate mt-0.5">
                            {a.subject ? `${a.subject}${a.note ? ' · ' : ''}` : ''}
                            {a.note || ''}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {onEditAbsence && (
                        <button
                          type="button"
                          onClick={() => onEditAbsence(a.id, {
                            kind: a.kind || 'absence',
                            absence_date: a.absence_date,
                            hours: a.hours || 1,
                            subject: a.subject || '',
                            justified: !a.justified,
                            note: a.note || '',
                          })}
                          data-testid={`toggle-justified-${a.id}`}
                          className={`px-3 py-1.5 min-h-[36px] rounded-xl text-xs font-semibold transition-colors ${
                            a.justified
                              ? 'bg-success-container text-on-success-container'
                              : 'bg-error-container text-on-error-container'
                          }`}
                        >
                          {a.justified ? 'Giustificata' : 'Da giustificare'}
                        </button>
                      )}

                      {onEditAbsence && (
                        <button
                          type="button"
                          onClick={() => setAbsenceModal({ mode: 'edit', absence: a })}
                          className="btn-icon w-9 h-9 min-w-[36px] min-h-[36px] text-on-surface-variant"
                          aria-label="Modifica registrazione"
                          title="Modifica"
                        >
                          <span className="icon text-[18px]">edit</span>
                        </button>
                      )}
                    </div>
                  </motion.div>
                );
              })}
              </AnimatePresence>
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Period Switch & Week/Month Navigator (placed directly below the section selector) */}
          <div className="flex flex-wrap items-center justify-start sm:justify-end gap-3 mb-5" data-testid="stats-period-bar">
            <div className="flex items-center p-1 rounded-full bg-surface-container-highest">
              {[
                { id: 'week', label: 'Settimana' },
                { id: 'month', label: 'Mese' },
              ].map(p => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => switchPeriod(p.id)}
                  className={`relative px-3.5 py-1.5 min-h-[34px] rounded-full text-xs font-semibold transition-colors whitespace-nowrap ${
                    period === p.id
                      ? 'text-primary'
                      : 'text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  {period === p.id && (
                    <SlidingPill layoutId="stats-period-pill" className="absolute inset-0 rounded-full bg-surface-container-lowest shadow-xs" />
                  )}
                  <span className="relative z-10">{p.label}</span>
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 bg-surface-container-lowest border border-outline-variant rounded-full p-1">
              <button
                type="button"
                onClick={() => shiftOffset(-1)}
                title="Precedente"
                aria-label="Periodo precedente"
                className="btn-icon w-8 h-8 min-w-[32px] min-h-[32px]"
              >
                <span className="icon text-[18px]">chevron_left</span>
              </button>
              <button
                type="button"
                onClick={resetOffset}
                disabled={offset === 0}
                className="font-mono text-xs font-semibold text-on-surface px-2 min-w-[126px] text-center tabular-nums disabled:cursor-default overflow-hidden"
              >
                <DirectionalSlide slideKey={`${period}-${offset}`} direction={rangeDir}>
                  {range.label}
                </DirectionalSlide>
              </button>
              <button
                type="button"
                onClick={() => shiftOffset(1)}
                title="Successivo"
                aria-label="Periodo successivo"
                className="btn-icon w-8 h-8 min-w-[32px] min-h-[32px]"
              >
                <span className="icon text-[18px]">chevron_right</span>
              </button>
            </div>
          </div>

          {/* 2x2 Mobile / 4-col Desktop KPI Grid */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <KpiCard
              label="Ore di lezione"
              value={st.totalHours}
              icon="schedule"
              sub={st.schoolDaysCount ? `${(st.totalHours / st.schoolDaysCount).toFixed(1)}/g · ${st.schoolDaysCount} gg` : null}
            />
            <KpiCard
              label="Materie attive"
              value={st.bySubject.length}
              icon="menu_book"
            />
            <KpiCard
              label="Media voti"
              value={formatAverage(overallGradeStats.average)}
              icon="school"
              tone={overallGradeStats.average === null ? 'primary' : overallGradeStats.average >= 6 ? 'success' : 'error'}
              sub={grades.length ? `${grades.length} voti salvati` : 'Tocca Voti & Media'}
            />
            <KpiCard
              label="Assenze"
              value={`${absenceSummary.totalAbsenceDays} gg`}
              icon="event_busy"
              tone={absenceSummary.overLimit ? 'error' : 'primary'}
              sub={absenceSummary.lateCount ? `${absenceSummary.lateCount} ritard${absenceSummary.lateCount === 1 ? 'o' : 'i'}` : `${st.subs} supplenze`}
            />
          </div>

          {/* Bottom Split: Left Charts / Right Compiti e Verifiche */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 mt-6 items-start">
            <div className="lg:col-span-6 space-y-6">
              {/* Ore per Materia */}
              <div className="card-surface p-5">
                <div className="font-mono text-[11px] font-bold tracking-[0.12em] text-on-surface-variant mb-4">
                  ORE PER MATERIA
                </div>
                {st.bySubject.length === 0 ? (
                  <div className="empty-state">Nessuna lezione nel periodo selezionato.</div>
                ) : (
                  <div key={`subj-bars-${period}-${offset}`} className="space-y-3">
                    {st.bySubject.map((s, idx) => {
                      const barColors = ['var(--primary)', 'var(--secondary)', 'var(--tertiary)', 'var(--accent)'];
                      const barBg = s.color || barColors[idx % barColors.length];
                      return (
                        <div key={s.name} className="grid grid-cols-[minmax(84px,34%)_1fr_40px] items-center gap-3">
                          <div className="text-sm font-medium text-on-surface truncate" title={s.name}>
                            {s.name}
                          </div>
                          <div className="h-3 rounded-full bg-surface-container-highest overflow-hidden">
                            <motion.div
                              className="h-full rounded-full w-full"
                              initial={{ scaleX: 0 }}
                              animate={{ scaleX: Math.max(0.08, s.hours / maxSubj) }}
                              transition={{ duration: 0.45, delay: Math.min(idx * 0.03, 0.2), ease: EASE_OUT }}
                              style={{
                                transformOrigin: 'left center',
                                background: barBg,
                              }}
                            />
                          </div>
                          <div className="font-mono text-xs font-bold text-on-surface text-right tabular-nums">
                            <AnimatedValue value={`${s.hours}h`} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Ore per Giorno */}
              <div className="card-surface p-5">
                <div className="font-mono text-[11px] font-bold tracking-[0.12em] text-on-surface-variant mb-4">
                  ORE PER GIORNO DELLA SETTIMANA
                </div>
                <div key={`day-bars-${period}-${offset}`} className="flex items-end gap-2 sm:gap-3 h-32 pt-2">
                  {schoolWeekDays.map((d, dIdx) => (
                    <div key={d} className="flex-1 flex flex-col items-center justify-end h-full gap-1.5">
                      <span className="font-mono text-xs font-bold text-on-surface tabular-nums">
                        <AnimatedValue value={st.perDay[d]} />
                      </span>
                      <div className="w-full max-w-[42px] h-[84px] flex items-end">
                        <motion.div
                          className="w-full h-full rounded-t-lg bg-primary"
                          initial={{ scaleY: 0, opacity: 0.25 }}
                          animate={{
                            scaleY: Math.max(0.07, st.perDay[d] / maxDay),
                            opacity: st.perDay[d] ? 1 : 0.25,
                          }}
                          transition={{ duration: 0.42, delay: Math.min(dIdx * 0.03, 0.18), ease: EASE_OUT }}
                          style={{ transformOrigin: 'bottom center' }}
                        />
                      </div>
                      <span className="font-mono text-[10px] font-semibold text-on-surface-variant">
                        {d.slice(0, 3).toUpperCase()}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Compiti e Verifiche */}
            <div className="lg:col-span-6 card-surface p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                <div className="flex items-center gap-2">
                  <div className="font-mono text-[11px] font-bold tracking-[0.12em] text-on-surface-variant">
                    COMPITI E VERIFICHE
                  </div>
                  {overdue > 0 && taskFilter === 'todo' && (
                    <span className="font-mono text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-error-container text-on-error-container tabular-nums">
                      {overdue} IN RITARDO
                    </span>
                  )}
                </div>
                {onOpenTasks && (
                  <button
                    type="button"
                    onClick={onOpenTasks}
                    className="text-xs font-semibold text-primary hover:underline whitespace-nowrap"
                  >
                    Apri agenda →
                  </button>
                )}
              </div>

              <div className="inline-flex items-center p-1 rounded-full bg-surface-container-highest mb-4">
                <button
                  type="button"
                  onClick={() => setTaskFilter('todo')}
                  className={`relative px-3.5 py-1.5 min-h-[34px] rounded-full text-xs font-semibold transition-colors tabular-nums whitespace-nowrap ${
                    taskFilter === 'todo'
                      ? 'text-primary'
                      : 'text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  {taskFilter === 'todo' && (
                    <SlidingPill layoutId="stats-task-filter-pill" className="absolute inset-0 rounded-full bg-surface-container-lowest shadow-xs" />
                  )}
                  <span className="relative z-10">Da fare ({todo.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTaskFilter('done')}
                  className={`relative px-3.5 py-1.5 min-h-[34px] rounded-full text-xs font-semibold transition-colors tabular-nums whitespace-nowrap ${
                    taskFilter === 'done'
                      ? 'text-primary'
                      : 'text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  {taskFilter === 'done' && (
                    <SlidingPill layoutId="stats-task-filter-pill" className="absolute inset-0 rounded-full bg-surface-container-lowest shadow-xs" />
                  )}
                  <span className="relative z-10">Fatti ({done.length})</span>
                </button>
              </div>

              {list.length === 0 ? (
                <div className="empty-state">
                  {taskFilter === 'todo' ? 'Niente da fare, tutto in regola! 🎉' : 'Ancora nessun compito completato.'}
                </div>
              ) : (
                <div className="space-y-2">
                  {list.map(n => {
                    const late = !n.done && n.note_date && n.note_date < today;
                    const subj = subjectOf(n);
                    return (
                      <div
                        key={n.id}
                        className={`flex items-center gap-3 px-3.5 py-3 rounded-xl transition-opacity ${
                          n.done ? 'opacity-65' : ''
                        }`}
                        style={{
                          background: `var(--${n.kind}-container)`,
                          color: `var(--on-${n.kind}-container)`,
                        }}
                      >
                        <motion.button
                          type="button"
                          whileTap={{ scale: 0.82 }}
                          transition={SPRING_SNAPPY}
                          className={`task-check${n.done ? ' on' : ''}`}
                          onClick={() => onToggleTask(n.id, !n.done)}
                          title={n.done ? 'Segna come da fare' : 'Segna come fatto'}
                        >
                          <CheckPop checked={n.done} className="inline-flex">
                            {n.done && <span className="icon text-[14px]">check</span>}
                          </CheckPop>
                        </motion.button>

                        <div className="flex-1 min-w-0">
                          <div className={`text-sm font-medium break-words ${n.done ? 'line-through' : ''}`}>
                            {n.content}
                          </div>
                          <div className="font-mono text-[10.5px] opacity-85 mt-0.5 tabular-nums">
                            {TASK_KINDS[n.kind].short}
                            {subj ? ` · ${subj}` : ''}
                            {n.note_date ? ` · ${fromIso(n.note_date).toLocaleDateString('it-IT', { weekday: 'short', day: '2-digit', month: 'short' })}` : ''}
                            {late ? ' · IN RITARDO' : ''}
                          </div>
                        </div>

                        {onEditNote && (
                          <button
                            type="button"
                            className="btn-icon min-w-[34px] min-h-[34px] text-inherit"
                            onClick={() => onEditNote(n)}
                            title="Modifica o sposta data"
                            aria-label={`Modifica ${n.content}`}
                          >
                            <span className="icon text-[18px]">edit</span>
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </>
      )}
      </DirectionalSlide>

      <AnimatePresence>
        {gradeModal && (
          <GradeModal
            key={gradeModal.mode === 'edit' ? `grade-edit-${gradeModal.grade?.id}` : 'grade-add'}
            initialGrade={gradeModal.mode === 'edit' ? gradeModal.grade : null}
            initialSubject={gradeModal.mode === 'add' ? gradeModal.subject : ''}
            defaultPeriod={gradePeriod || getCurrentSchoolPeriod()}
            slots={slots}
            onClose={() => setGradeModal(null)}
            onSave={async (payload) => {
              if (gradeModal.mode === 'edit') {
                await onEditGrade(gradeModal.grade.id, payload);
              } else {
                await onAddGrade(payload);
              }
            }}
            onDelete={onDeleteGrade}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {absenceModal && (
          <AbsenceModal
            key={absenceModal.mode === 'edit' ? `absence-edit-${absenceModal.absence?.id}` : 'absence-add'}
            initialAbsence={absenceModal.mode === 'edit' ? absenceModal.absence : null}
            defaultHours={settings?.hoursPerDay || 5}
            slots={slots}
            onClose={() => setAbsenceModal(null)}
            onSave={async (payload) => {
              if (absenceModal.mode === 'edit') {
                await onEditAbsence(absenceModal.absence.id, payload);
              } else {
                await onAddAbsence(payload);
              }
            }}
            onDelete={onDeleteAbsence}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
