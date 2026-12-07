import { useMemo, useState } from 'react';
import { addDays, dayName, fromIso, mondayOf, toIso, todayIso, TASK_KINDS, isTask } from '../utils/dates.js';
import { getNoteSubject } from '../utils/tasks.js';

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
    subs += substitutions.filter(x => x.sub_date === iso).length;
  }
  const bySubject = [...subjects.entries()]
    .map(([name, v]) => ({ name, ...v }))
    .sort((a, b) => b.hours - a.hours || a.name.localeCompare(b.name));
  return { bySubject, perDay, totalHours, freeHours, schoolDaysCount, vacationDays, subs };
}

function KpiCard({ label, value, sub, icon }) {
  return (
    <div className="card-surface p-4 sm:p-5 flex flex-col justify-between gap-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-on-surface-variant">{label}</span>
        <span className="icon text-[18px] text-primary opacity-80">{icon}</span>
      </div>
      <div className="font-mono text-2xl sm:text-[28px] font-bold text-primary leading-none tabular-nums">
        {value}
      </div>
      {sub && (
        <div className="font-mono text-[11px] text-on-surface-variant tabular-nums">
          {sub}
        </div>
      )}
    </div>
  );
}

export default function StatsPage({ settings, slots, notes, substitutions, vacations = [], hiddenHours = [], onToggleTask, onEditNote, onOpenTasks }) {
  const [period, setPeriod] = useState('week');
  const [offset, setOffset] = useState(0);
  const [taskFilter, setTaskFilter] = useState('todo');

  const range = useMemo(() => rangeFor(period, offset), [period, offset]);
  const st = useMemo(
    () => computeStats(range.dates, { settings, slots, substitutions, vacations, hiddenHours }),
    [range, settings, slots, substitutions, vacations, hiddenHours]
  );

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

  return (
    <div className="w-full">
      {/* Header + Period Controls */}
      <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
        <div>
          <div className="font-mono text-[11px] font-bold tracking-[0.12em] text-primary uppercase mb-1">
            RIEPILOGO PERIODICO
          </div>
          <h1 className="font-display font-bold text-2xl sm:text-[32px] leading-tight text-on-surface">
            Statistiche
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center p-1 rounded-full bg-surface-container-highest">
            <button
              type="button"
              onClick={() => { setPeriod('week'); setOffset(0); }}
              className={`px-3.5 py-1.5 min-h-[34px] rounded-full text-xs font-semibold transition-all whitespace-nowrap ${
                period === 'week'
                  ? 'bg-surface-container-lowest text-primary shadow-xs'
                  : 'text-on-surface-variant hover:text-on-surface'
              }`}
            >
              Settimana
            </button>
            <button
              type="button"
              onClick={() => { setPeriod('month'); setOffset(0); }}
              className={`px-3.5 py-1.5 min-h-[34px] rounded-full text-xs font-semibold transition-all whitespace-nowrap ${
                period === 'month'
                  ? 'bg-surface-container-lowest text-primary shadow-xs'
                  : 'text-on-surface-variant hover:text-on-surface'
              }`}
            >
              Mese
            </button>
          </div>

          <div className="flex items-center gap-1 bg-surface-container-lowest border border-outline-variant rounded-full p-1">
            <button
              type="button"
              onClick={() => setOffset(o => o - 1)}
              title="Precedente"
              aria-label="Periodo precedente"
              className="btn-icon w-8 h-8 min-w-[32px] min-h-[32px]"
            >
              <span className="icon text-[18px]">chevron_left</span>
            </button>
            <button
              type="button"
              onClick={() => setOffset(0)}
              disabled={offset === 0}
              className="font-mono text-xs font-semibold text-on-surface px-2 min-w-[126px] text-center tabular-nums disabled:cursor-default"
            >
              {range.label}
            </button>
            <button
              type="button"
              onClick={() => setOffset(o => o + 1)}
              title="Successivo"
              aria-label="Periodo successivo"
              className="btn-icon w-8 h-8 min-w-[32px] min-h-[32px]"
            >
              <span className="icon text-[18px]">chevron_right</span>
            </button>
          </div>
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
          label="Ore libere"
          value={st.freeHours}
          icon="event_available"
        />
        <KpiCard
          label="Supplenze"
          value={st.subs}
          icon="swap_horiz"
          sub={st.vacationDays ? `${st.vacationDays} gg vacanza` : null}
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
              <div className="space-y-3">
                {st.bySubject.map((s, idx) => {
                  const barColors = ['var(--primary)', 'var(--secondary)', 'var(--tertiary)', 'var(--accent)'];
                  const barBg = s.color || barColors[idx % barColors.length];
                  return (
                    <div key={s.name} className="grid grid-cols-[minmax(84px,34%)_1fr_40px] items-center gap-3">
                      <div className="text-sm font-medium text-on-surface truncate" title={s.name}>
                        {s.name}
                      </div>
                      <div className="h-3 rounded-full bg-surface-container-highest overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all duration-300"
                          style={{
                            width: `${Math.max(8, (s.hours / maxSubj) * 100)}%`,
                            background: barBg,
                          }}
                        />
                      </div>
                      <div className="font-mono text-xs font-bold text-on-surface text-right tabular-nums">
                        {s.hours}h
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
            <div className="flex items-end gap-2 sm:gap-3 h-32 pt-2">
              {schoolWeekDays.map(d => (
                <div key={d} className="flex-1 flex flex-col items-center justify-end h-full gap-1.5">
                  <span className="font-mono text-xs font-bold text-on-surface tabular-nums">
                    {st.perDay[d]}
                  </span>
                  <div
                    className="w-full max-w-[42px] rounded-t-lg bg-primary transition-all duration-300"
                    style={{
                      height: `${Math.max(6, (st.perDay[d] / maxDay) * 84)}px`,
                      opacity: st.perDay[d] ? 1 : 0.25,
                    }}
                  />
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
              className={`px-3.5 py-1.5 min-h-[34px] rounded-full text-xs font-semibold transition-all tabular-nums whitespace-nowrap ${
                taskFilter === 'todo'
                  ? 'bg-surface-container-lowest text-primary shadow-xs'
                  : 'text-on-surface-variant hover:text-on-surface'
              }`}
            >
              Da fare ({todo.length})
            </button>
            <button
              type="button"
              onClick={() => setTaskFilter('done')}
              className={`px-3.5 py-1.5 min-h-[34px] rounded-full text-xs font-semibold transition-all tabular-nums whitespace-nowrap ${
                taskFilter === 'done'
                  ? 'bg-surface-container-lowest text-primary shadow-xs'
                  : 'text-on-surface-variant hover:text-on-surface'
              }`}
            >
              Fatti ({done.length})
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
                    <button
                      type="button"
                      className={`task-check${n.done ? ' on' : ''}`}
                      onClick={() => onToggleTask(n.id, !n.done)}
                      title={n.done ? 'Segna come da fare' : 'Segna come fatto'}
                    >
                      {n.done && <span className="icon text-[14px]">check</span>}
                    </button>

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
    </div>
  );
}
