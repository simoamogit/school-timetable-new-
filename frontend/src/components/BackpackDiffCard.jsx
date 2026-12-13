import { useEffect, useMemo, useState } from 'react';
import { fromIso } from '../utils/dates.js';
import {
  filterBackpackDiffBySubject,
  getDiffSubjects,
  groupBackpackDiffBySubject,
  normalizeSubject,
  readDiffRemovedIds,
  writeDiffRemovedIds,
  readSubjectDiffState,
  writeSubjectDiffState,
} from '../utils/materials.js';

function formatDayShort(dayObj, { preferToday = false, preferTomorrow = false } = {}) {
  if (!dayObj) return '—';
  const d = fromIso(dayObj.dateIso);
  const shortDate = d.toLocaleDateString('it-IT', { weekday: 'short', day: '2-digit', month: 'short' });
  if (preferToday && dayObj.isToday) return `Oggi (${shortDate})`;
  if (preferTomorrow && dayObj.isTomorrow) return `Domani (${shortDate})`;
  return shortDate.charAt(0).toUpperCase() + shortDate.slice(1);
}

function formatDayBrief(dayObj, { preferToday = false, preferTomorrow = false } = {}) {
  if (!dayObj) return '';
  if (preferToday && dayObj.isToday) return 'oggi';
  if (preferTomorrow && dayObj.isTomorrow) return 'domani';
  return dayObj.dayName.slice(0, 3);
}

function formatHoursLabel(hours = []) {
  if (!hours || hours.length === 0) return '';
  return hours.length === 1 ? `${hours[0]}ª ora` : `ore ${hours.join(', ')}`;
}

export default function BackpackDiffCard({
  diff,
  onTogglePack,
  onOpenManage,
  compact = false,
  showSubjectControls = true,
  selectedSubject: controlledSubject,
  onSelectSubject,
}) {
  const fromIsoStr = diff?.from?.dateIso || '';
  const toIsoStr = diff?.to?.dateIso || '';

  const [diffScope, setDiffScope] = useState('subjects'); // 'subjects' | 'materials'
  const [subjectState, setSubjectState] = useState(() => readSubjectDiffState(fromIsoStr, toIsoStr));
  const [removedIds, setRemovedIds] = useState(() => readDiffRemovedIds(fromIsoStr, toIsoStr));
  const [confirmingKeep, setConfirmingKeep] = useState(false);
  const [localSubject, setLocalSubject] = useState('all');
  const [groupMode, setGroupMode] = useState('action'); // 'action' | 'subject'

  const activeSubject = controlledSubject !== undefined ? controlledSubject : localSubject;
  const setActiveSubject = (next) => {
    if (onSelectSubject) onSelectSubject(next);
    if (controlledSubject === undefined) setLocalSubject(next);
  };

  useEffect(() => {
    setRemovedIds(readDiffRemovedIds(fromIsoStr, toIsoStr));
    setSubjectState(readSubjectDiffState(fromIsoStr, toIsoStr));
  }, [fromIsoStr, toIsoStr]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onSync = (ev) => {
      if (ev?.detail?.fromDateIso === fromIsoStr && ev?.detail?.toDateIso === toIsoStr) {
        setSubjectState(readSubjectDiffState(fromIsoStr, toIsoStr));
      }
    };
    window.addEventListener('zaino-subject-diff-change', onSync);
    return () => window.removeEventListener('zaino-subject-diff-change', onSync);
  }, [fromIsoStr, toIsoStr]);

  const hasMaterialItems = Boolean(
    diff && ((diff.toRemove?.length || 0) + (diff.toAdd?.length || 0) + (diff.keep?.length || 0) > 0)
  );
  const effectiveScope = diffScope === 'materials' && hasMaterialItems ? 'materials' : 'subjects';

  const diffSubjects = useMemo(() => getDiffSubjects(diff), [diff]);
  const effectiveDiff = useMemo(
    () => filterBackpackDiffBySubject(diff, activeSubject),
    [diff, activeSubject]
  );
  const groupedBySubject = useMemo(
    () => groupBackpackDiffBySubject(effectiveDiff),
    [effectiveDiff]
  );

  const filteredSubjectDiff = useMemo(() => {
    const base = diff?.subjects;
    if (!base) return { toRemove: [], toAdd: [], repeated: [], hasAny: false, noChanges: false };
    const clean = normalizeSubject(activeSubject);
    if (!clean || clean === 'all') return base;
    const matches = (entry) => entry.subjectKey === clean;
    const toRemove = (base.toRemove || []).filter(matches);
    const toAdd = (base.toAdd || []).filter(matches);
    const repeated = (base.repeated || []).filter(matches);
    return {
      ...base,
      toRemove,
      toAdd,
      repeated,
      hasAny: toRemove.length > 0 || toAdd.length > 0 || repeated.length > 0,
      noChanges: Boolean(base.to) && toRemove.length === 0 && toAdd.length === 0 && repeated.length > 0,
    };
  }, [diff, activeSubject]);

  const removedMatSet = useMemo(() => new Set(removedIds), [removedIds]);
  const subjRemovedSet = useMemo(() => new Set(subjectState.removed), [subjectState.removed]);
  const subjAddedSet = useMemo(() => new Set(subjectState.added), [subjectState.added]);
  const subjConfirmedSet = useMemo(() => new Set(subjectState.confirmed), [subjectState.confirmed]);

  const updateSubjectState = (updater) => {
    setSubjectState(prev => {
      const next = updater(prev);
      writeSubjectDiffState(fromIsoStr, toIsoStr, next);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('zaino-subject-diff-change', {
            detail: { fromDateIso: fromIsoStr, toDateIso: toIsoStr },
          })
        );
      }
      return next;
    });
  };

  const toggleSubjectBucket = (bucket, subjectKey) => {
    const clean = normalizeSubject(subjectKey);
    if (!clean) return;
    updateSubjectState(prev => {
      const list = prev[bucket] || [];
      const exists = list.includes(clean);
      return {
        ...prev,
        [bucket]: exists ? list.filter(x => x !== clean) : [...list, clean],
      };
    });
  };

  const confirmAllRepeatedSubjects = () => {
    const keys = (filteredSubjectDiff.repeated || []).map(s => s.subjectKey);
    if (keys.length === 0) return;
    updateSubjectState(prev => ({
      ...prev,
      confirmed: [...new Set([...(prev.confirmed || []), ...keys])],
    }));
  };

  const toggleRemoveItem = (id) => {
    const numId = Number(id);
    setRemovedIds(prev => {
      const next = prev.includes(numId)
        ? prev.filter(x => x !== numId)
        : [...prev, numId];
      writeDiffRemovedIds(fromIsoStr, toIsoStr, next);
      return next;
    });
  };

  if (!diff || !diff.hasAnySchoolDays) {
    return (
      <section
        data-testid="backpack-diff-empty"
        className={`rounded-2xl border border-outline-variant bg-surface-container-lowest text-on-surface ${
          compact ? 'p-4' : 'p-5'
        }`}
      >
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-primary-container text-on-primary-container flex items-center justify-center shrink-0">
            <span className="icon text-[20px]">event_busy</span>
          </div>
          <div>
            <div className="font-display font-bold text-base">Nessun confronto disponibile</div>
            <p className="text-xs text-on-surface-variant mt-0.5">
              Configura almeno un giorno scolastico attivo per vedere quali materie cambiano o si ripetono.
            </p>
          </div>
        </div>
      </section>
    );
  }

  const { from, to } = diff;
  const fromLabel = formatDayShort(from, { preferToday: true });
  const toLabel = formatDayShort(to, { preferTomorrow: true });
  const fromBrief = formatDayBrief(from, { preferToday: true });
  const toBrief = formatDayBrief(to, { preferTomorrow: true });

  const hasAnySubjectsTotal = Boolean(diff.subjects?.hasAny);

  if (!hasAnySubjectsTotal && !hasMaterialItems) {
    return (
      <section
        data-testid="backpack-diff-empty"
        className={`rounded-2xl border border-outline-variant bg-surface-container-lowest text-on-surface ${
          compact ? 'p-4' : 'p-5'
        }`}
      >
        <div className="flex items-center justify-between gap-3 mb-2">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-primary-container text-on-primary-container flex items-center justify-center shrink-0">
              <span className="icon text-[20px]">swap_horiz</span>
            </div>
            <div className="min-w-0">
              <div className="text-xs text-on-surface-variant truncate">
                {from ? `${fromLabel} → ${toLabel}` : toLabel}
              </div>
              <div className="font-display font-bold text-base">
                Nessuna lezione da confrontare
              </div>
            </div>
          </div>
          {onOpenManage && (
            <button
              type="button"
              onClick={onOpenManage}
              title="Gestisci materiali"
              aria-label="Gestisci materiali dello zaino"
              className="btn-icon w-9 h-9 min-w-[36px] min-h-[36px] shrink-0"
            >
              <span className="icon text-[19px]">tune</span>
            </button>
          )}
        </div>
        <p className="text-sm text-on-surface-variant leading-relaxed">
          Inserisci le tue materie nell&apos;orario settimanale per vedere quali cambiano e quali si ripetono da un giorno all&apos;altro.
        </p>
      </section>
    );
  }

  // Metrics based on active scope
  const subjRemove = filteredSubjectDiff.toRemove || [];
  const subjAdd = filteredSubjectDiff.toAdd || [];
  const subjRepeated = filteredSubjectDiff.repeated || [];
  const doneSubjRemove = subjRemove.filter(s => subjRemovedSet.has(s.subjectKey)).length;
  const doneSubjAdd = subjAdd.filter(s => subjAddedSet.has(s.subjectKey)).length;

  const matRemove = effectiveDiff.toRemove || [];
  const matAdd = effectiveDiff.toAdd || [];
  const matKeep = effectiveDiff.keep || [];
  const doneMatRemove = matRemove.filter(item => removedMatSet.has(Number(item.id))).length;
  const doneMatAdd = matAdd.filter(item => item.packed).length;

  const isSubjectScope = effectiveScope === 'subjects';
  const totalActions = isSubjectScope
    ? subjRemove.length + subjAdd.length
    : matRemove.length + matAdd.length;
  const doneActions = isSubjectScope
    ? doneSubjRemove + doneSubjAdd
    : doneMatRemove + doneMatAdd;
  const noChanges = isSubjectScope ? filteredSubjectDiff.noChanges : effectiveDiff.noChanges;
  const allSwapsDone = totalActions > 0 && doneActions === totalActions;
  const pct = totalActions > 0 ? Math.round((doneActions / totalActions) * 100) : 100;

  const unconfirmedMatKeep = matKeep.filter(item => !item.packed);
  const unconfirmedSubjRepeated = subjRepeated.filter(s => !subjConfirmedSet.has(s.subjectKey));

  const confirmAllKeepMaterials = async () => {
    if (!onTogglePack || confirmingKeep || unconfirmedMatKeep.length === 0) return;
    setConfirmingKeep(true);
    try {
      await Promise.all(
        unconfirmedMatKeep.map(item => onTogglePack(item.id, to.dateIso, true))
      );
    } finally {
      setConfirmingKeep(false);
    }
  };

  const resetDiffChecks = async () => {
    if (isSubjectScope) {
      updateSubjectState(() => ({ removed: [], added: [], confirmed: [] }));
    } else {
      setRemovedIds([]);
      writeDiffRemovedIds(fromIsoStr, toIsoStr, []);
      if (onTogglePack) {
        await Promise.all(
          (diff.toAdd || []).filter(i => i.packed).map(i => onTogglePack(i.id, to.dateIso, false))
        );
      }
    }
  };

  const renderSubjectRemoveRow = (entry) => {
    const isRemoved = subjRemovedSet.has(entry.subjectKey);
    const hoursStr = formatHoursLabel(entry.fromHours);
    const matNames = (entry.materials || []).map(m => m.item);
    return (
      <button
        key={`subj-remove-${entry.subjectKey}`}
        type="button"
        onClick={() => toggleSubjectBucket('removed', entry.subjectKey)}
        aria-pressed={isRemoved}
        data-testid={`diff-subject-remove-${entry.subjectKey}`}
        className={`w-full min-h-[46px] flex items-center justify-between gap-3 px-3.5 py-2 rounded-xl border text-left transition-colors ${
          isRemoved
            ? 'bg-surface-container-low/70 border-outline-variant/50 text-on-surface-variant'
            : 'bg-error-container/35 hover:bg-error-container/50 border-error/25 text-on-surface'
        }`}
      >
        <span className="flex items-center gap-3 min-w-0 flex-1">
          <span
            aria-hidden="true"
            className={`w-5 h-5 rounded-md border-2 flex items-center justify-center shrink-0 transition-colors ${
              isRemoved ? 'bg-success border-success text-on-success' : 'border-error/70 text-transparent'
            }`}
          >
            {isRemoved && <span className="icon text-[14px]">check</span>}
          </span>

          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{ background: entry.color }}
              />
              <span className={`text-sm font-semibold truncate ${isRemoved ? 'line-through opacity-75' : ''}`}>
                {entry.subject}
              </span>
            </span>
            <span className="flex flex-wrap items-center gap-x-1.5 text-xs text-on-surface-variant mt-0.5 pl-[18px]">
              {hoursStr && <span className="font-mono text-[11px] tabular-nums">{fromBrief} · {hoursStr}</span>}
              {matNames.length > 0 && (
                <>
                  {hoursStr && <span aria-hidden="true">·</span>}
                  <span className="truncate">{matNames.join(', ')}</span>
                </>
              )}
            </span>
          </span>
        </span>

        <span className={`text-xs font-semibold shrink-0 whitespace-nowrap ${isRemoved ? 'text-success' : 'text-error'}`}>
          {isRemoved ? 'Tolta' : 'Togli'}
        </span>
      </button>
    );
  };

  const renderSubjectAddRow = (entry) => {
    const isAdded = subjAddedSet.has(entry.subjectKey);
    const hoursStr = formatHoursLabel(entry.toHours);
    const matNames = (entry.materials || []).map(m => m.item);
    return (
      <button
        key={`subj-add-${entry.subjectKey}`}
        type="button"
        onClick={() => toggleSubjectBucket('added', entry.subjectKey)}
        aria-pressed={isAdded}
        data-testid={`diff-subject-add-${entry.subjectKey}`}
        className={`w-full min-h-[46px] flex items-center justify-between gap-3 px-3.5 py-2 rounded-xl border text-left transition-colors ${
          isAdded
            ? 'bg-success-container text-on-success-container border-success/30'
            : 'bg-surface-container-low hover:bg-surface-container border-outline-variant text-on-surface'
        }`}
      >
        <span className="flex items-center gap-3 min-w-0 flex-1">
          <span
            aria-hidden="true"
            className={`w-5 h-5 rounded-md border-2 flex items-center justify-center shrink-0 transition-colors ${
              isAdded ? 'bg-success border-success text-on-success' : 'border-primary/70 text-transparent'
            }`}
          >
            {isAdded && <span className="icon text-[14px]">check</span>}
          </span>

          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{ background: entry.color }}
              />
              <span className={`text-sm font-semibold truncate ${isAdded ? 'line-through opacity-85' : ''}`}>
                {entry.subject}
              </span>
            </span>
            <span className="flex flex-wrap items-center gap-x-1.5 text-xs opacity-80 mt-0.5 pl-[18px]">
              {hoursStr && <span className="font-mono text-[11px] tabular-nums">{toBrief} · {hoursStr}</span>}
              {matNames.length > 0 && (
                <>
                  {hoursStr && <span aria-hidden="true">·</span>}
                  <span className="truncate">{matNames.join(', ')}</span>
                </>
              )}
            </span>
          </span>
        </span>

        <span className={`text-xs font-semibold shrink-0 whitespace-nowrap ${isAdded ? 'text-on-success-container' : 'text-primary'}`}>
          {isAdded ? 'Nello zaino' : 'Aggiungi'}
        </span>
      </button>
    );
  };

  const renderSubjectRepeatedRow = (entry) => {
    const isConfirmed = subjConfirmedSet.has(entry.subjectKey);
    const fromH = formatHoursLabel(entry.fromHours);
    const toH = formatHoursLabel(entry.toHours);
    const matNames = (entry.materials || []).map(m => m.item);
    return (
      <button
        key={`subj-repeat-${entry.subjectKey}`}
        type="button"
        onClick={() => toggleSubjectBucket('confirmed', entry.subjectKey)}
        aria-pressed={isConfirmed}
        data-testid={`diff-subject-repeat-${entry.subjectKey}`}
        className={`w-full min-h-[46px] flex items-center justify-between gap-3 px-3.5 py-2 rounded-xl border text-left transition-colors ${
          isConfirmed
            ? 'bg-success-container/50 border-success/25 text-on-surface'
            : 'bg-surface-container-low/65 hover:bg-surface-container border-outline-variant/65 text-on-surface'
        }`}
      >
        <span className="flex items-center gap-3 min-w-0 flex-1">
          <span
            aria-hidden="true"
            className={`w-5 h-5 rounded-md border-2 flex items-center justify-center shrink-0 transition-colors ${
              isConfirmed ? 'bg-success border-success text-on-success' : 'border-outline text-transparent'
            }`}
          >
            {isConfirmed && <span className="icon text-[14px]">check</span>}
          </span>

          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{ background: entry.color }}
              />
              <span className="text-sm font-semibold truncate">{entry.subject}</span>
            </span>
            <span className="flex flex-wrap items-center gap-x-1.5 text-xs text-on-surface-variant mt-0.5 pl-[18px]">
              <span className="font-mono text-[11px] tabular-nums">
                {fromBrief} {fromH} → {toBrief} {toH}
              </span>
              {matNames.length > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="truncate">{matNames.join(', ')}</span>
                </>
              )}
            </span>
          </span>
        </span>

        <span className="text-xs font-medium text-on-surface-variant shrink-0 whitespace-nowrap">
          {isConfirmed ? 'Confermata' : 'Già dentro'}
        </span>
      </button>
    );
  };

  const renderRemoveRow = (entry, { showSubjectMeta = true } = {}) => {
    const isRemoved = removedMatSet.has(Number(entry.id));
    const hoursLabel = formatHoursLabel(entry.hours);
    return (
      <button
        key={`remove-${entry.id}`}
        type="button"
        onClick={() => toggleRemoveItem(entry.id)}
        aria-pressed={isRemoved}
        data-testid={`diff-remove-item-${entry.id}`}
        className={`w-full min-h-[46px] flex items-center justify-between gap-3 px-3.5 py-2 rounded-xl border text-left transition-colors ${
          isRemoved
            ? 'bg-surface-container-low/70 border-outline-variant/50 text-on-surface-variant'
            : 'bg-error-container/35 hover:bg-error-container/50 border-error/25 text-on-surface'
        }`}
      >
        <span className="flex items-center gap-3 min-w-0 flex-1">
          <span
            aria-hidden="true"
            className={`w-5 h-5 rounded-md border-2 flex items-center justify-center shrink-0 transition-colors ${
              isRemoved ? 'bg-success border-success text-on-success' : 'border-error/70 text-transparent'
            }`}
          >
            {isRemoved && <span className="icon text-[14px]">check</span>}
          </span>

          <span className="min-w-0 flex-1">
            <span className={`block text-sm font-medium break-words ${isRemoved ? 'line-through opacity-75' : ''}`}>
              {entry.item}
            </span>
            {(showSubjectMeta || hoursLabel) && (
              <span className="flex items-center gap-1.5 text-xs text-on-surface-variant mt-0.5 truncate">
                {showSubjectMeta && (
                  <>
                    <span
                      aria-hidden="true"
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ background: entry.color || 'var(--outline)' }}
                    />
                    <span className="truncate">{entry.subjectDisplay}</span>
                  </>
                )}
                {showSubjectMeta && hoursLabel && <span aria-hidden="true">·</span>}
                {hoursLabel && <span className="font-mono text-[11px] tabular-nums">{hoursLabel}</span>}
              </span>
            )}
          </span>
        </span>

        <span className={`text-xs font-semibold shrink-0 whitespace-nowrap ${isRemoved ? 'text-success' : 'text-error'}`}>
          {isRemoved ? 'Tolto' : 'Togli'}
        </span>
      </button>
    );
  };

  const renderAddRow = (entry, { showSubjectMeta = true } = {}) => {
    const hoursLabel = formatHoursLabel(entry.hours);
    return (
      <button
        key={`add-${entry.id}`}
        type="button"
        onClick={() => onTogglePack?.(entry.id, to.dateIso, !entry.packed)}
        aria-pressed={entry.packed}
        data-testid={`diff-add-item-${entry.id}`}
        className={`w-full min-h-[46px] flex items-center justify-between gap-3 px-3.5 py-2 rounded-xl border text-left transition-colors ${
          entry.packed
            ? 'bg-success-container text-on-success-container border-success/30'
            : 'bg-surface-container-low hover:bg-surface-container border-outline-variant text-on-surface'
        }`}
      >
        <span className="flex items-center gap-3 min-w-0 flex-1">
          <span
            aria-hidden="true"
            className={`w-5 h-5 rounded-md border-2 flex items-center justify-center shrink-0 transition-colors ${
              entry.packed ? 'bg-success border-success text-on-success' : 'border-primary/70 text-transparent'
            }`}
          >
            {entry.packed && <span className="icon text-[14px]">check</span>}
          </span>

          <span className="min-w-0 flex-1">
            <span className={`block text-sm font-medium break-words ${entry.packed ? 'line-through opacity-85' : ''}`}>
              {entry.item}
            </span>
            {(showSubjectMeta || hoursLabel) && (
              <span className="flex items-center gap-1.5 text-xs opacity-80 mt-0.5 truncate">
                {showSubjectMeta && (
                  <>
                    <span
                      aria-hidden="true"
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ background: entry.color || 'var(--primary)' }}
                    />
                    <span className="truncate">{entry.subjectDisplay}</span>
                  </>
                )}
                {showSubjectMeta && hoursLabel && <span aria-hidden="true">·</span>}
                {hoursLabel && <span className="font-mono text-[11px] tabular-nums">{hoursLabel}</span>}
              </span>
            )}
          </span>
        </span>

        <span className={`text-xs font-semibold shrink-0 whitespace-nowrap ${entry.packed ? 'text-on-success-container' : 'text-primary'}`}>
          {entry.packed ? 'Nello zaino' : 'Aggiungi'}
        </span>
      </button>
    );
  };

  const renderKeepRow = (entry, { showSubjectMeta = true } = {}) => {
    const hoursLabel = formatHoursLabel(entry.hours);
    return (
      <button
        key={`keep-${entry.id}`}
        type="button"
        onClick={() => onTogglePack?.(entry.id, to.dateIso, !entry.packed)}
        aria-pressed={entry.packed}
        data-testid={`diff-keep-item-${entry.id}`}
        className={`w-full min-h-[44px] flex items-center justify-between gap-3 px-3.5 py-2 rounded-xl border text-left transition-colors ${
          entry.packed
            ? 'bg-success-container/50 border-success/25 text-on-surface'
            : 'bg-surface-container-low/60 hover:bg-surface-container border-outline-variant/60 text-on-surface'
        }`}
      >
        <span className="flex items-center gap-3 min-w-0 flex-1">
          <span
            aria-hidden="true"
            className={`w-5 h-5 rounded-md border-2 flex items-center justify-center shrink-0 transition-colors ${
              entry.packed ? 'bg-success border-success text-on-success' : 'border-outline text-transparent'
            }`}
          >
            {entry.packed && <span className="icon text-[14px]">check</span>}
          </span>

          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium break-words">{entry.item}</span>
            {(showSubjectMeta || hoursLabel) && (
              <span className="flex items-center gap-1.5 text-xs text-on-surface-variant mt-0.5 truncate">
                {showSubjectMeta && (
                  <>
                    <span
                      aria-hidden="true"
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ background: entry.color || 'var(--outline)' }}
                    />
                    <span className="truncate">{entry.subjectDisplay}</span>
                  </>
                )}
                {showSubjectMeta && hoursLabel && <span aria-hidden="true">·</span>}
                {hoursLabel && <span className="font-mono text-[11px] tabular-nums">{hoursLabel}</span>}
              </span>
            )}
          </span>
        </span>

        <span className="text-xs font-medium text-on-surface-variant shrink-0 whitespace-nowrap">
          {entry.packed ? 'Confermato' : 'Già dentro'}
        </span>
      </button>
    );
  };

  return (
    <section
      aria-label="Cosa cambio nello zaino"
      data-testid="backpack-diff-card"
      className={`rounded-2xl border transition-colors ${
        allSwapsDone || noChanges
          ? 'bg-success-container/55 border-success/35 text-on-surface'
          : 'bg-surface-container-lowest border-outline-variant text-on-surface'
      } ${compact ? 'p-4' : 'p-5'}`}
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-2.5 mb-3">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`w-9 h-9 rounded-xl shrink-0 flex items-center justify-center ${
              allSwapsDone || noChanges
                ? 'bg-success text-on-success'
                : 'bg-primary-container text-on-primary-container'
            }`}
          >
            <span className="icon text-[20px]">
              {allSwapsDone || noChanges ? 'check_circle' : 'swap_horiz'}
            </span>
          </div>
          <div className="min-w-0">
            <div className="text-xs text-on-surface-variant truncate">
              {from ? `${fromLabel} → ${toLabel}` : `Preparazione per ${toLabel}`}
            </div>
            <h2 className="font-display text-base font-bold leading-snug text-on-surface">
              {noChanges
                ? `Stesse materie di ${from?.isToday ? 'oggi' : from?.dayName?.toLowerCase()} — niente da cambiare`
                : allSwapsDone
                  ? `Zaino pronto per ${to.isTomorrow ? 'domani' : to.dayName.toLowerCase()}!`
                  : 'Cosa cambio nello zaino'}
            </h2>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {(doneActions > 0 || (isSubjectScope && subjConfirmedSet.size > 0)) && (
            <button
              type="button"
              onClick={resetDiffChecks}
              data-testid="backpack-diff-reset"
              className="px-3 py-1.5 min-h-[36px] rounded-full text-xs font-medium border border-outline-variant text-on-surface-variant hover:bg-surface-container transition-colors whitespace-nowrap shrink-0"
            >
              Azzera spunte
            </button>
          )}
          {onOpenManage && (
            <button
              type="button"
              onClick={onOpenManage}
              title="Gestisci materiali"
              aria-label="Gestisci materiali dello zaino"
              className="btn-icon w-9 h-9 min-w-[36px] min-h-[36px]"
            >
              <span className="icon text-[19px]">tune</span>
            </button>
          )}
        </div>
      </div>

      {/* Quiet metadata summary */}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-on-surface-variant tabular-nums mb-3">
        {isSubjectScope ? (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span>{subjRemove.length} {subjRemove.length === 1 ? 'materia da togliere' : 'materie da togliere'}</span>
            <span aria-hidden="true">·</span>
            <span>{subjAdd.length} da aggiungere</span>
            <span aria-hidden="true">·</span>
            <span>{subjRepeated.length} {subjRepeated.length === 1 ? 'ripetuta' : 'ripetute'}</span>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span>{matRemove.length} da togliere</span>
            <span aria-hidden="true">·</span>
            <span>{matAdd.length} da aggiungere</span>
            <span aria-hidden="true">·</span>
            <span>{matKeep.length} {matKeep.length === 1 ? 'resta dentro' : 'restano dentro'}</span>
          </div>
        )}
        {totalActions > 0 && (
          <span className="font-mono font-semibold text-on-surface whitespace-nowrap">
            {doneActions}/{totalActions} completati
          </span>
        )}
      </div>

      {/* Progress bar */}
      {totalActions > 0 && (
        <div
          className={`h-1.5 rounded-full overflow-hidden mb-4 ${
            allSwapsDone ? 'bg-black/10 dark:bg-white/15' : 'bg-surface-container-highest'
          }`}
        >
          <div
            className={`h-full rounded-full transition-all duration-300 ${
              allSwapsDone ? 'bg-success' : 'bg-primary'
            }`}
            style={{ width: `${pct}%` }}
          />
        </div>
      )}

      {/* Scope switcher (Materie vs Materiali when materials exist) + optional active filter banner */}
      {(hasMaterialItems || normalizeSubject(activeSubject) !== 'all') && (
        <div className="mb-4 pb-3 border-b border-outline-variant/60 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {hasMaterialItems ? (
              <div
                role="group"
                aria-label="Livello confronto zaino"
                className="inline-flex items-center p-0.5 rounded-lg bg-surface-container-highest"
              >
                <button
                  type="button"
                  onClick={() => setDiffScope('subjects')}
                  data-testid="diff-scope-subjects"
                  className={`px-2.5 py-1 min-h-[28px] rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap ${
                    isSubjectScope
                      ? 'bg-surface-container-lowest text-primary shadow-xs'
                      : 'text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  Materie
                </button>
                <button
                  type="button"
                  onClick={() => setDiffScope('materials')}
                  data-testid="diff-scope-materials"
                  className={`px-2.5 py-1 min-h-[28px] rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap ${
                    !isSubjectScope
                      ? 'bg-surface-container-lowest text-primary shadow-xs'
                      : 'text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  Materiali
                </button>
              </div>
            ) : (
              <span className="text-[11px] font-mono font-semibold tracking-wider text-on-surface-variant uppercase">
                Filtro materia attiva
              </span>
            )}

            {!isSubjectScope && showSubjectControls && diffSubjects.length > 1 && (
              <div
                role="group"
                aria-label="Raggruppamento materiali"
                className="inline-flex items-center p-0.5 rounded-lg bg-surface-container-highest"
              >
                <button
                  type="button"
                  onClick={() => setGroupMode('action')}
                  data-testid="diff-group-action"
                  className={`px-2.5 py-1 min-h-[28px] rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap ${
                    groupMode === 'action'
                      ? 'bg-surface-container-lowest text-primary shadow-xs'
                      : 'text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  Per azione
                </button>
                <button
                  type="button"
                  onClick={() => setGroupMode('subject')}
                  data-testid="diff-group-subject"
                  className={`px-2.5 py-1 min-h-[28px] rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap ${
                    groupMode === 'subject'
                      ? 'bg-surface-container-lowest text-primary shadow-xs'
                      : 'text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  Per materia
                </button>
              </div>
            )}

            {normalizeSubject(activeSubject) !== 'all' && isSubjectScope && (
              <button
                type="button"
                onClick={() => setActiveSubject('all')}
                data-testid="diff-clear-subject-filter"
                className="text-xs font-semibold text-primary hover:underline whitespace-nowrap"
              >
                Filtro: {activeSubject} · Mostra tutte
              </button>
            )}
          </div>

          {!isSubjectScope && showSubjectControls && diffSubjects.length > 1 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setActiveSubject('all')}
                data-testid="diff-subject-filter-all"
                className={`px-3 py-1.5 min-h-[32px] rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 border ${
                  normalizeSubject(activeSubject) === 'all'
                    ? 'bg-primary-container text-on-primary-container border-primary/40 font-semibold'
                    : 'bg-surface-container-low text-on-surface-variant border-outline-variant/70 hover:text-on-surface'
                }`}
              >
                Tutte
              </button>
              {diffSubjects.map(subj => {
                const selected = normalizeSubject(activeSubject) === normalizeSubject(subj.subject);
                const changeCount = subj.removeCount + subj.addCount;
                return (
                  <button
                    key={subj.subject}
                    type="button"
                    onClick={() => setActiveSubject(selected ? 'all' : subj.subject)}
                    data-testid={`diff-subject-filter-${subj.subject}`}
                    className={`px-3 py-1.5 min-h-[32px] rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 border ${
                      selected
                        ? 'bg-primary-container text-on-primary-container border-primary/40 font-semibold'
                        : 'bg-surface-container-low text-on-surface-variant border-outline-variant/70 hover:text-on-surface'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ background: subj.color }}
                    />
                    <span>{subj.subject}</span>
                    {changeCount > 0 && (
                      <span className="font-mono text-[10px] opacity-80 tabular-nums">
                        ({changeCount})
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Body */}
      {isSubjectScope ? (
        <div className="space-y-5" data-testid="diff-subjects-view">
          {subjRemove.length > 0 && (
            <div data-testid="diff-section-subjects-remove">
              <div className="flex items-center justify-between gap-2 mb-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-error">
                  <span className="icon text-[17px]">remove_circle_outline</span>
                  <span>Materie da togliere</span>
                </div>
                <span className="font-mono text-[11px] text-on-surface-variant tabular-nums">
                  {doneSubjRemove}/{subjRemove.length}
                </span>
              </div>
              <div className="flex flex-col gap-2">
                {subjRemove.map(renderSubjectRemoveRow)}
              </div>
            </div>
          )}

          {subjAdd.length > 0 && (
            <div data-testid="diff-section-subjects-add">
              <div className="flex items-center justify-between gap-2 mb-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-primary">
                  <span className="icon text-[17px]">add_circle_outline</span>
                  <span>Materie da aggiungere per {to.dayName}</span>
                </div>
                <span className="font-mono text-[11px] text-on-surface-variant tabular-nums">
                  {doneSubjAdd}/{subjAdd.length}
                </span>
              </div>
              <div className="flex flex-col gap-2">
                {subjAdd.map(renderSubjectAddRow)}
              </div>
            </div>
          )}

          {subjRepeated.length > 0 && (
            <div
              data-testid="diff-section-subjects-repeated"
              className={subjRemove.length > 0 || subjAdd.length > 0 ? 'pt-4 border-t border-outline-variant/60' : ''}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-on-surface-variant">
                  <span className="icon text-[17px]">repeat</span>
                  <span>
                    Materie ripetute ({subjRepeated.length}) · restano da {fromBrief}
                  </span>
                </div>

                {unconfirmedSubjRepeated.length > 0 && (
                  <button
                    type="button"
                    onClick={confirmAllRepeatedSubjects}
                    data-testid="diff-confirm-repeated-btn"
                    className="text-xs font-semibold text-primary hover:underline px-2 py-1 rounded-lg whitespace-nowrap"
                  >
                    Conferma tutte
                  </button>
                )}
              </div>

              <div className="flex flex-col gap-1.5">
                {subjRepeated.map(renderSubjectRepeatedRow)}
              </div>
            </div>
          )}
        </div>
      ) : groupMode === 'subject' ? (
        <div className="space-y-4" data-testid="diff-grouped-by-subject">
          {groupedBySubject.map((group, idx) => {
            const summaryParts = [];
            if (group.toRemove.length > 0) summaryParts.push(`${group.toRemove.length} da togliere`);
            if (group.toAdd.length > 0) summaryParts.push(`${group.toAdd.length} da aggiungere`);
            if (group.keep.length > 0) summaryParts.push(`${group.keep.length} ${group.keep.length === 1 ? 'resta' : 'restano'}`);

            return (
              <div
                key={group.subject}
                data-testid={`diff-subject-group-${group.subject}`}
                className={idx > 0 ? 'pt-4 border-t border-outline-variant/60' : ''}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      aria-hidden="true"
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ background: group.color }}
                    />
                    <span className="font-display font-bold text-sm text-on-surface truncate">
                      {group.subject}
                    </span>
                  </div>
                  <span className="text-[11px] text-on-surface-variant tabular-nums">
                    {summaryParts.join(' · ')}
                  </span>
                </div>

                <div className="flex flex-col gap-1.5">
                  {group.toRemove.map(item => renderRemoveRow(item, { showSubjectMeta: false }))}
                  {group.toAdd.map(item => renderAddRow(item, { showSubjectMeta: false }))}
                  {group.keep.map(item => renderKeepRow(item, { showSubjectMeta: false }))}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="space-y-5">
          {matRemove.length > 0 && (
            <div data-testid="diff-section-remove">
              <div className="flex items-center justify-between gap-2 mb-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-error">
                  <span className="icon text-[17px]">remove_circle_outline</span>
                  <span>Da togliere dallo zaino</span>
                </div>
                <span className="font-mono text-[11px] text-on-surface-variant tabular-nums">
                  {doneMatRemove}/{matRemove.length}
                </span>
              </div>
              <div className="flex flex-col gap-2">
                {matRemove.map(entry => renderRemoveRow(entry))}
              </div>
            </div>
          )}

          {matAdd.length > 0 && (
            <div data-testid="diff-section-add">
              <div className="flex items-center justify-between gap-2 mb-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-primary">
                  <span className="icon text-[17px]">add_circle_outline</span>
                  <span>Da aggiungere per {to.dayName}</span>
                </div>
                <span className="font-mono text-[11px] text-on-surface-variant tabular-nums">
                  {doneMatAdd}/{matAdd.length}
                </span>
              </div>
              <div className="flex flex-col gap-2">
                {matAdd.map(entry => renderAddRow(entry))}
              </div>
            </div>
          )}

          {matKeep.length > 0 && (
            <div
              data-testid="diff-section-keep"
              className={matRemove.length > 0 || matAdd.length > 0 ? 'pt-4 border-t border-outline-variant/60' : ''}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-on-surface-variant">
                  <span className="icon text-[17px]">inventory_2</span>
                  <span>Resta nello zaino ({matKeep.length})</span>
                </div>

                {unconfirmedMatKeep.length > 0 && onTogglePack && (
                  <button
                    type="button"
                    onClick={confirmAllKeepMaterials}
                    disabled={confirmingKeep}
                    data-testid="diff-confirm-keep-btn"
                    className="text-xs font-semibold text-primary hover:underline px-2 py-1 rounded-lg whitespace-nowrap"
                  >
                    {confirmingKeep ? 'Conferma...' : 'Conferma tutti'}
                  </button>
                )}
              </div>

              <div className="flex flex-col gap-1.5">
                {matKeep.map(entry => renderKeepRow(entry))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
