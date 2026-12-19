import { useState, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import api from '../api/index.js';
import { generateBellSchedule } from '../utils/bellSchedule.js';
import { EASE_OUT, SPRING_SOFT } from '../components/motion.jsx';

const ALL_DAYS = ['Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì', 'Sabato'];

export default function SetupPage({ onComplete }) {
  const [selectedDays, setSelectedDays] = useState(['Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì']);
  const [hoursPerDay, setHoursPerDay] = useState(6);
  const [customizeBell, setCustomizeBell] = useState(false);
  const [firstStart, setFirstStart] = useState('08:00');
  const [lessonMin, setLessonMin] = useState(60);
  const [breakAfter, setBreakAfter] = useState(2);
  const [breakMin, setBreakMin] = useState(15);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const toggleDay = day => setSelectedDays(prev =>
    prev.includes(day) ? prev.filter(d => d !== day) : [...prev, day]
  );

  const previewSchedule = useMemo(() => generateBellSchedule({
    firstStart,
    lessonMinutes: lessonMin,
    hoursCount: hoursPerDay,
    breakAfterHour: breakAfter,
    breakMinutes: breakAfter > 0 ? breakMin : 0,
  }), [firstStart, lessonMin, hoursPerDay, breakAfter, breakMin]);

  const save = async () => {
    if (selectedDays.length === 0) return setError('Seleziona almeno un giorno');
    setError('');
    setLoading(true);
    try {
      const ordered = ALL_DAYS.filter(d => selectedDays.includes(d));
      await api.post('/timetable/settings', { schoolDays: ordered, hoursPerDay: Number(hoursPerDay) });
      if (customizeBell) {
        await api.post('/timetable/settings/bell-schedule', {
          bellSchedule: { default: previewSchedule, byDay: {} },
        });
      }
      onComplete();
    } catch (e) {
      setError(e.response?.data?.error || 'Errore nel salvataggio');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-surface text-on-surface flex items-center justify-center p-4 sm:p-6">
      <motion.div
        initial={{ opacity: 0, y: 18, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={SPRING_SOFT}
        className="w-full max-w-2xl rounded-3xl bg-surface-container-lowest border border-outline-variant p-6 sm:p-8 shadow-sm"
      >
        <div className="mb-6">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-primary-container text-on-primary-container font-mono text-[11px] font-bold tracking-[0.1em] mb-3">
            PRIMO ACCESSO
          </div>
          <h1 className="font-display font-bold text-2xl sm:text-[30px] leading-tight text-on-surface">
            Configura il tuo orario
          </h1>
          <p className="text-sm text-on-surface-variant mt-1.5">
            Potrai modificare giorni, ore e campanella in seguito dalle impostazioni.
          </p>
        </div>

        {error && (
          <div className="rounded-xl bg-error-container text-on-error-container px-4 py-3 mb-5 text-sm">
            {error}
          </div>
        )}

        {/* Giorni scolastici */}
        <div className="mb-6">
          <label className="label">Giorni scolastici</label>
          <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 mt-2">
            {ALL_DAYS.map(day => {
              const active = selectedDays.includes(day);
              return (
                <motion.button
                  key={day}
                  type="button"
                  whileTap={{ scale: 0.95 }}
                  onClick={() => toggleDay(day)}
                  aria-pressed={active}
                  className={`min-h-[44px] px-3 py-2 rounded-xl border text-sm font-medium flex items-center justify-center gap-1.5 transition-colors ${
                    active
                      ? 'bg-primary-container border-primary text-on-primary-container font-semibold'
                      : 'bg-surface-container-low border-outline-variant text-on-surface-variant hover:bg-surface-container'
                  }`}
                >
                  {active && <span className="icon text-[16px]">check</span>}
                  <span>{day.slice(0, 3)}</span>
                </motion.button>
              );
            })}
          </div>
        </div>

        {/* Stepper Ore massime */}
        <div className="mb-6">
          <label className="label">Ore massime per giorno</label>
          <div className="flex items-center justify-between gap-4 rounded-2xl bg-surface-container-low border border-outline-variant p-3 mt-2">
            <div className="text-sm text-on-surface-variant pl-1">
              Numero di ore nella griglia giornaliera
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                aria-label="Diminuisci ore"
                disabled={hoursPerDay <= 1}
                onClick={() => setHoursPerDay(h => Math.max(1, Number(h) - 1))}
                className="w-11 h-11 rounded-xl border border-outline-variant bg-surface-container-lowest text-on-surface flex items-center justify-center disabled:opacity-40 hover:bg-surface-container transition-colors"
              >
                <span className="icon text-[20px]">remove</span>
              </button>
              <span className="font-mono text-lg font-bold text-primary min-w-[40px] text-center tabular-nums">
                {hoursPerDay}
              </span>
              <button
                type="button"
                aria-label="Aumenta ore"
                disabled={hoursPerDay >= 12}
                onClick={() => setHoursPerDay(h => Math.min(12, Number(h) + 1))}
                className="w-11 h-11 rounded-xl border border-outline-variant bg-surface-container-lowest text-on-surface flex items-center justify-center disabled:opacity-40 hover:bg-surface-container transition-colors"
              >
                <span className="icon text-[20px]">add</span>
              </button>
            </div>
          </div>
        </div>

        {/* Opzione campanella e intervallo */}
        <div className="mb-6 rounded-2xl border border-outline-variant bg-surface-container-low p-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-sm font-semibold text-on-surface">Orari campanella e intervallo</div>
              <div className="text-xs text-on-surface-variant">
                {customizeBell
                  ? 'Personalizzazione attiva: moduli e pausa configurabili subito.'
                  : 'Standard (08:00, moduli da 60 min). Attiva per impostare la tua campanella.'}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setCustomizeBell(v => !v)}
              aria-pressed={customizeBell}
              className={`px-3.5 py-2 min-h-[40px] rounded-full text-xs font-semibold whitespace-nowrap transition-colors ${
                customizeBell
                  ? 'bg-primary text-on-primary'
                  : 'bg-surface-container-lowest border border-outline-variant text-on-surface hover:bg-surface-container'
              }`}
            >
              {customizeBell ? 'Attiva' : 'Personalizza'}
            </button>
          </div>

          <AnimatePresence initial={false}>
            {customizeBell && (
              <motion.div
                key="bell-config"
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.24, ease: EASE_OUT }}
                style={{ overflow: 'hidden' }}
              >
                <div className="mt-4 pt-4 border-t border-outline-variant/60 space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label htmlFor="setup-first-start" className="label">Inizio 1ª ora</label>
                  <input
                    id="setup-first-start"
                    type="time"
                    value={firstStart}
                    onChange={e => setFirstStart(e.target.value)}
                  />
                </div>
                <div>
                  <label htmlFor="setup-lesson-min" className="label">Modulo</label>
                  <select
                    id="setup-lesson-min"
                    value={lessonMin}
                    onChange={e => setLessonMin(Number(e.target.value))}
                  >
                    {[40, 45, 50, 55, 60].map(m => <option key={m} value={m}>{m} min</option>)}
                  </select>
                </div>
                <div>
                  <label htmlFor="setup-break-after" className="label">Intervallo</label>
                  <select
                    id="setup-break-after"
                    value={breakAfter}
                    onChange={e => setBreakAfter(Number(e.target.value))}
                  >
                    <option value={0}>Nessuno</option>
                    {Array.from({ length: Math.max(0, hoursPerDay - 1) }, (_, i) => i + 1).map(h => (
                      <option key={h} value={h}>Dopo {h}ª ora</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="setup-break-min" className="label">Pausa</label>
                  <select
                    id="setup-break-min"
                    value={breakMin}
                    disabled={breakAfter === 0}
                    onChange={e => setBreakMin(Number(e.target.value))}
                  >
                    {[10, 15, 20, 25, 30].map(m => <option key={m} value={m}>{m} min</option>)}
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5 pt-1">
                {previewSchedule.map(slot => (
                  <span
                    key={slot.hour}
                    className="font-mono text-[11px] tabular-nums px-2.5 py-1 rounded-lg bg-surface-container-lowest border border-outline-variant text-on-surface-variant"
                  >
                    <strong className="text-on-surface">{slot.hour}ª</strong> {slot.start}–{slot.end}
                  </span>
                ))}
              </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Summary pill */}
        <div className="rounded-2xl bg-primary-container text-on-primary-container px-4 py-3 mb-5 text-sm flex items-center justify-between gap-2">
          <span>Configurazione griglia settimanale</span>
          <strong className="font-mono tabular-nums">
            {selectedDays.length} giorni × {hoursPerDay} ore = {selectedDays.length * hoursPerDay} celle
          </strong>
        </div>

        <button
          type="button"
          onClick={save}
          disabled={loading}
          className="btn-primary w-full min-h-[48px] text-[15px]"
        >
          {loading ? 'Salvataggio...' : 'Salva e vai all\'orario'}
        </button>
      </motion.div>
    </div>
  );
}