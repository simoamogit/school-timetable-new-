import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import DatePicker from './DatePicker.jsx';
import { EASE_OUT, ModalOverlay, ModalPanel, SPRING_SNAPPY } from './motion.jsx';
import { ShortcutKbdHint, useConfirmShortcut } from '../hooks/useConfirmShortcut.jsx';
import { dayName, fromIso, todayIso } from '../utils/dates.js';
import {
  buildScheduleChangePayload,
  getBellEntryForHour,
  getScheduleChangesForDate,
  minutesToTime,
  parseTimeToMinutes,
  resolveDayTimeline,
  SCHEDULE_CHANGE_KINDS,
} from '../utils/bellSchedule.js';

const KIND_ORDER = ['early_exit', 'late_entry', 'late_exit', 'early_entry'];

const KIND_TONES = {
  early_exit: {
    activeBg: 'bg-error-container text-on-error-container border-error/40',
    icon: 'text-error',
  },
  late_entry: {
    activeBg: 'bg-tertiary-container text-on-tertiary-container border-tertiary/40',
    icon: 'text-tertiary',
  },
  late_exit: {
    activeBg: 'bg-warning-container text-on-warning-container border-warning/40',
    icon: 'text-warning',
  },
  early_entry: {
    activeBg: 'bg-primary-container text-on-primary-container border-primary/40',
    icon: 'text-primary',
  },
};

function buildQuickPresets({ kind, entries }) {
  if (!entries.length) return [];
  const first = entries[0];
  const last = entries[entries.length - 1];

  if (kind === 'early_exit') {
    return entries
      .filter(e => e.endMin < last.endMin)
      .slice(-4)
      .map(e => ({
        time: e.end,
        label: e.end,
        sub: `dopo ${e.hour}ª`,
      }));
  }
  if (kind === 'late_entry') {
    return entries
      .slice(1, 5)
      .map(e => ({
        time: e.start,
        label: e.start,
        sub: `alla ${e.hour}ª`,
      }));
  }
  if (kind === 'late_exit') {
    return [30, 60, 90, 120].map(offset => ({
      time: minutesToTime(last.endMin + offset),
      label: minutesToTime(last.endMin + offset),
      sub: offset === 60 ? '+1 ora' : offset === 120 ? '+2 ore' : `+${offset} min`,
    }));
  }
  if (kind === 'early_entry') {
    return [15, 30, 45, 60]
      .filter(offset => first.startMin - offset >= 6 * 60)
      .map(offset => ({
        time: minutesToTime(first.startMin - offset),
        label: minutesToTime(first.startMin - offset),
        sub: offset === 60 ? '-1 ora' : `-${offset} min`,
      }));
  }
  return [];
}

function defaultTimeForKind({ kind, entries }) {
  if (!entries.length) return '12:00';
  const first = entries[0];
  const last = entries[entries.length - 1];
  if (kind === 'early_exit') {
    const prev = entries.length >= 2 ? entries[entries.length - 2] : null;
    return prev ? prev.end : minutesToTime(Math.max(first.startMin, last.endMin - 60));
  }
  if (kind === 'late_entry') {
    const second = entries.length >= 2 ? entries[1] : null;
    return second ? second.start : minutesToTime(first.startMin + 60);
  }
  if (kind === 'late_exit') {
    return minutesToTime(last.endMin + 60);
  }
  if (kind === 'early_entry') {
    return minutesToTime(Math.max(6 * 60, first.startMin - 30));
  }
  return '12:00';
}

export default function ScheduleChangeModal({
  initialDate = null,
  initialKind = 'early_exit',
  editingChange = null,
  settings,
  hours = [],
  substitutions = [],
  onClose,
  onSave,
  onDelete,
}) {
  const schoolDays = settings?.schoolDays || [];
  const bellSchedule = settings?.bellSchedule || [];

  const [dateIso, setDateIso] = useState(
    editingChange?.dateIso || initialDate || todayIso()
  );
  const [kind, setKind] = useState(editingChange?.kind || initialKind || 'early_exit');
  const [reason, setReason] = useState(editingChange?.reason || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const targetDay = useMemo(() => {
    try {
      return dayName(fromIso(dateIso));
    } catch {
      return '';
    }
  }, [dateIso]);

  const isSchoolDay = schoolDays.includes(targetDay);

  const baseEntries = useMemo(() => (
    hours
      .map(h => {
        const e = getBellEntryForHour(bellSchedule, h, targetDay);
        return {
          hour: Number(h),
          start: e.start,
          end: e.end,
          startMin: parseTimeToMinutes(e.start),
          endMin: parseTimeToMinutes(e.end),
        };
      })
      .sort((a, b) => a.startMin - b.startMin)
  ), [bellSchedule, hours, targetDay]);

  const [time, setTime] = useState(() => (
    editingChange?.time || defaultTimeForKind({ kind: editingChange?.kind || initialKind || 'early_exit', entries: baseEntries })
  ));

  // Aggiorna l'orario di default solo quando l'utente cambia tipo di variazione e non sta modificando una voce esistente
  const selectKind = (nextKind) => {
    setKind(nextKind);
    setError('');
    if (!editingChange || editingChange.kind !== nextKind) {
      setTime(defaultTimeForKind({ kind: nextKind, entries: baseEntries }));
    }
  };

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const presets = useMemo(
    () => buildQuickPresets({ kind, entries: baseEntries }),
    [kind, baseEntries]
  );

  const existingForDate = useMemo(
    () => getScheduleChangesForDate(substitutions, dateIso),
    [substitutions, dateIso]
  );

  const sameDirectionExisting = useMemo(() => {
    const dir = SCHEDULE_CHANGE_KINDS[kind]?.direction;
    if (!dir) return null;
    if (editingChange) return editingChange;
    return existingForDate.find(c => c.direction === dir) || null;
  }, [existingForDate, kind, editingChange]);

  const previewTimeline = useMemo(() => {
    if (!baseEntries.length || !time) return null;
    const payload = buildScheduleChangePayload({
      kind,
      dateIso,
      day: targetDay,
      time,
      reason,
      bellSchedule,
      hours,
    });
    if (!payload) return null;
    const filteredSubs = substitutions.filter(s => {
      if (editingChange && s.id === editingChange.id) return false;
      if (sameDirectionExisting && s.id === sameDirectionExisting.id) return false;
      return true;
    });
    return resolveDayTimeline({
      bellSchedule,
      day: targetDay,
      hours,
      dateIso,
      substitutions: [...filteredSubs, { ...payload, id: Number.MAX_SAFE_INTEGER }],
    });
  }, [baseEntries.length, kind, dateIso, targetDay, time, reason, bellSchedule, hours, substitutions, editingChange, sameDirectionExisting]);

  const handleSubmit = async (e) => {
    e?.preventDefault();
    setError('');

    if (!dateIso || !targetDay) {
      setError('Seleziona una data valida.');
      return;
    }
    if (!isSchoolDay) {
      setError(`${targetDay} non è tra i giorni scolastici configurati.`);
      return;
    }
    const tMin = parseTimeToMinutes(time);
    if (tMin === null) {
      setError('Inserisci un orario valido (HH:MM).');
      return;
    }

    const firstMin = baseEntries[0]?.startMin;
    const lastMin = baseEntries[baseEntries.length - 1]?.endMin;
    if (kind === 'early_exit' && lastMin !== undefined && tMin >= lastMin) {
      setError(`Per un'uscita anticipata scegli un orario prima delle ${baseEntries[baseEntries.length - 1].end}.`);
      return;
    }
    if (kind === 'late_entry' && firstMin !== undefined && tMin <= firstMin) {
      setError(`Per un'entrata posticipata scegli un orario dopo le ${baseEntries[0].start}.`);
      return;
    }
    if (kind === 'late_exit' && lastMin !== undefined && tMin <= lastMin) {
      setError(`Per un'uscita posticipata scegli un orario dopo le ${baseEntries[baseEntries.length - 1].end}.`);
      return;
    }
    if (kind === 'early_entry' && firstMin !== undefined && tMin >= firstMin) {
      setError(`Per un'entrata anticipata scegli un orario prima delle ${baseEntries[0].start}.`);
      return;
    }

    const payload = buildScheduleChangePayload({
      kind,
      dateIso,
      day: targetDay,
      time,
      reason,
      bellSchedule,
      hours,
    });
    if (!payload) {
      setError('Dati non validi.');
      return;
    }

    setSaving(true);
    try {
      await onSave?.(payload, sameDirectionExisting?.id || null);
      onClose?.();
    } catch {
      setError('Impossibile salvare la variazione. Riprova.');
    } finally {
      setSaving(false);
    }
  };

  useConfirmShortcut(() => handleSubmit(), !saving);

  const handleLoadExisting = (change) => {
    setKind(change.kind);
    setDateIso(change.dateIso || dateIso);
    if (change.time) setTime(change.time);
    setReason(change.reason || '');
    setError('');
  };

  return (
    <ModalOverlay onBackdropClick={onClose}>
      <ModalPanel
        role="dialog"
        ariaLabel="Variazione orario di entrata o uscita"
        testId="schedule-change-modal"
        className="modal max-w-[460px] w-full"
      >
        <div className="flex items-start justify-between gap-3 mb-4">
          <div>
            <div className="font-mono text-[10px] font-bold tracking-[0.12em] text-primary uppercase mb-1">
              {sameDirectionExisting ? 'MODIFICA ORARIO' : 'VARIAZIONE ORARIO'}
            </div>
            <h2 className="font-display font-bold text-xl text-on-surface leading-tight">
              Entrata e uscita
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi"
            className="w-9 h-9 rounded-full flex items-center justify-center text-on-surface-variant hover:bg-surface-container-high transition-colors shrink-0"
          >
            <span className="icon text-[20px]">close</span>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Type selector (2x2) */}
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Tipo di variazione">
            {KIND_ORDER.map(k => {
              const meta = SCHEDULE_CHANGE_KINDS[k];
              const active = kind === k;
              const tone = KIND_TONES[k];
              return (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  data-testid={`schedule-kind-${k}`}
                  onClick={() => selectKind(k)}
                  className={`relative rounded-2xl px-3 py-2.5 border text-left transition-colors flex items-center gap-2 min-h-[46px] ${
                    active
                      ? tone.activeBg
                      : 'bg-surface-container-low border-outline-variant/70 text-on-surface-variant hover:bg-surface-container'
                  }`}
                >
                  <span className={`icon text-[18px] shrink-0 ${active ? '' : tone.icon}`}>
                    {meta.icon}
                  </span>
                  <span className="text-xs font-semibold leading-tight">
                    {meta.label}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Date & Time */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-mono text-[10px] font-bold tracking-[0.08em] text-on-surface-variant uppercase mb-1.5">
                Data ({targetDay || '—'})
              </label>
              <DatePicker value={dateIso} onChange={v => { setDateIso(v); setError(''); }} />
            </div>

            <div>
              <label
                htmlFor="schedule-change-time"
                className="block font-mono text-[10px] font-bold tracking-[0.08em] text-on-surface-variant uppercase mb-1.5"
              >
                Orario {SCHEDULE_CHANGE_KINDS[kind]?.direction === 'entry' ? 'di entrata' : 'di uscita'}
              </label>
              <input
                id="schedule-change-time"
                data-testid="schedule-change-time"
                type="time"
                value={time}
                onChange={e => { setTime(e.target.value); setError(''); }}
                className="w-full"
                required
              />
            </div>
          </div>

          {/* Quick presets */}
          {presets.length > 0 && isSchoolDay && (
            <div className="flex flex-wrap gap-1.5">
              {presets.map(p => {
                const selected = time === p.time;
                return (
                  <motion.button
                    key={p.time}
                    type="button"
                    whileTap={{ scale: 0.94 }}
                    transition={SPRING_SNAPPY}
                    onClick={() => { setTime(p.time); setError(''); }}
                    className={`px-2.5 py-1.5 rounded-full text-xs font-medium border transition-colors inline-flex items-center gap-1 tabular-nums ${
                      selected
                        ? 'bg-primary text-on-primary border-primary'
                        : 'bg-surface-container-low text-on-surface border-outline-variant hover:bg-surface-container'
                    }`}
                  >
                    <span className="font-mono font-bold">{p.label}</span>
                    <span className={`text-[10.5px] ${selected ? 'opacity-90' : 'text-on-surface-variant'}`}>
                      · {p.sub}
                    </span>
                  </motion.button>
                );
              })}
            </div>
          )}

          {/* Optional reason */}
          <div>
            <label
              htmlFor="schedule-change-reason"
              className="block font-mono text-[10px] font-bold tracking-[0.08em] text-on-surface-variant uppercase mb-1.5"
            >
              Motivo (opzionale)
            </label>
            <input
              id="schedule-change-reason"
              data-testid="schedule-change-reason"
              type="text"
              value={reason}
              onChange={e => setReason(e.target.value)}
              placeholder="Es. Manca prof. Rossi, assemblea..."
              maxLength={120}
              className="w-full"
            />
          </div>

          {/* Live effect preview */}
          <AnimatePresence mode="wait" initial={false}>
            {previewTimeline && isSchoolDay && (
              <motion.div
                key={`${kind}-${dateIso}-${time}`}
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.16, ease: EASE_OUT }}
                data-testid="schedule-change-preview"
                className="rounded-2xl bg-surface-container-low border border-outline-variant px-3.5 py-2.5 text-xs space-y-1"
              >
                <div className="flex items-center gap-1.5 font-semibold text-on-surface">
                  <span className="icon text-[15px] text-primary">info</span>
                  <span>
                    {previewTimeline.allSkipped
                      ? 'Tutte le lezioni di questa giornata risultano annullate.'
                      : `Giornata: ${previewTimeline.effectiveFirstBellTime} – ${previewTimeline.effectiveLastBellTime}`}
                  </span>
                  {!previewTimeline.allSkipped && (
                    <span className="font-mono text-[10.5px] text-on-surface-variant line-through tabular-nums ml-1">
                      {previewTimeline.normalFirstBellTime}–{previewTimeline.normalLastBellTime}
                    </span>
                  )}
                </div>
                {previewTimeline.skippedHours.length > 0 && (
                  <div className="text-on-surface-variant text-[11.5px]">
                    Ore saltate (escluse anche dallo zaino):{' '}
                    <span className="font-semibold text-on-surface">
                      {previewTimeline.skippedHours.map(h => `${h}ª`).join(', ')}
                    </span>
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>

          {error && (
            <div className="text-xs font-medium text-error bg-error-container/50 rounded-xl px-3 py-2">
              {error}
            </div>
          )}

          {/* Actions */}
          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="btn btn-ghost min-h-[40px] px-4 rounded-full text-xs font-semibold"
            >
              Annulla
            </button>
            <button
              type="submit"
              disabled={saving}
              data-testid="schedule-change-save"
              className="btn btn-primary min-h-[40px] px-5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <span className="icon text-[16px]">check</span>
              <span>{saving ? 'Salvataggio...' : sameDirectionExisting ? 'Aggiorna orario' : 'Salva variazione'}</span>
              <ShortcutKbdHint />
            </button>
          </div>
        </form>

        {/* Active changes on this date */}
        {existingForDate.length > 0 && (
          <div className="mt-5 pt-4 border-t border-outline-variant">
            <div className="font-mono text-[10px] font-bold tracking-[0.08em] text-on-surface-variant uppercase mb-2">
              Variazioni già attive per {targetDay}
            </div>
            <div className="space-y-1.5">
              {existingForDate.map(c => (
                <div
                  key={c.id}
                  className="flex items-center justify-between gap-2 rounded-xl bg-surface-container-low border border-outline-variant/60 px-3 py-2 text-xs"
                >
                  <button
                    type="button"
                    onClick={() => handleLoadExisting(c)}
                    className="flex items-center gap-2 min-w-0 text-left flex-1"
                  >
                    <span className="icon text-[16px] text-primary shrink-0">{c.icon}</span>
                    <span className="min-w-0">
                      <span className="font-semibold text-on-surface">{c.label}</span>
                      {c.time && (
                        <span className="font-mono font-bold text-primary ml-1.5 tabular-nums">{c.time}</span>
                      )}
                      {c.reason && (
                        <span className="block text-[11px] text-on-surface-variant truncate">{c.reason}</span>
                      )}
                    </span>
                  </button>
                  {onDelete && (
                    <button
                      type="button"
                      onClick={() => onDelete(c.id)}
                      aria-label={`Rimuovi ${c.label}`}
                      className="w-8 h-8 rounded-full flex items-center justify-center text-on-surface-variant hover:text-error hover:bg-error-container/50 transition-colors shrink-0"
                    >
                      <span className="icon text-[16px]">delete</span>
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </ModalPanel>
    </ModalOverlay>
  );
}
