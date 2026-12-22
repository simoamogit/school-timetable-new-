import { Fragment, useState, useEffect, useMemo } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { getContrastText } from '../constants/colors.js';
import { addDays, dayName, toIso, TASK_KINDS, isTask } from '../utils/dates.js';
import BackpackCard from '../components/BackpackCard.jsx';
import BackpackDiffCard from '../components/BackpackDiffCard.jsx';
import { CheckPop, DirectionalSlide, EASE_OUT, SlidingPill, SPRING_SNAPPY } from '../components/motion.jsx';
import {
  buildPackingListForDay,
  buildBackpackDiff,
  getMaterialsForSlot,
  getSubjectDayStatus,
  normalizeSubject,
} from '../utils/materials.js';
import { getNoteSubject } from '../utils/tasks.js';
import { groupAttachmentsByNote } from '../utils/attachments.js';
import {
  formatCountdown,
  getBellEntryForHour,
  getLiveBellStatus,
  isScheduleChangeSub,
  parseTimeToMinutes,
  resolveDayTimeline,
} from '../utils/bellSchedule.js';

// Vista giornaliera responsive: Oggi / Domani
export default function DayView({
  mode = 'tomorrow',
  onSwitchMode,
  settings,
  slots,
  notes,
  attachments = [],
  substitutions,
  vacations = [],
  hiddenHours = [],
  materials = [],
  packedItems = [],
  isLocked,
  onOpenCell,
  extraHours = 0,
  onToggleTask,
  onTogglePack,
  onOpenBackpack,
  onOpenBellSettings,
  onOpenScheduleChange,
  onDeleteScheduleChange,
  onPreviewAttachment,
  onExpand,
}) {
  const [now, setNow] = useState(() => new Date());
  const [backpackTab, setBackpackTab] = useState('checklist'); // 'checklist' | 'diff'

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

  const attachmentsByNote = useMemo(() => groupAttachmentsByNote(attachments), [attachments]);
  const getSlot = (hour) => slots.find(s => s.day === name && s.hour === hour);
  const getCellNotes = (hour) => notes
    .filter(n => n.day === name && n.hour === hour && (!n.note_date || n.note_date === iso))
    .sort((a, b) => Number(isTask(b)) - Number(isTask(a)) || new Date(b.created_at) - new Date(a.created_at));
  const getCellSubs = (hour) => substitutions
    .filter(s => !isScheduleChangeSub(s) && s.day === name && s.sub_date === iso && s.hour <= hour && (s.hour_to || s.hour) >= hour);

  const dateLabel = date.toLocaleDateString('it-IT', { day: '2-digit', month: 'long', year: 'numeric' }).toUpperCase();

  const dayTimeline = useMemo(() => resolveDayTimeline({
    bellSchedule,
    day: name,
    hours,
    dateIso: iso,
    substitutions,
  }), [bellSchedule, name, hours, iso, substitutions]);

  const entryByHour = useMemo(
    () => new Map(dayTimeline.entries.map(e => [e.hour, e])),
    [dayTimeline]
  );

  const liveStatus = useMemo(() => (
    isToday
      ? getLiveBellStatus({
          bellSchedule,
          day: name,
          hours,
          now,
          isSchoolDay,
          isVacation: !!activeVacation,
          dateIso: iso,
          substitutions,
        })
      : null
  ), [isToday, bellSchedule, name, hours, now, isSchoolDay, activeVacation, iso, substitutions]);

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

  const diff = useMemo(() => buildBackpackDiff({
    now,
    settings,
    slots,
    substitutions,
    vacations,
    hiddenHours,
    materials,
    packedItems,
    extraHours,
  }), [now, settings, slots, substitutions, vacations, hiddenHours, materials, packedItems, extraHours]);

  const addIdSet = useMemo(
    () => new Set((diff?.toAdd || []).map(i => Number(i.id))),
    [diff]
  );
  const keepIdSet = useMemo(
    () => new Set((diff?.keep || []).map(i => Number(i.id))),
    [diff]
  );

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

  const exitChanged = Boolean(
    liveStatus?.exitChange && liveStatus.lastBellTime && liveStatus.lastBellTime !== liveStatus.normalLastBellTime
  );
  const entryChanged = Boolean(
    liveStatus?.entryChange && liveStatus.firstBellTime && liveStatus.firstBellTime !== liveStatus.normalFirstBellTime
  );

  const bellBanner = liveStatus && (
    <div
      data-testid="bell-countdown-banner"
      className={`rounded-2xl p-4 sm:p-5 border transition-colors ${
        liveStatus.kind === 'in_lesson'
          ? 'bg-primary-container text-on-primary-container border-primary/25'
          : liveStatus.kind === 'in_break'
            ? 'bg-tertiary-container text-on-tertiary-container border-tertiary/25'
            : liveStatus.kind === 'no_lessons'
              ? 'bg-error-container text-on-error-container border-error/25'
              : 'bg-surface-container-lowest text-on-surface border-outline-variant'
      }`}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="font-mono text-[10px] font-bold tracking-[0.09em] opacity-85 uppercase mb-1">
            {liveStatus.kind === 'in_lesson' && `● ${liveStatus.currentHour}ª ORA IN CORSO · ${liveStatus.start}–${liveStatus.end}`}
            {liveStatus.kind === 'in_break' && (liveStatus.isLongBreak ? `☕ INTERVALLO · ${liveStatus.start}–${liveStatus.end}` : `CAMBIO ORA · ${liveStatus.start}–${liveStatus.end}`)}
            {liveStatus.kind === 'before_school' && (entryChanged ? `PRIMA DELLA CAMPANELLA · ${liveStatus.entryChange.label}` : 'PRIMA DELLA CAMPANELLA')}
            {liveStatus.kind === 'after_school' && (exitChanged ? `GIORNATA CONCLUSA · ${liveStatus.exitChange.label}` : 'GIORNATA SCOLASTICA CONCLUSA')}
            {liveStatus.kind === 'no_lessons' && 'VARIAZIONE ORARIO'}
          </div>
          <div className="font-display font-bold text-base sm:text-lg truncate">
            {liveStatus.kind === 'in_lesson' && describeHourSubject(liveStatus.currentHour)}
            {liveStatus.kind === 'in_break' && `Prossima: ${describeHourSubject(liveStatus.nextHour)} (${liveStatus.nextHour}ª ora)`}
            {liveStatus.kind === 'before_school' && `Prima ora alle ${liveStatus.nextBellTime} · ${describeHourSubject(liveStatus.nextHour)}`}
            {liveStatus.kind === 'after_school' && `Ultima campanella alle ${liveStatus.lastBellTime}`}
            {liveStatus.kind === 'no_lessons' && 'Nessuna lezione in programma oggi'}
          </div>
          {liveStatus.kind === 'after_school' && exitChanged && (
            <div className="text-[11.5px] opacity-85 mt-1">
              {liveStatus.exitChange.label} (di solito {liveStatus.normalLastBellTime})
              {liveStatus.exitChange.reason ? ` · ${liveStatus.exitChange.reason}` : ''}
            </div>
          )}
          {liveStatus.kind === 'before_school' && entryChanged && (
            <div className="text-[11.5px] opacity-85 mt-1">
              {liveStatus.entryChange.label} (di solito {liveStatus.normalFirstBellTime})
              {liveStatus.entryChange.reason ? ` · ${liveStatus.entryChange.reason}` : ''}
            </div>
          )}
          {(liveStatus.kind === 'in_lesson' || liveStatus.kind === 'in_break') && exitChanged && (
            <div className="text-[11.5px] opacity-90 mt-1 font-medium tabular-nums">
              {liveStatus.exitChange.label}: uscita alle {liveStatus.lastBellTime} (di solito {liveStatus.normalLastBellTime})
            </div>
          )}
        </div>

        {liveStatus.kind !== 'after_school' && liveStatus.kind !== 'no_lessons' && (
          <div className="text-right shrink-0">
            <div
              data-testid="bell-countdown-value"
              className="font-mono text-2xl font-bold leading-none tabular-nums"
            >
              {formatCountdown(liveStatus.remainingSec)}
            </div>
            <div className="font-mono text-[10px] opacity-80 mt-1 tabular-nums">
              {liveStatus.kind === 'in_lesson'
                ? `campanella ${liveStatus.nextBellTime}`
                : `inizio ${liveStatus.nextBellTime}`}
            </div>
          </div>
        )}
      </div>

      {(liveStatus.kind === 'in_lesson' || liveStatus.kind === 'in_break') && (
        <div className="mt-3 h-1.5 rounded-full bg-black/15 dark:bg-white/15 overflow-hidden">
          <motion.div
            className={`h-full rounded-full origin-left ${
              liveStatus.kind === 'in_lesson' ? 'bg-primary' : 'bg-tertiary'
            }`}
            initial={false}
            animate={{ scaleX: Math.max(0, Math.min(1, liveStatus.progress || 0)) }}
            transition={{ duration: 0.45, ease: EASE_OUT }}
          />
        </div>
      )}
    </div>
  );

  const allPacked = packing.total > 0 && packing.packedCount >= packing.total;
  const subjectDiff = diff?.subjects;
  const hasSubjectDiff = Boolean(subjectDiff?.hasAny);
  const subjChangeCount = (subjectDiff?.toRemove?.length || 0) + (subjectDiff?.toAdd?.length || 0);
  const diffChangeCount = hasSubjectDiff
    ? subjChangeCount
    : (diff?.toRemove?.length || 0) + (diff?.toAdd?.length || 0);
  const hasDiffItems = Boolean(
    hasSubjectDiff || (diff && ((diff.toRemove?.length || 0) + (diff.toAdd?.length || 0) + (diff.keep?.length || 0) > 0))
  );

  const renderBackpackSection = ({ hideWhenDone = false } = {}) => {
    if (activeVacation) return null;

    // When individual materials are configured, let user toggle Checklist vs Cosa cambio.
    if (packing.total > 0 && onTogglePack) {
      if (hideWhenDone && backpackTab === 'checklist' && allPacked && diffChangeCount === 0) {
        return null;
      }

      const pillLayoutId = hideWhenDone ? 'dayview-backpack-pill-m' : 'dayview-backpack-pill-d';
      return (
        <div className="space-y-2.5" data-testid="dayview-backpack-wrapper">
          <div className="flex items-center justify-between gap-2">
            <div
              role="tablist"
              aria-label="Vista zaino del giorno"
              className="inline-flex items-center p-0.5 rounded-full bg-surface-container-highest"
            >
              <button
                type="button"
                role="tab"
                aria-selected={backpackTab === 'checklist'}
                onClick={() => setBackpackTab('checklist')}
                data-testid="dayview-backpack-tab-checklist"
                className={`relative px-3 py-1 min-h-[32px] rounded-full text-xs font-semibold transition-colors whitespace-nowrap ${
                  backpackTab === 'checklist'
                    ? 'text-primary'
                    : 'text-on-surface-variant hover:text-on-surface'
                }`}
              >
                {backpackTab === 'checklist' && (
                  <SlidingPill layoutId={pillLayoutId} className="absolute inset-0 rounded-full bg-surface-container-lowest shadow-xs" />
                )}
                <span className="relative z-10">
                  {isToday ? 'Zaino oggi' : 'Zaino domani'}
                  <span className="font-mono text-[10px] opacity-80 ml-1 tabular-nums">
                    {packing.packedCount}/{packing.total}
                  </span>
                </span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={backpackTab === 'diff'}
                onClick={() => setBackpackTab('diff')}
                data-testid="dayview-backpack-tab-diff"
                className={`relative px-3 py-1 min-h-[32px] rounded-full text-xs font-semibold transition-colors whitespace-nowrap inline-flex items-center gap-1 ${
                  backpackTab === 'diff'
                    ? 'text-primary'
                    : 'text-on-surface-variant hover:text-on-surface'
                }`}
              >
                {backpackTab === 'diff' && (
                  <SlidingPill layoutId={pillLayoutId} className="absolute inset-0 rounded-full bg-surface-container-lowest shadow-xs" />
                )}
                <span className="relative z-10 inline-flex items-center gap-1">
                  <span className="icon text-[14px]">swap_horiz</span>
                  <span>Cosa cambio</span>
                  {diffChangeCount > 0 && (
                    <span className="font-mono text-[10px] opacity-80 tabular-nums">
                      ({diffChangeCount})
                    </span>
                  )}
                </span>
              </button>
            </div>
          </div>

          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={`${mode}-${backpackTab}`}
              initial={{ opacity: 0, x: backpackTab === 'diff' ? 14 : -14 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: backpackTab === 'diff' ? -10 : 10 }}
              transition={{ duration: 0.18, ease: EASE_OUT }}
            >
              {backpackTab === 'diff' ? (
                <BackpackDiffCard
                  diff={diff}
                  onTogglePack={onTogglePack}
                  onOpenManage={onOpenBackpack}
                  compact
                />
              ) : (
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
            </motion.div>
          </AnimatePresence>
        </div>
      );
    }

    // Even when 0 individual materials are configured, show subject-level Cosa cambio directly!
    if (hasDiffItems) {
      if (hideWhenDone && diffChangeCount === 0) {
        return null;
      }

      return (
        <div className="space-y-2.5" data-testid="dayview-backpack-wrapper">
          <BackpackDiffCard
            diff={diff}
            onTogglePack={onTogglePack}
            onOpenManage={onOpenBackpack}
            compact
          />
        </div>
      );
    }

    if (materials.length === 0 && onOpenBackpack) {
      return (
        <button
          type="button"
          onClick={onOpenBackpack}
          className="w-full flex items-center justify-between gap-3 bg-surface-container-low hover:bg-surface-container text-on-surface-variant border border-dashed border-outline-variant rounded-2xl px-4 py-3.5 text-left transition-colors min-h-[52px]"
        >
          <span className="flex items-center gap-2.5 text-xs sm:text-sm min-w-0">
            <span className="icon text-[20px] text-primary">backpack</span>
            <span className="truncate">Hai materiale da ricordare per le lezioni?</span>
          </span>
          <span className="text-xs font-semibold text-primary shrink-0 whitespace-nowrap">
            Configura →
          </span>
        </button>
      );
    }

    return null;
  };

  const backpackSection = renderBackpackSection();
  const mobileBackpackSection = renderBackpackSection({ hideWhenDone: true });

  return (
    <div className="w-full">
      {/* Header Section */}
      <div className="flex flex-wrap items-end justify-between gap-3 mb-6">
        <DirectionalSlide slideKey={mode} direction={isToday ? -1 : 1}>
          <div>
            <div className="font-mono text-[11px] font-bold tracking-[0.12em] text-primary mb-1">
              {isToday ? 'OGGI' : 'DOMANI'} · {dateLabel}
            </div>
            <h1 className="font-display font-bold text-2xl sm:text-[32px] leading-tight text-on-surface">
              {name}
            </h1>
          </div>
        </DirectionalSlide>

        <div className="flex items-center gap-2 flex-wrap">
          {isSchoolDay && !activeVacation && onOpenScheduleChange && (
            <button
              type="button"
              data-testid="dayview-schedule-change-btn"
              onClick={() => onOpenScheduleChange(iso, null)}
              className={`h-[42px] px-3 sm:px-3.5 rounded-full text-xs font-semibold border inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                dayTimeline.hasChange
                  ? 'bg-tertiary-container text-on-tertiary-container border-tertiary/40 hover:brightness-95'
                  : 'bg-surface-container-low text-on-surface-variant border-outline-variant hover:bg-surface-container hover:text-on-surface'
              }`}
              title="Segna entrata posticipata, uscita anticipata o variazione orario"
            >
              <span className="icon text-[16px]">schedule</span>
              <span className="hidden sm:inline">
                {dayTimeline.hasChange ? 'Orario variato' : 'Entrata / Uscita'}
              </span>
            </button>
          )}
          {onSwitchMode && (
            <div className="flex items-center p-1 rounded-full bg-surface-container-highest">
              {[
                { id: 'today', label: 'Oggi', active: isToday },
                { id: 'tomorrow', label: 'Domani', active: !isToday },
              ].map(opt => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onSwitchMode(opt.id)}
                  className={`relative px-3.5 py-1.5 min-h-[34px] rounded-full text-xs font-semibold transition-colors whitespace-nowrap ${
                    opt.active ? 'text-primary' : 'text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  {opt.active && (
                    <SlidingPill
                      layoutId="dayview-mode-pill"
                      className="absolute inset-0 rounded-full bg-surface-container-lowest shadow-xs"
                    />
                  )}
                  <span className="relative z-10">{opt.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <DirectionalSlide
        slideKey={`day-content-${mode}-${isSchoolDay ? 'school' : 'off'}`}
        direction={isToday ? -1 : 1}
      >
        {activeVacation && (
          <div
            className="rounded-2xl p-4 sm:p-5 mb-6 flex items-center gap-3.5 border border-outline-variant"
            style={{
              background: `color-mix(in srgb, ${activeVacation.color} 14%, var(--surface-container-lowest))`,
            }}
          >
            <span className="text-3xl">🏖️</span>
            <div>
              <div
                className="font-mono text-[10px] font-bold tracking-[0.1em] mb-0.5"
                style={{ color: activeVacation.color }}
              >
                VACANZA IN CORSO
              </div>
              <div className="font-display font-bold text-base" style={{ color: activeVacation.color }}>
                {activeVacation.name}
              </div>
              <div className="font-mono text-[11px] text-on-surface-variant mt-0.5">
                fino al {new Date(activeVacation.end_date + 'T00:00:00').toLocaleDateString('it-IT', { day: '2-digit', month: 'long' })}
              </div>
            </div>
          </div>
        )}

        {!isSchoolDay ? (
          <div
            data-testid="dayview-off-card"
            className="rounded-3xl bg-surface-container-low border border-outline-variant py-14 px-6 text-center max-w-xl mx-auto"
          >
            <motion.div
              className="text-4xl mb-3 inline-block"
              initial={{ scale: 0.72, rotate: -10, opacity: 0 }}
              animate={{ scale: 1, rotate: 0, opacity: 1 }}
              transition={SPRING_SNAPPY}
            >
              🎉
            </motion.div>
            <div className="font-display font-bold text-lg text-on-surface mb-1">
              {isToday ? 'Oggi non si va a scuola' : 'Domani non si va a scuola'}
            </div>
            <div className="text-sm text-on-surface-variant">
              {name} non è tra i giorni scolastici configurati.
            </div>
          </div>
        ) : (
          <div
            data-testid="dayview-school-grid"
            className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start"
          >
            {/* Left Column on Desktop (and First on Mobile): Vertical Timeline */}
            <div className="lg:col-span-7 flex flex-col gap-2.5">
            {dayTimeline.hasChange && (
              <div
                data-testid="dayview-schedule-change-strip"
                className="rounded-2xl bg-tertiary-container/70 text-on-tertiary-container border border-tertiary/30 px-4 py-3 flex flex-col gap-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold">
                    <span className="icon text-[17px]">schedule</span>
                    <span>
                      {dayTimeline.allSkipped
                        ? 'Tutte le lezioni risultano annullate'
                        : `Orario di ${isToday ? 'oggi' : 'domani'}: ${dayTimeline.effectiveFirstBellTime} – ${dayTimeline.effectiveLastBellTime}`}
                    </span>
                    {!dayTimeline.allSkipped && (
                      <span className="font-mono text-[10.5px] opacity-70 line-through tabular-nums">
                        {dayTimeline.normalFirstBellTime}–{dayTimeline.normalLastBellTime}
                      </span>
                    )}
                  </div>
                  {onOpenScheduleChange && (
                    <button
                      type="button"
                      onClick={() => onOpenScheduleChange(iso, dayTimeline.changes[0] || null)}
                      className="text-[11px] font-semibold underline underline-offset-2 opacity-90 hover:opacity-100 whitespace-nowrap"
                    >
                      Modifica
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {dayTimeline.changes.map(c => (
                    <div
                      key={c.id}
                      className="inline-flex items-center gap-1.5 rounded-full bg-surface-container-lowest/85 text-on-surface px-2.5 py-1 text-[11px] border border-outline-variant/60"
                    >
                      <span className="icon text-[13px] text-primary">{c.icon}</span>
                      <span className="font-semibold">{c.label}</span>
                      {c.time && <span className="font-mono font-bold text-primary tabular-nums">{c.time}</span>}
                      {c.reason && <span className="text-on-surface-variant">· {c.reason}</span>}
                      {onDeleteScheduleChange && (
                        <button
                          type="button"
                          onClick={() => onDeleteScheduleChange(c.id)}
                          aria-label={`Rimuovi ${c.label}`}
                          className="ml-0.5 w-4 h-4 rounded-full flex items-center justify-center text-on-surface-variant hover:text-error"
                        >
                          <span className="icon text-[12px]">close</span>
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
            {hours.map((hour, idx) => {
              const slot = getSlot(hour);
              const cellNotes = getCellNotes(hour);
              const latestSub = getCellSubs(hour)[0] || null;
              const hasSub = !!latestSub;
              const isFree = slot?.slot_type === 'free';
              const isEmpty = !slot?.subject && !isFree;
              const resolvedEntry = entryByHour.get(hour) || getBellEntryForHour(bellSchedule, hour, name);
              const isSkipped = Boolean(resolvedEntry.skipped);
              const isTimeModified = Boolean(resolvedEntry.modified);
              const cellMats = !isEmpty && !isFree && !hasSub && !isSkipped && slot?.subject
                ? getMaterialsForSlot({ subject: slot.subject, day: name, hour, materials })
                : [];
              const canExpand = !!onExpand && (cellNotes.length > 0 || hasSub || cellMats.length > 0);
              const isCurrent = !isSkipped && liveStatus?.kind === 'in_lesson' && liveStatus.currentHour === hour;
              const entry = resolvedEntry;
              const timeRange = `${entry.start} – ${entry.end}`;

              const nextHour = hours[idx + 1];
              const nextEntry = nextHour ? (entryByHour.get(nextHour) || getBellEntryForHour(bellSchedule, nextHour, name)) : null;
              const curEndMin = parseTimeToMinutes(entry.end);
              const nextStartMin = nextEntry ? parseTimeToMinutes(nextEntry.start) : null;
              const breakGapMin = !isSkipped && nextEntry && !nextEntry.skipped && curEndMin !== null && nextStartMin !== null
                ? nextStartMin - curEndMin
                : 0;
              const isBreakActive = liveStatus?.kind === 'in_break' && liveStatus.afterHour === hour;

              const cardBg = isSkipped ? 'var(--surface-container-low)'
                : hasSub ? 'var(--warning-container)'
                : isFree ? 'var(--free-container)'
                : isEmpty ? 'var(--surface-container-low)'
                : (slot?.color || 'var(--surface-container)');
              const cardFg = isSkipped ? 'var(--on-surface-variant)'
                : hasSub ? 'var(--on-warning-container)'
                : isFree ? 'var(--on-free-container)'
                : isEmpty ? 'var(--on-surface)'
                : getContrastText(slot?.color);

              return (
                <Fragment key={hour}>
                  <motion.div
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.24, delay: Math.min(idx * 0.032, 0.2), ease: EASE_OUT }}
                    onClick={() => (isSkipped && onOpenScheduleChange
                      ? onOpenScheduleChange(iso, null)
                      : onOpenCell(name, hour, isEmpty ? 'edit' : 'notes'))}
                    className={`grid grid-cols-[44px_1fr] lg:grid-cols-[56px_1fr] gap-2.5 lg:gap-3.5 cursor-pointer group ${
                      activeVacation ? 'opacity-60' : isSkipped ? 'opacity-65' : ''
                    }`}
                  >
                    {/* Left Hour & Time Column */}
                    <div className="flex flex-col items-center pt-3 font-mono tabular-nums">
                      <span className={`text-base lg:text-lg font-bold leading-none ${isCurrent ? 'text-primary' : 'text-on-surface-variant'} ${isSkipped ? 'line-through opacity-70' : ''}`}>
                        {hour}
                      </span>
                      <span className={`text-[10px] font-semibold mt-1 ${isCurrent || isTimeModified ? 'text-primary' : 'text-on-surface-variant'} ${isSkipped ? 'line-through opacity-70' : ''}`}>
                        {entry.start}
                      </span>
                      <span className={`text-[9px] ${isTimeModified ? 'text-primary font-semibold' : 'text-on-surface-variant/75'} ${isSkipped ? 'line-through opacity-70' : ''}`}>
                        {entry.end}
                      </span>
                    </div>

                    {/* Right Lesson Card */}
                    <div
                      className={`min-w-0 rounded-2xl px-4 py-3.5 min-h-[64px] flex flex-col justify-center gap-1.5 relative overflow-hidden transition-transform group-active:scale-[0.99] ${
                        isCurrent ? 'ring-2 ring-primary' : ''
                      }`}
                      style={{
                        background: cardBg,
                        color: cardFg,
                        border: (isEmpty || isSkipped) ? '1px dashed var(--outline-variant)' : 'none',
                      }}
                    >
                      {isCurrent && (
                        <span
                          className="absolute top-2 font-mono text-[9.5px] font-bold tracking-[0.08em] text-primary bg-surface-container-lowest/90 px-2 py-0.5 rounded-full"
                          style={{ right: canExpand ? 44 : 10 }}
                        >
                          ● IN CORSO
                        </span>
                      )}

                      {isSkipped && (
                        <span
                          data-testid={`dayview-skipped-badge-${hour}`}
                          className="inline-flex self-start items-center gap-1 font-mono text-[9.5px] font-bold tracking-[0.08em] px-2 py-0.5 rounded-full bg-surface-container-high text-on-surface-variant uppercase mb-0.5"
                        >
                          <span className="icon text-[12px]">
                            {resolvedEntry.skipKind === 'late_entry' ? 'login' : 'logout'}
                          </span>
                          SALTATA · {resolvedEntry.skipLabel}
                        </span>
                      )}

                      {canExpand && !isSkipped && (
                        <button
                          type="button"
                          onClick={e => { e.stopPropagation(); onExpand(name, hour, iso); }}
                          title="Ingrandisci"
                          aria-label="Ingrandisci dettagli"
                          className="absolute top-1.5 right-1.5 w-9 h-9 rounded-full flex items-center justify-center opacity-80 hover:opacity-100 hover:bg-black/10 transition-colors z-10"
                          style={{ color: 'inherit' }}
                        >
                          <span className="icon text-[19px]">open_in_full</span>
                        </button>
                      )}

                      {isFree ? (
                        <div>
                          <div className="font-mono text-xs font-bold tracking-wider">ORA LIBERA</div>
                          <div className="font-mono text-[11px] opacity-80 tabular-nums mt-0.5">{timeRange}</div>
                        </div>
                      ) : isEmpty ? (
                        <div>
                          <div className="text-sm text-on-surface-variant">
                            {isLocked ? '—' : 'Vuota · tocca per aggiungere'}
                          </div>
                          <div className="font-mono text-[11px] text-on-surface-variant/75 tabular-nums mt-0.5">
                            {timeRange}
                          </div>
                        </div>
                      ) : hasSub ? (
                        <div>
                          {slot?.subject && (
                            <div className="text-xs line-through opacity-75 mb-0.5">{slot.subject}</div>
                          )}
                          <div className="font-bold text-[15px]">{latestSub.substitute}</div>
                          <div className="font-mono text-[11px] opacity-85 tabular-nums mt-0.5">
                            {timeRange}{slot?.room ? ` · ${slot.room}` : ''} · Supplenza{latestSub.hour_to && latestSub.hour_to !== latestSub.hour ? ` · ore ${latestSub.hour}–${latestSub.hour_to}` : ''}
                          </div>
                        </div>
                      ) : (
                        <div>
                          <div className={`font-semibold text-[15px] pr-8 ${isSkipped ? 'line-through opacity-75' : ''}`}>
                            {slot.subject}
                          </div>
                          {(() => {
                            const subjStatus = getSubjectDayStatus(subjectDiff, slot.subject).status;
                            const fromShort = subjectDiff?.from?.isToday
                              ? 'oggi'
                              : subjectDiff?.from?.dayName?.slice(0, 3);
                            const toShort = subjectDiff?.to?.isTomorrow
                              ? 'domani'
                              : subjectDiff?.to?.dayName?.slice(0, 3);
                            let cue = '';
                            if (!isSkipped && !isToday && subjectDiff?.to?.dateIso === iso) {
                              if (subjStatus === 'repeated') cue = `ripetuta da ${fromShort || 'oggi'}`;
                              else if (subjStatus === 'add') cue = `nuova per ${toShort || 'domani'}`;
                            } else if (!isSkipped && isToday && subjectDiff?.from?.dateIso === iso) {
                              if (subjStatus === 'repeated') cue = `anche ${toShort || 'domani'}`;
                              else if (subjStatus === 'remove') cue = `solo ${fromShort || 'oggi'}`;
                            }
                            return (
                              <div className="font-mono text-[11px] opacity-80 tabular-nums mt-0.5 flex flex-wrap items-center gap-x-1.5">
                                <span className={isTimeModified ? 'font-bold text-primary' : ''}>
                                  {timeRange}
                                </span>
                                {isTimeModified && (
                                  <span className="line-through opacity-60 text-[10px]">
                                    {entry.normalStart}–{entry.normalEnd}
                                  </span>
                                )}
                                {slot?.room && <span>· {slot.room}</span>}
                                {cue && (
                                  <span data-testid={`dayview-subject-cue-${hour}`}>
                                    {`· ${cue}`}
                                  </span>
                                )}
                              </div>
                            );
                          })()}

                          {cellMats.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 mt-2">
                              {cellMats.map(m => {
                                const isPacked = packedIdSet.has(Number(m.id));
                                const isNewTomorrow = !isToday && addIdSet.has(Number(m.id));
                                const isKeepTomorrow = !isToday && keepIdSet.has(Number(m.id));
                                return (
                                  <button
                                    key={m.id}
                                    type="button"
                                    onClick={e => {
                                      e.stopPropagation();
                                      onTogglePack?.(m.id, iso, !isPacked);
                                    }}
                                    aria-pressed={isPacked}
                                    title={isPacked ? 'Segna come da mettere' : 'Segna come nello zaino'}
                                    className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1 min-h-[28px] rounded-full transition-colors ${
                                      isPacked
                                        ? 'bg-success-container text-on-success-container line-through'
                                        : 'bg-surface-container-lowest text-on-surface hover:bg-surface-container'
                                    }`}
                                  >
                                    <span className="icon text-[13px]">
                                      {isPacked
                                        ? 'check'
                                        : isNewTomorrow
                                          ? 'add_circle_outline'
                                          : isKeepTomorrow
                                            ? 'inventory_2'
                                            : 'backpack'}
                                    </span>
                                    <span>{m.item}</span>
                                    {!isPacked && isNewTomorrow && (
                                      <span className="font-mono text-[9.5px] text-primary opacity-90">
                                        · da mettere
                                      </span>
                                    )}
                                    {!isPacked && isKeepTomorrow && (
                                      <span className="font-mono text-[9.5px] opacity-65">
                                        · da oggi
                                      </span>
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}

                      {cellNotes.length > 0 && (
                        <div className="mt-1.5 flex flex-col gap-1.5">
                          {cellNotes.map(n => {
                            const task = isTask(n);
                            const kind = n.kind || 'note';
                            const noteSubj = getNoteSubject(n, slots);
                            const diffSubj = noteSubj && normalizeSubject(noteSubj) !== normalizeSubject(slot?.subject);
                            return (
                              <div
                                key={n.id}
                                onClick={e => {
                                  e.stopPropagation();
                                  onExpand ? onExpand(name, hour, iso) : onOpenCell(name, hour);
                                }}
                                className={`cursor-zoom-in text-xs leading-snug rounded-lg px-2.5 py-2 flex items-start gap-2 min-w-0 overflow-hidden ${
                                  task && n.done ? 'opacity-60' : ''
                                }`}
                                style={{
                                  background: task ? `var(--${kind}-container)` : 'var(--surface-container-lowest)',
                                  color: task ? `var(--on-${kind}-container)` : 'var(--on-surface-variant)',
                                }}
                              >
                                {task && (
                                  <motion.button
                                    type="button"
                                    whileTap={{ scale: 0.82 }}
                                    transition={SPRING_SNAPPY}
                                    className={`task-check${n.done ? ' on' : ''}`}
                                    title={n.done ? 'Segna come da fare' : 'Segna come fatto'}
                                    onClick={e => { e.stopPropagation(); onToggleTask?.(n.id, !n.done); }}
                                  >
                                    <CheckPop checked={n.done} className="inline-flex">
                                      {n.done && <span className="icon text-[14px]">check</span>}
                                    </CheckPop>
                                  </motion.button>
                                )}
                                {task && <span className={`kind-tag ${kind}`}>{TASK_KINDS[kind].short}</span>}
                                <span className={`flex-1 min-w-0 break-words ${task && n.done ? 'line-through' : ''}`}>
                                  {diffSubj ? `${noteSubj}: ` : ''}{n.content}
                                </span>
                                {(attachmentsByNote.get(Number(n.id))?.length || 0) > 0 && (
                                  <button
                                    type="button"
                                    onClick={e => {
                                      e.stopPropagation();
                                      const list = attachmentsByNote.get(Number(n.id));
                                      if (list.length === 1 && onPreviewAttachment) {
                                        onPreviewAttachment(list[0]);
                                      } else {
                                        onExpand ? onExpand(name, hour, iso) : onOpenCell(name, hour);
                                      }
                                    }}
                                    title={`${attachmentsByNote.get(Number(n.id)).length} allegati`}
                                    className="inline-flex items-center gap-0.5 rounded-full bg-surface-container-lowest/90 text-on-surface border border-outline-variant/60 px-1.5 py-0.5 text-[10px] font-mono font-semibold shrink-0 hover:border-primary"
                                  >
                                    <span className="icon text-[12px] text-primary">attach_file</span>
                                    {attachmentsByNote.get(Number(n.id)).length}
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </motion.div>

                  {breakGapMin >= 5 && (
                    <div
                      data-testid={`break-divider-${hour}`}
                      className="grid grid-cols-[44px_1fr] lg:grid-cols-[56px_1fr] gap-2.5 lg:gap-3.5 items-center"
                    >
                      <div className="flex justify-center text-on-surface-variant">
                        <span className="icon text-[16px]">coffee</span>
                      </div>
                      <div
                        className={`flex items-center justify-between gap-2 px-3.5 py-1.5 rounded-full font-mono text-[10.5px] font-semibold tabular-nums border ${
                          isBreakActive
                            ? 'bg-tertiary-container text-on-tertiary-container border-tertiary'
                            : 'bg-surface-container-low text-on-surface-variant border-dashed border-outline-variant'
                        }`}
                      >
                        <span className="truncate">
                          {isBreakActive ? '● INTERVALLO' : 'INTERVALLO'} · {entry.end}–{nextEntry.start}
                        </span>
                        <span className="shrink-0 whitespace-nowrap">
                          {isBreakActive ? formatCountdown(liveStatus.remainingSec) : `${breakGapMin} min`}
                        </span>
                      </div>
                    </div>
                  )}
                </Fragment>
              );
            })}
            </div>

            {/* Mobile bottom widgets: Backpack (hidden once done) then Bell Banner */}
            {(mobileBackpackSection || bellBanner) && (
              <div className="lg:hidden space-y-4">
                {mobileBackpackSection}
                {bellBanner}
              </div>
            )}

            {/* Right Column on Desktop: Sticky Bell Countdown + Backpack */}
            <div className="hidden lg:flex lg:col-span-5 flex-col gap-5 sticky top-20">
              {bellBanner}
              {backpackSection}
            </div>
          </div>
        )}
      </DirectionalSlide>
    </div>
  );
}
