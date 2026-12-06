import { Fragment, useState, useEffect, useMemo } from 'react';
import { getContrastText } from '../constants/colors.js';
import { addDays, dayName, toIso, TASK_KINDS, isTask } from '../utils/dates.js';
import BackpackCard from '../components/BackpackCard.jsx';
import { buildPackingListForDay, getMaterialsForSlot, normalizeSubject } from '../utils/materials.js';
import { getNoteSubject } from '../utils/tasks.js';
import {
  formatCountdown,
  getBellEntryForHour,
  getLiveBellStatus,
  parseTimeToMinutes,
} from '../utils/bellSchedule.js';

// Vista di un singolo giorno: mode='today' (oggi) oppure 'tomorrow' (domani).
export default function DayView({ mode = 'tomorrow', settings, slots, notes, substitutions, vacations = [],
  hiddenHours = [], materials = [], packedItems = [], isLocked, onOpenCell, extraHours = 0,
  onToggleTask, onTogglePack, onOpenBackpack, onOpenBellSettings, onExpand }) {
  const [now, setNow] = useState(() => new Date());

  const isToday = mode === 'today';
  const date = isToday ? now : addDays(now, 1);
  const name = dayName(date);
  const iso = toIso(date);

  const schoolDays = settings?.schoolDays || [];
  const hoursPerDay = settings?.hoursPerDay || 6;
  const maxHour = Math.min(hoursPerDay + extraHours, 10);
  const hours = Array.from({ length: maxHour }, (_, i) => i + 1);
  const isSchoolDay = schoolDays.includes(name);
  const activeVacation = vacations.find(v => iso >= v.start_date && iso <= v.end_date);
  const bellSchedule = settings?.bellSchedule || [];

  useEffect(() => {
    const intervalMs = isToday && isSchoolDay && !activeVacation ? 1000 : 60000;
    const t = setInterval(() => setNow(new Date()), intervalMs);
    return () => clearInterval(t);
  }, [isToday, isSchoolDay, activeVacation]);

  const getSlot = (hour) => slots.find(s => s.day === name && s.hour === hour);
  // Solo ciò che riguarda QUESTA data (o ciò che non ha data).
  const getCellNotes = (hour) => notes
    .filter(n => n.day === name && n.hour === hour && (!n.note_date || n.note_date === iso))
    .sort((a, b) => Number(isTask(b)) - Number(isTask(a)) || new Date(b.created_at) - new Date(a.created_at));
  const getCellSubs = (hour) => substitutions
    .filter(s => s.day === name && s.sub_date === iso && s.hour <= hour && (s.hour_to || s.hour) >= hour);

  const dateLabel = date.toLocaleDateString('it-IT', { day: '2-digit', month: 'long', year: 'numeric' }).toUpperCase();

  const liveStatus = useMemo(() => (
    isToday
      ? getLiveBellStatus({
          bellSchedule,
          day: name,
          hours,
          now,
          isSchoolDay,
          isVacation: !!activeVacation,
        })
      : null
  ), [isToday, bellSchedule, name, hours, now, isSchoolDay, activeVacation]);

  const packing = useMemo(() => buildPackingListForDay({
    dateIso: iso,
    dayName: name,
    settings,
    slots,
    substitutions,
    vacations,
    hiddenHours,
    materials,
    packedItems,
    extraHours,
  }), [iso, name, settings, slots, substitutions, vacations, hiddenHours, materials, packedItems, extraHours]);

  const packedIdSet = useMemo(() => new Set(
    packedItems.filter(p => p.pack_date === iso && p.packed).map(p => Number(p.material_id))
  ), [packedItems, iso]);

  const resetPackForDay = async (dateIso, items) => {
    if (!onTogglePack) return;
    await Promise.all(items.filter(i => i.packed).map(i => onTogglePack(i.id, dateIso, false)));
  };

  const describeHourSubject = (h) => {
    const sub = getCellSubs(h)[0];
    if (sub) return `Supplenza: ${sub.substitute}`;
    const sl = getSlot(h);
    if (sl?.slot_type === 'free') return 'Ora libera';
    if (sl?.subject) return sl.subject;
    return `${h}ª ora`;
  };

  return (
    <div style={{ padding: '24px 16px', maxWidth: 560, margin: '0 auto', paddingBottom: 100 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, marginBottom: 20 }}>
        <div>
          <div style={{ fontFamily: 'var(--mono)', fontSize: 10, color: 'var(--primary)',
            letterSpacing: '0.12em', marginBottom: 6, fontWeight: 600 }}>
            {isToday ? 'OGGI' : 'DOMANI'} · {dateLabel}
          </div>
          <h2 style={{ fontSize: 24, fontWeight: 400, color: 'var(--text)', letterSpacing: '-0.01em' }}>{name}</h2>
        </div>
        {onOpenBellSettings && (
          <button
            type="button"
            className="btn-tonal"
            onClick={onOpenBellSettings}
            aria-label="Imposta orari campanella"
            title="Imposta orari e intervallo"
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0,
              padding: '7px 12px', fontSize: 12, fontWeight: 600, borderRadius: 'var(--radius-full)',
            }}
          >
            <IconSchedule />
            Campanella
          </button>
        )}
      </div>

      {activeVacation && (
        <div style={{
          background: `color-mix(in srgb, ${activeVacation.color} 14%, var(--surface-container-lowest))`,
          borderRadius: 'var(--radius-lg)', padding: '16px 18px', marginBottom: 20,
          display: 'flex', alignItems: 'center', gap: 14,
        }}>
          <div style={{ fontSize: 28 }}>🏖️</div>
          <div>
            <div style={{ fontFamily: 'var(--mono)', fontSize: 10, color: activeVacation.color,
              letterSpacing: '0.1em', fontWeight: 700, marginBottom: 3 }}>VACANZA IN CORSO</div>
            <div style={{ fontSize: 15, fontWeight: 600, color: activeVacation.color }}>{activeVacation.name}</div>
            <div style={{ fontFamily: 'var(--mono)', fontSize: 10, color: 'var(--text3)', marginTop: 3 }}>
              fino al {new Date(activeVacation.end_date + 'T00:00:00').toLocaleDateString('it-IT', { day: '2-digit', month: 'long' })}
            </div>
          </div>
        </div>
      )}

      {!isSchoolDay ? (
        <div style={{ textAlign: 'center', padding: '56px 20px' }}>
          <div style={{ fontSize: 40, marginBottom: 14 }}>🎉</div>
          <div style={{ fontSize: 16, fontWeight: 500, marginBottom: 6, color: 'var(--text)' }}>
            {isToday ? 'Oggi non si va a scuola' : 'Domani non si va a scuola'}
          </div>
          <div style={{ fontSize: 13, color: 'var(--text3)' }}>{name} non è tra i giorni scolastici.</div>
        </div>
      ) : (
        <>
          {liveStatus && (
            <div
              data-testid="bell-countdown-banner"
              style={{
                borderRadius: 'var(--radius-lg)',
                padding: '14px 16px',
                marginBottom: 16,
                background: liveStatus.kind === 'in_lesson'
                  ? 'var(--primary-container)'
                  : liveStatus.kind === 'in_break'
                    ? 'var(--tertiary-container)'
                    : 'var(--surface-container)',
                color: liveStatus.kind === 'in_lesson'
                  ? 'var(--on-primary-container)'
                  : liveStatus.kind === 'in_break'
                    ? 'var(--on-tertiary-container)'
                    : 'var(--text)',
                boxShadow: 'var(--elevation-1)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{
                    fontFamily: 'var(--mono)', fontSize: 9.5, fontWeight: 700,
                    letterSpacing: '0.09em', opacity: 0.85, textTransform: 'uppercase', marginBottom: 3,
                  }}>
                    {liveStatus.kind === 'in_lesson' && `● ${liveStatus.currentHour}ª ORA IN CORSO · ${liveStatus.start}–${liveStatus.end}`}
                    {liveStatus.kind === 'in_break' && (liveStatus.isLongBreak ? `☕ INTERVALLO · ${liveStatus.start}–${liveStatus.end}` : `CAMBIO ORA · ${liveStatus.start}–${liveStatus.end}`)}
                    {liveStatus.kind === 'before_school' && 'PRIMA DELLA CAMPANELLA'}
                    {liveStatus.kind === 'after_school' && 'GIORNATA SCOLASTICA CONCLUSA'}
                  </div>
                  <div style={{
                    fontSize: 15, fontWeight: 600,
                    whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                  }}>
                    {liveStatus.kind === 'in_lesson' && describeHourSubject(liveStatus.currentHour)}
                    {liveStatus.kind === 'in_break' && `Prossima: ${describeHourSubject(liveStatus.nextHour)} (${liveStatus.nextHour}ª ora)`}
                    {liveStatus.kind === 'before_school' && `Prima ora alle ${liveStatus.nextBellTime} · ${describeHourSubject(liveStatus.nextHour)}`}
                    {liveStatus.kind === 'after_school' && `Ultima campanella alle ${liveStatus.lastBellTime}`}
                  </div>
                </div>

                {liveStatus.kind !== 'after_school' && (
                  <div style={{ textAlign: 'right', flexShrink: 0 }}>
                    <div
                      data-testid="bell-countdown-value"
                      style={{
                        fontFamily: 'var(--mono)', fontSize: 20, fontWeight: 700,
                        lineHeight: 1.05, fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      {formatCountdown(liveStatus.remainingSec)}
                    </div>
                    <div style={{ fontFamily: 'var(--mono)', fontSize: 9.5, opacity: 0.8, marginTop: 2 }}>
                      {liveStatus.kind === 'in_lesson'
                        ? `campanella ${liveStatus.nextBellTime}`
                        : `inizio ${liveStatus.nextBellTime}`}
                    </div>
                  </div>
                )}
              </div>

              {(liveStatus.kind === 'in_lesson' || liveStatus.kind === 'in_break') && (
                <div style={{
                  marginTop: 10, height: 4, borderRadius: 'var(--radius-full)',
                  background: 'rgba(128,128,128,0.22)', overflow: 'hidden',
                }}>
                  <div style={{
                    height: '100%',
                    width: `${Math.round((liveStatus.progress || 0) * 100)}%`,
                    background: liveStatus.kind === 'in_lesson' ? 'var(--primary)' : 'var(--tertiary)',
                    borderRadius: 'var(--radius-full)',
                    transition: 'width 0.4s linear',
                  }} />
                </div>
              )}
            </div>
          )}

          {!activeVacation && packing.total > 0 && onTogglePack && (
            <BackpackCard
              title={`PREPARA LA CARTELLA · ${isToday ? 'OGGI' : 'DOMANI'}`}
              dateIso={iso}
              packing={packing}
              onTogglePack={onTogglePack}
              onResetPack={resetPackForDay}
              onOpenManage={onOpenBackpack}
              compact
            />
          )}
          {!activeVacation && materials.length === 0 && onOpenBackpack && (
            <button
              type="button"
              onClick={onOpenBackpack}
              style={{
                width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10,
                background: 'var(--surface-container-low)', color: 'var(--text2)',
                border: '1px dashed var(--outline-variant)', borderRadius: 'var(--radius-md)',
                padding: '10px 14px', marginBottom: 16, textAlign: 'left', cursor: 'pointer',
              }}
            >
              <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
                <span className="icon" style={{ fontSize: 18, color: 'var(--primary)' }}>backpack</span>
                <span>Hai materiale da non scordare (es. camice, scarpe)?</span>
              </span>
              <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--primary)', flexShrink: 0 }}>
                Configura →
              </span>
            </button>
          )}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {hours.map((hour, idx) => {
              const slot = getSlot(hour);
              const cellNotes = getCellNotes(hour);
              const latestSub = getCellSubs(hour)[0] || null;
              const hasSub = !!latestSub;
              const isFree = slot?.slot_type === 'free';
              const isEmpty = !slot?.subject && !isFree;
              const cellMats = !isEmpty && !isFree && !hasSub && slot?.subject
                ? getMaterialsForSlot({ subject: slot.subject, day: name, hour, materials })
                : [];
              const canExpand = !!onExpand && (cellNotes.length > 0 || hasSub || cellMats.length > 0);
              const isCurrent = liveStatus?.kind === 'in_lesson' && liveStatus.currentHour === hour;
              const entry = getBellEntryForHour(bellSchedule, hour, name);
              const timeRange = `${entry.start} – ${entry.end}`;

              const nextHour = hours[idx + 1];
              const nextEntry = nextHour ? getBellEntryForHour(bellSchedule, nextHour, name) : null;
              const curEndMin = parseTimeToMinutes(entry.end);
              const nextStartMin = nextEntry ? parseTimeToMinutes(nextEntry.start) : null;
              const breakGapMin = curEndMin !== null && nextStartMin !== null ? nextStartMin - curEndMin : 0;
              const isBreakActive = liveStatus?.kind === 'in_break' && liveStatus.afterHour === hour;

              const cardBg = hasSub ? 'var(--warning-container)'
                : isFree ? 'var(--free-container)'
                : isEmpty ? 'var(--surface-container-low)'
                : (slot?.color || 'var(--surface-container)');
              const cardFg = hasSub ? 'var(--on-warning-container)'
                : isFree ? 'var(--on-free-container)'
                : isEmpty ? 'var(--text)'
                : getContrastText(slot?.color);

              return (
                <Fragment key={hour}>
                  <div onClick={() => onOpenCell(name, hour)}
                    style={{
                      display: 'grid', gridTemplateColumns: '48px 1fr', gap: 10, cursor: 'pointer',
                      borderRadius: 'var(--radius-lg)', padding: '2px 0', opacity: activeVacation ? 0.6 : 1,
                    }}>
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', paddingTop: 12 }}>
                      <div style={{ fontFamily: 'var(--mono)', fontSize: 17, fontWeight: 700,
                        color: isCurrent ? 'var(--primary)' : 'var(--text3)', lineHeight: 1 }}>{hour}</div>
                      <div style={{ fontFamily: 'var(--mono)', fontSize: 9.5, color: isCurrent ? 'var(--primary)' : 'var(--text3)', marginTop: 4, fontWeight: 600 }}>
                        {entry.start}
                      </div>
                      <div style={{ fontFamily: 'var(--mono)', fontSize: 8.5, color: 'var(--text3)', opacity: 0.75 }}>
                        {entry.end}
                      </div>
                    </div>

                    <div style={{
                      background: cardBg, color: cardFg, borderRadius: 'var(--radius-lg)', padding: '12px 16px',
                      minHeight: 56, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 4,
                      position: 'relative', overflow: 'hidden',
                      outline: isCurrent ? '2px solid var(--primary)' : 'none', outlineOffset: -2,
                    }}>
                      {isCurrent && (
                        <span style={{ position: 'absolute', top: 8, right: canExpand ? 46 : 10, fontFamily: 'var(--mono)', fontSize: 9,
                          fontWeight: 700, letterSpacing: '0.08em', color: 'var(--primary)' }}>● IN CORSO</span>
                      )}
                      {canExpand && (
                        <button onClick={e => { e.stopPropagation(); onExpand(name, hour, iso); }}
                          title="Ingrandisci" aria-label="Ingrandisci dettagli"
                          style={{ position: 'absolute', top: 4, right: 6, width: 34, height: 34, minWidth: 0, minHeight: 0, padding: 0,
                            border: 'none', borderRadius: '50%', background: 'transparent', color: 'inherit', opacity: 0.8,
                            display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', zIndex: 1 }}>
                          <span className="icon" style={{ fontSize: 20 }}>open_in_full</span>
                        </button>
                      )}
                      {!isEmpty && !isFree && !hasSub && slot?.color && (
                        <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 4, background: slot.color }} />
                      )}
                      {isFree ? (
                        <div>
                          <div style={{ fontSize: 12, fontWeight: 700, fontFamily: 'var(--mono)', letterSpacing: '0.06em' }}>ORA LIBERA</div>
                          <div style={{ fontSize: 10.5, fontFamily: 'var(--mono)', opacity: 0.75, marginTop: 1 }}>{timeRange}</div>
                        </div>
                      ) : isEmpty ? (
                        <div>
                          <div style={{ fontSize: 13, color: 'var(--text3)' }}>{isLocked ? '—' : 'Vuota · tocca per aggiungere'}</div>
                          <div style={{ fontSize: 10.5, fontFamily: 'var(--mono)', color: 'var(--text3)', opacity: 0.7, marginTop: 1 }}>{timeRange}</div>
                        </div>
                      ) : hasSub ? (
                        <div style={{ paddingLeft: 4 }}>
                          {slot?.subject && (
                            <div style={{ fontSize: 11, textDecoration: 'line-through', opacity: 0.75, marginBottom: 2 }}>{slot.subject}</div>
                          )}
                          <div style={{ fontSize: 14, fontWeight: 700 }}>{latestSub.substitute}</div>
                          <div style={{ fontSize: 11, fontFamily: 'var(--mono)', marginTop: 2, opacity: 0.85 }}>
                            {timeRange} · Supplenza{latestSub.hour_to && latestSub.hour_to !== latestSub.hour ? ` · ore ${latestSub.hour}–${latestSub.hour_to}` : ''}
                          </div>
                        </div>
                      ) : (
                        <div style={{ paddingLeft: 4 }}>
                          <div style={{ fontSize: 14, fontWeight: 600 }}>{slot.subject}</div>
                          <div style={{ fontSize: 11, opacity: 0.72, fontFamily: 'var(--mono)', marginTop: 1 }}>{timeRange}</div>
                          {cellMats.length > 0 && (
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 6 }}>
                              {cellMats.map(m => {
                                const isPacked = packedIdSet.has(Number(m.id));
                                return (
                                  <span key={m.id} style={{
                                    display: 'inline-flex', alignItems: 'center', gap: 4,
                                    fontSize: 11, fontWeight: 600,
                                    padding: '2px 7px', borderRadius: 'var(--radius-full)',
                                    background: isPacked ? 'var(--success-container)' : 'var(--surface-container-lowest)',
                                    color: isPacked ? 'var(--on-success-container)' : 'var(--text)',
                                    textDecoration: isPacked ? 'line-through' : 'none',
                                  }}>
                                    <span className="icon" style={{ fontSize: 12 }}>
                                      {isPacked ? 'check' : 'backpack'}
                                    </span>
                                    {m.item}
                                  </span>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}

                      {cellNotes.length > 0 && (
                        <div style={{ marginTop: 4, display: 'flex', flexDirection: 'column', gap: 4, paddingLeft: 4 }}>
                          {cellNotes.map(n => {
                            const task = isTask(n);
                            const kind = n.kind || 'note';
                            const noteSubj = getNoteSubject(n, slots);
                            const diffSubj = noteSubj && normalizeSubject(noteSubj) !== normalizeSubject(slot?.subject);
                            return (
                              <div key={n.id} onClick={e => { e.stopPropagation(); onExpand ? onExpand(name, hour, iso) : onOpenCell(name, hour); }} style={{
                                cursor: 'zoom-in', fontSize: 12, lineHeight: 1.5, borderRadius: 'var(--radius-xs)', padding: '5px 8px',
                                display: 'flex', alignItems: 'center', gap: 8,
                                background: task ? `var(--${kind}-container)` : 'var(--surface-container-lowest)',
                                color: task ? `var(--on-${kind}-container)` : 'var(--text2)',
                                opacity: task && n.done ? 0.6 : 1,
                              }}>
                                {task && (
                                  <button className={`task-check${n.done ? ' on' : ''}`} title={n.done ? 'Segna come da fare' : 'Segna come fatto'}
                                    onClick={e => { e.stopPropagation(); onToggleTask?.(n.id, !n.done); }}>
                                    {n.done && <span className="icon" style={{ fontSize: 14 }}>check</span>}
                                  </button>
                                )}
                                {task && <span className={`kind-tag ${kind}`}>{TASK_KINDS[kind].short}</span>}
                                <span style={{ flex: 1, textDecoration: task && n.done ? 'line-through' : 'none' }}>
                                  {diffSubj ? `${noteSubj}: ` : ''}{n.content}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>

                  {breakGapMin >= 5 && (
                    <div
                      data-testid={`break-divider-${hour}`}
                      style={{
                        display: 'grid', gridTemplateColumns: '48px 1fr', gap: 10, alignItems: 'center',
                      }}
                    >
                      <div style={{ textAlign: 'center', fontSize: 12, opacity: 0.7 }}>☕</div>
                      <div style={{
                        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
                        padding: '6px 12px',
                        borderRadius: 'var(--radius-full)',
                        background: isBreakActive ? 'var(--tertiary-container)' : 'var(--surface-container-low)',
                        color: isBreakActive ? 'var(--on-tertiary-container)' : 'var(--text3)',
                        border: isBreakActive ? '1px solid var(--tertiary)' : '1px dashed var(--outline-variant)',
                        fontFamily: 'var(--mono)', fontSize: 10.5, fontWeight: 600,
                      }}>
                        <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {isBreakActive ? '● INTERVALLO' : 'INTERVALLO'} · {entry.end}–{nextEntry.start}
                        </span>
                        <span style={{ whiteSpace: 'nowrap', flexShrink: 0 }}>
                          {isBreakActive ? formatCountdown(liveStatus.remainingSec) : `${breakGapMin} min`}
                        </span>
                      </div>
                    </div>
                  )}
                </Fragment>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

function IconSchedule() {
  return <span aria-hidden="true" className="icon" style={{ fontSize: 16 }}>schedule</span>;
}
