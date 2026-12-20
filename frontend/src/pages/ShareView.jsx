import { Fragment, useState, useEffect } from 'react';
import api from '../api/index.js';
import { getContrastText } from '../constants/colors.js';
import { getBellEntryForHour, getWeeklyBreakRow, hasCustomBellSchedule, isScheduleChangeSub, parseTimeToMinutes } from '../utils/bellSchedule.js';
import { TASK_KINDS, isTask } from '../utils/dates.js';

export default function ShareView({ token }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [expandedCell, setExpandedCell] = useState(null);
  const [mobileDay, setMobileDay] = useState(null);
  const [theme, setTheme] = useState(() => document.documentElement.getAttribute('data-theme') || 'dark');

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.classList.toggle('dark', theme === 'dark');
    localStorage.setItem('theme', theme);
  }, [theme]);

  useEffect(() => {
    api.get(`/timetable/view/${token}`)
      .then(res => {
        setData(res.data);
        const days = res.data?.settings?.schoolDays || [];
        if (days.length > 0) setMobileDay(days[0]);
      })
      .catch(e => setError(e.response?.data?.error || 'Link non valido o scaduto'))
      .finally(() => setLoading(false));
  }, [token]);

  if (loading) {
    return (
      <div className="min-h-screen bg-surface text-on-surface-variant flex items-center justify-center font-mono text-xs tracking-[0.12em]">
        CARICAMENTO...
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen bg-surface text-on-surface flex flex-col items-center justify-center gap-3 p-6 text-center">
        <div className="w-12 h-12 rounded-2xl bg-error-container text-on-error-container flex items-center justify-center">
          <span className="icon text-[24px]">lock</span>
        </div>
        <h2 className="font-display text-xl font-bold">{error}</h2>
        <p className="text-sm text-on-surface-variant">Il proprietario potrebbe aver revocato l'accesso.</p>
        <a href="/" className="btn-primary mt-2 px-5 py-2.5 text-sm no-underline">
          Crea il tuo orario
        </a>
      </div>
    );
  }

  const { username, avatarColor, settings, slots, notes, substitutions } = data;
  const { schoolDays = [], hoursPerDay = 6 } = settings;
  const hours = Array.from({ length: hoursPerDay }, (_, i) => i + 1);
  const bellSchedule = settings?.bellSchedule || [];
  const hasBell = hasCustomBellSchedule(bellSchedule);
  const activeMobileDay = mobileDay && schoolDays.includes(mobileDay) ? mobileDay : schoolDays[0];

  const getSlot = (day, hour) => slots.find(s => s.day === day && s.hour === hour);
  const getCellNotes = (day, hour) =>
    notes
      .filter(n => n.day === day && n.hour === hour)
      .sort((a, b) => {
        if (a.note_date && b.note_date) return new Date(a.note_date) - new Date(b.note_date);
        if (a.note_date) return -1;
        if (b.note_date) return 1;
        return 0;
      });
  const getCellSubs = (day, hour) =>
    substitutions
      .filter(s => !isScheduleChangeSub(s) && s.day === day && s.hour <= hour && (s.hour_to || s.hour) >= hour)
      .sort((a, b) => new Date(a.sub_date) - new Date(b.sub_date));

  const cellKey = (day, hour) => `${day}-${hour}`;
  const isExpanded = (day, hour) => expandedCell === cellKey(day, hour);
  const toggleExpand = (day, hour) => {
    const k = cellKey(day, hour);
    setExpandedCell(prev => (prev === k ? null : k));
  };

  return (
    <div className="min-h-screen bg-surface text-on-surface flex flex-col">
      {/* Public Header */}
      <header className="sticky top-0 z-40 h-14 lg:h-16 bg-surface/92 backdrop-blur-md border-b border-outline-variant">
        <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold shrink-0"
              style={{
                background: avatarColor || 'var(--primary)',
                color: avatarColor ? getContrastText(avatarColor) : 'var(--on-primary)',
              }}
            >
              {(username || '?')[0].toUpperCase()}
            </div>
            <div className="min-w-0 flex items-center gap-2">
              <span className="font-display font-bold text-sm sm:text-base truncate">
                Orario di {username}
              </span>
              <span className="hidden sm:inline-flex font-mono text-[10px] font-bold tracking-wider px-2.5 py-0.5 rounded-full bg-surface-container-high text-on-surface-variant whitespace-nowrap">
                SOLA LETTURA
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setTheme(t => (t === 'dark' ? 'light' : 'dark'))}
              aria-label="Cambia tema"
              title="Cambia tema"
              className="btn-icon w-9 h-9 min-w-[36px] min-h-[36px]"
            >
              <span className="icon text-[20px]">{theme === 'dark' ? 'light_mode' : 'dark_mode'}</span>
            </button>
            <a
              href="/"
              className="btn-primary px-4 py-2 min-h-[38px] text-xs sm:text-sm no-underline whitespace-nowrap"
            >
              Crea il tuo orario
            </a>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-5 pb-12">
        <div className="mb-4 flex items-center justify-between gap-2 flex-wrap">
          <div className="font-mono text-[11px] font-semibold text-on-surface-variant tracking-wider">
            {notes.length} NOTE E COMPITI · {substitutions.length} SUPPLENZE · TOCCA UNA CELLA PER I DETTAGLI
          </div>
        </div>

        {/* MOBILE VIEW (< lg): Day pill selector + Vertical hour cards */}
        <div className="lg:hidden">
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-3 mb-3">
            {schoolDays.map(day => {
              const active = day === activeMobileDay;
              return (
                <button
                  key={day}
                  type="button"
                  onClick={() => setMobileDay(day)}
                  className={`min-h-[42px] px-4 py-2 rounded-full text-sm font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    active
                      ? 'bg-primary text-on-primary'
                      : 'bg-surface-container-low border border-outline-variant text-on-surface-variant'
                  }`}
                >
                  {day.slice(0, 3)}
                </button>
              );
            })}
          </div>

          {activeMobileDay && (
            <div className="flex flex-col gap-2.5">
              {hours.map((hour, hIdx) => {
                const slot = getSlot(activeMobileDay, hour);
                const cellNotes = getCellNotes(activeMobileDay, hour);
                const cellSubs = getCellSubs(activeMobileDay, hour);
                const latestSub = cellSubs[0] || null;
                const hasSub = !!latestSub;
                const isFree = slot?.slot_type === 'free';
                const isEmpty = !slot?.subject && !isFree;
                const hasExtras = cellNotes.length > 0 || cellSubs.length > 0;
                const expanded = isExpanded(activeMobileDay, hour);
                const entry = getBellEntryForHour(bellSchedule, hour, activeMobileDay);
                const nextHour = hours[hIdx + 1];
                const nextEntry = nextHour ? getBellEntryForHour(bellSchedule, nextHour, activeMobileDay) : null;
                const gap = nextEntry ? (parseTimeToMinutes(nextEntry.start) - parseTimeToMinutes(entry.end)) : 0;

                const cardBg = hasSub ? 'var(--warning-container)'
                  : isFree ? 'var(--free-container)'
                  : isEmpty ? 'var(--surface-container-low)'
                  : slot.color;
                const cardFg = hasSub ? 'var(--on-warning-container)'
                  : isFree ? 'var(--on-free-container)'
                  : isEmpty ? 'var(--on-surface-variant)'
                  : getContrastText(slot.color);

                return (
                  <Fragment key={hour}>
                    <div className="grid grid-cols-[46px_1fr] gap-2.5 items-stretch">
                      <div className="flex flex-col items-center justify-center font-mono tabular-nums pt-1">
                        <span className="text-base font-bold text-on-surface-variant">{hour}</span>
                        {hasBell && <span className="text-[10px] text-on-surface-variant/80">{entry.start}</span>}
                      </div>

                      <div className="flex flex-col">
                        <button
                          type="button"
                          onClick={() => hasExtras && toggleExpand(activeMobileDay, hour)}
                          className="w-full text-left rounded-2xl px-4 py-3.5 min-h-[60px] flex flex-col justify-center gap-1 transition-opacity"
                          style={{
                            background: cardBg,
                            color: cardFg,
                            border: isEmpty ? '1px dashed var(--outline-variant)' : 'none',
                            cursor: hasExtras ? 'pointer' : 'default',
                          }}
                        >
                          {isFree ? (
                            <span className="font-mono text-xs font-bold tracking-wider">ORA LIBERA</span>
                          ) : isEmpty ? (
                            <span className="text-sm opacity-60">—</span>
                          ) : hasSub ? (
                            <>
                              {slot?.subject && <span className="text-xs line-through opacity-75">{slot.subject}</span>}
                              <span className="font-bold text-sm">{latestSub.substitute}</span>
                            </>
                          ) : (
                            <span className="font-semibold text-sm">{slot.subject}</span>
                          )}

                          {(hasBell || (!isFree && !isEmpty && slot?.room)) && (
                            <span className="font-mono text-[10px] opacity-80 tabular-nums">
                              {hasBell ? `${entry.start} – ${entry.end}` : ''}
                              {hasBell && !isFree && !isEmpty && slot?.room ? ' · ' : ''}
                              {!isFree && !isEmpty && slot?.room ? slot.room : ''}
                            </span>
                          )}

                          {hasExtras && (
                            <span className="font-mono text-[10px] font-bold opacity-85 mt-0.5">
                              {cellNotes.length > 0 ? `${cellNotes.length} note/compiti` : ''}
                              {cellNotes.length > 0 && cellSubs.length > 0 ? ' · ' : ''}
                              {cellSubs.length > 0 ? `${cellSubs.length} supplenze` : ''}
                            </span>
                          )}
                        </button>

                        {expanded && (
                          <div className="mt-1.5 rounded-2xl bg-surface-container-lowest border border-outline-variant p-3.5 space-y-2.5">
                            {cellSubs.map(s => (
                              <div key={s.id} className="rounded-xl bg-warning-container text-on-warning-container p-2.5 text-xs">
                                <div className="font-bold">{s.substitute}</div>
                                <div className="font-mono opacity-80 mt-0.5">
                                  {new Date(s.sub_date).toLocaleDateString('it-IT', { weekday: 'short', day: '2-digit', month: 'short' })}
                                </div>
                                {s.note && <div className="mt-1">{s.note}</div>}
                              </div>
                            ))}
                            {cellNotes.map(n => (
                              <div key={n.id} className="text-xs text-on-surface border-b last:border-b-0 border-outline-variant/50 pb-2 last:pb-0">
                                {isTask(n) && (
                                  <span className={`kind-tag ${n.kind} mr-1.5`}>{TASK_KINDS[n.kind].short}</span>
                                )}
                                <span className={n.done ? 'line-through opacity-60' : ''}>{n.content}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    {hasBell && gap >= 5 && (
                      <div className="grid grid-cols-[46px_1fr] gap-2.5 items-center">
                        <div className="flex justify-center text-on-surface-variant">
                          <span className="icon text-[15px]">coffee</span>
                        </div>
                        <div className="rounded-full bg-tertiary-container text-on-tertiary-container px-3.5 py-1.5 flex items-center justify-between font-mono text-[10.5px] font-semibold tabular-nums">
                          <span>INTERVALLO · {entry.end}–{nextEntry.start}</span>
                          <span>{gap} min</span>
                        </div>
                      </div>
                    )}
                  </Fragment>
                );
              })}
            </div>
          )}
        </div>

        {/* DESKTOP VIEW (>= lg): Full weekly grid */}
        <div className="hidden lg:block overflow-x-auto">
          <div
            className="grid gap-1.5"
            style={{
              gridTemplateColumns: `${hasBell ? 88 : 64}px repeat(${schoolDays.length}, minmax(130px, 1fr))`,
            }}
          >
            <div className="rounded-xl bg-surface-container-low border border-outline-variant/60 flex items-center justify-center font-mono text-[10px] font-bold text-on-surface-variant tracking-wider">
              ORA
            </div>
            {schoolDays.map(day => (
              <div
                key={day}
                className="rounded-xl bg-surface-container-low border border-outline-variant/60 py-2.5 px-2 text-center font-mono text-xs font-bold tracking-wider text-on-surface"
              >
                {day.slice(0, 3).toUpperCase()}
              </div>
            ))}

            {hours.map((hour, hIdx) => {
              const baseEntry = hasBell ? getBellEntryForHour(bellSchedule, hour) : null;
              const nextHour = hours[hIdx + 1];
              const breakRow = hasBell && nextHour ? getWeeklyBreakRow(bellSchedule, schoolDays, hour, nextHour) : null;

              return (
                <Fragment key={hour}>
                  <div className="rounded-xl bg-surface-container-low border border-outline-variant/60 flex flex-col items-center justify-center py-2 px-1 font-mono tabular-nums min-h-[76px]">
                    <span className="text-sm font-bold text-on-surface">{hour}ª</span>
                    {baseEntry && (
                      <span className="text-[10px] text-on-surface-variant mt-0.5">
                        {baseEntry.start}–{baseEntry.end}
                      </span>
                    )}
                  </div>

                  {schoolDays.map(day => {
                    const slot = getSlot(day, hour);
                    const cellNotes = getCellNotes(day, hour);
                    const cellSubs = getCellSubs(day, hour);
                    const latestSub = cellSubs[0] || null;
                    const hasSub = !!latestSub;
                    const isFree = slot?.slot_type === 'free';
                    const isEmpty = !slot?.subject && !isFree;
                    const hasExtras = cellNotes.length > 0 || cellSubs.length > 0;
                    const expanded = isExpanded(day, hour);
                    const dayEntry = hasBell ? getBellEntryForHour(bellSchedule, hour, day) : null;
                    const differsFromBase = !!(baseEntry && dayEntry && (dayEntry.start !== baseEntry.start || dayEntry.end !== baseEntry.end));

                    return (
                      <div key={`${day}-${hour}`} className="flex flex-col">
                        <div
                          onClick={() => hasExtras && toggleExpand(day, hour)}
                          className={`rounded-xl p-2.5 min-h-[76px] flex flex-col items-center justify-center gap-1 transition-opacity ${
                            hasExtras ? 'cursor-pointer hover:opacity-90' : ''
                          } ${expanded ? 'ring-2 ring-primary' : ''}`}
                          style={{
                            background: hasSub
                              ? 'var(--warning-container)'
                              : isFree
                                ? 'var(--free-container)'
                                : isEmpty
                                  ? 'var(--surface-container-lowest)'
                                  : slot.color,
                            color: hasSub
                              ? 'var(--on-warning-container)'
                              : isFree
                                ? 'var(--on-free-container)'
                                : isEmpty
                                  ? 'var(--on-surface-variant)'
                                  : getContrastText(slot.color),
                            border: isEmpty ? '1px dashed var(--outline-variant)' : 'none',
                          }}
                        >
                          {isFree ? (
                            <span className="font-mono text-[10px] font-bold tracking-wider">ORA LIBERA</span>
                          ) : isEmpty ? (
                            <span className="text-base opacity-40">—</span>
                          ) : hasSub ? (
                            <>
                              {slot?.subject && (
                                <span className="text-[10px] line-through opacity-75 truncate max-w-full">
                                  {slot.subject}
                                </span>
                              )}
                              <span className="text-xs font-bold text-center leading-tight">
                                {latestSub.substitute}
                              </span>
                            </>
                          ) : (
                            <>
                              <span className="text-xs font-semibold text-center leading-tight">
                                {slot.subject}
                              </span>
                              {slot?.room && (
                                <span className="font-mono text-[9.5px] opacity-80 text-center truncate max-w-full">
                                  {slot.room}
                                </span>
                              )}
                            </>
                          )}

                          {(differsFromBase || hasExtras) && (
                            <div className="flex items-center gap-1 mt-0.5 font-mono text-[9.5px] font-bold tabular-nums">
                              {differsFromBase && <span>{dayEntry.start}</span>}
                              {cellNotes.length > 0 && (
                                <span className="px-1.5 py-0.5 rounded bg-black/15">
                                  {cellNotes.length}n
                                </span>
                              )}
                              {cellSubs.length > 0 && !hasSub && (
                                <span className="px-1.5 py-0.5 rounded bg-warning-container text-on-warning-container">
                                  {cellSubs.length}s
                                </span>
                              )}
                            </div>
                          )}
                        </div>

                        {expanded && (
                          <div className="mt-1 rounded-xl bg-surface-container-lowest border border-primary p-3 space-y-2 text-xs shadow-sm">
                            {cellNotes.map(n => (
                              <div key={n.id} className="leading-snug">
                                {isTask(n) && (
                                  <span className={`kind-tag ${n.kind} mr-1`}>{TASK_KINDS[n.kind].short}</span>
                                )}
                                <span className={n.done ? 'line-through opacity-60' : ''}>{n.content}</span>
                              </div>
                            ))}
                            {cellSubs.map(s => (
                              <div key={s.id} className="rounded-lg bg-warning-container text-on-warning-container p-2">
                                <div className="font-bold">{s.substitute}</div>
                                {s.note && <div className="mt-0.5 opacity-90">{s.note}</div>}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {breakRow && (
                    <>
                      <div className="rounded-lg bg-surface-container-low flex items-center justify-center min-h-[28px] text-on-surface-variant">
                        <span className="icon text-[15px]">coffee</span>
                      </div>
                      {breakRow.allUniform ? (
                        <div
                          style={{ gridColumn: `2 / span ${schoolDays.length}` }}
                          className="rounded-lg bg-tertiary-container text-on-tertiary-container flex items-center justify-center px-3 py-1 font-mono text-[10.5px] font-bold tracking-wider tabular-nums"
                        >
                          INTERVALLO · {breakRow.uniformBreak.start}–{breakRow.uniformBreak.end} · {breakRow.uniformBreak.minutes} min
                        </div>
                      ) : (
                        schoolDays.map(day => {
                          const br = breakRow.byDay[day];
                          return (
                            <div
                              key={`br-${day}-${hour}`}
                              className={`rounded-lg flex items-center justify-center px-2 py-1 font-mono text-[10px] font-semibold tabular-nums ${
                                br
                                  ? 'bg-tertiary-container text-on-tertiary-container'
                                  : 'bg-surface-container-low text-on-surface-variant/50'
                              }`}
                            >
                              {br ? `${br.start}–${br.end}` : '·'}
                            </div>
                          );
                        })
                      )}
                    </>
                  )}
                </Fragment>
              );
            })}
          </div>
        </div>

        <footer className="mt-10 pt-6 border-t border-outline-variant/60 text-center text-xs text-on-surface-variant">
          Condiviso con{' '}
          <a href="/" className="text-primary font-semibold hover:underline">
            Orario Scolastico
          </a>{' '}
          · Sola lettura
        </footer>
      </main>
    </div>
  );
}