import { useState, useMemo, useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import BackpackCard from '../components/BackpackCard.jsx';
import BackpackDiffCard from '../components/BackpackDiffCard.jsx';
import { addDays, autoDayView, dayName, toIso } from '../utils/dates.js';
import { EASE_OUT, SPRING_SNAPPY, SlidingPill } from '../components/motion.jsx';
import {
  buildPackingListForDay,
  buildBackpackDiff,
  getUniqueSubjects,
  normalizeSubject,
  formatMaterialScope,
  buildMaterialPayload,
  groupMaterialsBySubject,
  getSubjectDiffSummary,
  getSubjectDayStatus,
} from '../utils/materials.js';

export default function BackpackPage({
  settings,
  slots,
  substitutions,
  vacations = [],
  hiddenHours = [],
  materials = [],
  packedItems = [],
  extraHours = 0,
  onAddMaterial,
  onUpdateMaterial,
  onDeleteMaterial,
  onTogglePack,
}) {
  const [dayMode, setDayMode] = useState(() => autoDayView());
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(t);
  }, []);

  const subjects = useMemo(() => getUniqueSubjects(slots), [slots]);
  const schoolDays = settings?.schoolDays || [];
  const maxHour = Math.min((settings?.hoursPerDay || 6) + extraHours, 10);
  const hours = Array.from({ length: maxHour }, (_, i) => i + 1).filter(h => !hiddenHours.includes(h));

  const [selectedSubject, setSelectedSubject] = useState(() => subjects[0]?.subject || '__custom__');
  const [customSubject, setCustomSubject] = useState('');
  const [itemText, setItemText] = useState('');
  const [scope, setScope] = useState('all'); // 'all' | 'slot'
  const [scopeDay, setScopeDay] = useState(() => schoolDays[0] || 'Lunedì');
  const [scopeHour, setScopeHour] = useState('');
  const [busy, setBusy] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [diffSubjectFilter, setDiffSubjectFilter] = useState('all');

  const [editingId, setEditingId] = useState(null);
  const [editSubject, setEditSubject] = useState('__custom__');
  const [editCustomSubject, setEditCustomSubject] = useState('');
  const [editItemText, setEditItemText] = useState('');
  const [editScope, setEditScope] = useState('all');
  const [editScopeDay, setEditScopeDay] = useState(() => schoolDays[0] || 'Lunedì');
  const [editScopeHour, setEditScopeHour] = useState('');
  const [editBusy, setEditBusy] = useState(false);

  useEffect(() => {
    if (subjects.length > 0 && selectedSubject === '__custom__' && !customSubject) {
      setSelectedSubject(subjects[0].subject);
    }
  }, [subjects, selectedSubject, customSubject]);

  const targetDate = dayMode === 'today' ? now : addDays(now, 1);
  const targetDayName = dayName(targetDate);
  const targetIso = toIso(targetDate);

  const packing = useMemo(() => buildPackingListForDay({
    dateIso: targetIso,
    dayName: targetDayName,
    settings,
    slots,
    substitutions,
    vacations,
    hiddenHours,
    materials,
    packedItems,
    extraHours,
  }), [targetIso, targetDayName, settings, slots, substitutions, vacations, hiddenHours, materials, packedItems, extraHours]);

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

  const activeSubject = selectedSubject === '__custom__' ? customSubject.trim() : selectedSubject;
  const canSubmit = activeSubject.length > 0 && itemText.trim().length > 0 && !busy;

  const submitMaterial = async (e) => {
    e?.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    try {
      await onAddMaterial({
        subject: activeSubject,
        item: itemText.trim(),
        day: scope === 'slot' ? scopeDay : null,
        hour: scope === 'slot' && scopeHour ? Number(scopeHour) : null,
      });
      setItemText('');
    } finally {
      setBusy(false);
    }
  };

  const resetPackForDate = async (dateIso, items) => {
    await Promise.all(
      items.filter(i => i.packed).map(i => onTogglePack(i.id, dateIso, false))
    );
  };

  const startEditMaterial = (m) => {
    const matchedSubject = subjects.find(s => normalizeSubject(s.subject) === normalizeSubject(m.subject));
    setEditingId(m.id);
    if (matchedSubject) {
      setEditSubject(matchedSubject.subject);
      setEditCustomSubject('');
    } else {
      setEditSubject('__custom__');
      setEditCustomSubject(m.subject || '');
    }
    setEditItemText(m.item || '');
    setEditScope(m.day ? 'slot' : 'all');
    setEditScopeDay(m.day || schoolDays[0] || 'Lunedì');
    setEditScopeHour(m.hour !== null && m.hour !== undefined ? String(m.hour) : '');
  };

  const cancelEditMaterial = () => setEditingId(null);

  const activeEditSubject = editSubject === '__custom__' ? editCustomSubject.trim() : editSubject;
  const canSaveEdit = activeEditSubject.length > 0 && editItemText.trim().length > 0 && !editBusy;

  const saveEditMaterial = async (e) => {
    e?.preventDefault();
    if (!editingId || !canSaveEdit || !onUpdateMaterial) return;
    setEditBusy(true);
    try {
      const payload = buildMaterialPayload({
        subject: activeEditSubject,
        item: editItemText,
        scope: editScope,
        day: editScopeDay,
        hour: editScopeHour,
      });
      await onUpdateMaterial(editingId, payload);
      setEditingId(null);
    } finally {
      setEditBusy(false);
    }
  };

  const groupedMaterials = useMemo(
    () => groupMaterialsBySubject(materials, subjects),
    [materials, subjects]
  );

  const dateFormatted = targetDate.toLocaleDateString('it-IT', {
    weekday: 'long', day: '2-digit', month: 'long',
  });

  return (
    <div className="w-full">
      {/* Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-3 mb-6">
        <div>
          <div className="font-mono text-[11px] font-bold tracking-[0.12em] text-primary uppercase mb-1">
            {dayMode === 'diff'
              ? 'RISPETTO A OGGI · PREPARAZIONE RAPIDA'
              : `PREPARA LA CARTELLA · ${dateFormatted}`}
          </div>
          <h1 className="font-display font-bold text-2xl sm:text-[32px] leading-tight text-on-surface">
            Zaino
          </h1>
        </div>

        <div
          role="tablist"
          aria-label="Modalità preparazione zaino"
          className="flex flex-wrap items-center p-1 rounded-full bg-surface-container-highest gap-0.5"
        >
          {[
            { id: 'today', label: 'Oggi', testId: 'backpack-tab-today' },
            { id: 'tomorrow', label: 'Domani', testId: 'backpack-tab-tomorrow' },
            { id: 'diff', label: 'Cosa cambio', icon: 'swap_horiz', testId: 'backpack-tab-diff' },
          ].map(opt => {
            const active = dayMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setDayMode(opt.id)}
                data-testid={opt.testId}
                className={`relative px-3.5 sm:px-4 py-1.5 min-h-[36px] rounded-full text-xs font-semibold transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
                  active ? 'text-primary' : 'text-on-surface-variant hover:text-on-surface'
                }`}
              >
                {active && (
                  <SlidingPill
                    layoutId="backpack-mode-pill"
                    className="absolute inset-0 rounded-full bg-surface-container-lowest shadow-xs"
                  />
                )}
                {opt.icon && <span className="relative z-10 icon text-[15px]">{opt.icon}</span>}
                <span className="relative z-10">{opt.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Desktop 12-col (7+5) | Mobile stacked with collapsible Add box first */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
        {/* Left on Desktop / Second on Mobile: Checklist + Grouped Materials */}
        <div className="order-2 lg:order-1 lg:col-span-7 space-y-6">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={dayMode}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.18, ease: EASE_OUT }}
            >
              {dayMode === 'diff' ? (
                <BackpackDiffCard
                  diff={diff}
                  onTogglePack={onTogglePack}
                  selectedSubject={diffSubjectFilter}
                  onSelectSubject={setDiffSubjectFilter}
                />
              ) : packing.vacation ? (
                <div className="card-surface p-5 flex items-center gap-3.5">
                  <span className="text-3xl">🏖️</span>
                  <div>
                    <div className="font-display font-bold text-base text-on-surface">{packing.vacation.name}</div>
                    <div className="text-xs text-on-surface-variant mt-0.5">
                      {dayMode === 'today' ? 'Oggi' : 'Domani'} sei in vacanza: non devi preparare la cartella.
                    </div>
                  </div>
                </div>
              ) : !packing.isSchoolDay ? (
                <div className="card-surface p-5 flex items-center gap-3.5">
                  <span className="text-3xl">🎉</span>
                  <div>
                    <div className="font-display font-bold text-base text-on-surface">
                      {dayMode === 'today' ? 'Oggi non si va a scuola' : 'Domani non si va a scuola'}
                    </div>
                    <div className="text-xs text-on-surface-variant mt-0.5">
                      {targetDayName} non è tra i giorni scolastici.
                    </div>
                  </div>
                </div>
              ) : packing.total === 0 ? (
                <div className="card-surface p-5">
                  <div className="flex items-center gap-2.5 mb-1.5">
                    <span className="icon text-[22px] text-primary">backpack</span>
                    <span className="font-display font-bold text-base text-on-surface">
                      Nessun materiale previsto per {dayMode === 'today' ? 'oggi' : 'domani'} ({targetDayName})
                    </span>
                  </div>
                  <p className="text-sm text-on-surface-variant leading-relaxed">
                    Aggiungi gli oggetti da ricordare per le tue materie dal pannello di inserimento.
                  </p>
                </div>
              ) : (
                <BackpackCard
                  title={`ZAINO PER ${dayMode === 'today' ? 'OGGI' : 'DOMANI'} · ${targetDayName.toUpperCase()}`}
                  dateIso={targetIso}
                  packing={packing}
                  onTogglePack={onTogglePack}
                  onResetPack={resetPackForDate}
                />
              )}
            </motion.div>
          </AnimatePresence>

          {/* Configured materials grouped by subject */}
          <div>
            <div className="font-mono text-[11px] font-bold tracking-[0.12em] text-on-surface-variant mb-3">
              MATERIALE PER MATERIA (<span className="tabular-nums">{materials.length}</span>)
            </div>

            {groupedMaterials.length === 0 ? (
              <div className="space-y-3">
                <div className="empty-state">
                  Non hai ancora salvato nessun materiale da portare.
                </div>
                {subjects.length > 0 && diff?.subjects?.hasAny && (
                  <div className="card-surface p-4 space-y-2.5" data-testid="backpack-subjects-continuity-fallback">
                    <div className="font-mono text-[10.5px] font-bold tracking-[0.1em] text-on-surface-variant uppercase">
                      Materie dell&apos;orario · confronto con {diff.from?.isToday ? 'oggi' : diff.from?.dayName}
                    </div>
                    <div className="space-y-1.5">
                      {subjects.map(s => {
                        const subjDay = getSubjectDayStatus(diff?.subjects, s.subject);
                        if (subjDay.status === 'none') return null;
                        const label =
                          subjDay.status === 'repeated'
                            ? 'Ripetuta (resta nello zaino)'
                            : subjDay.status === 'add'
                              ? 'Nuova (da aggiungere)'
                              : 'Solo giorno prima (da togliere)';
                        const tone =
                          subjDay.status === 'remove'
                            ? 'text-error'
                            : subjDay.status === 'add'
                              ? 'text-primary'
                              : 'text-on-surface-variant';
                        return (
                          <button
                            key={s.subject}
                            type="button"
                            onClick={() => {
                              setDayMode('diff');
                              setDiffSubjectFilter(s.subject);
                              if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
                            }}
                            className="w-full flex items-center justify-between gap-2.5 rounded-xl bg-surface-container-low hover:bg-surface-container px-3 py-2 text-left transition-colors"
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: s.color }} />
                              <span className="text-sm font-medium text-on-surface truncate">{s.subject}</span>
                            </span>
                            <span className={`text-xs font-medium whitespace-nowrap ${tone}`}>{label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                <AnimatePresence initial={false}>
                {groupedMaterials.map(group => {
                  const subjDiff = getSubjectDiffSummary(diff, group.subject);
                  const subjDay = getSubjectDayStatus(diff?.subjects, group.subject);
                  const isFilteredOnSubject =
                    dayMode === 'diff' &&
                    normalizeSubject(diffSubjectFilter) === normalizeSubject(group.subject);
                  const diffParts = [];
                  if (subjDay.status === 'repeated') {
                    diffParts.push(`Ripetuta da ${diff.from?.isToday ? 'oggi' : diff.from?.dayName?.slice(0, 3)}`);
                  } else if (subjDay.status === 'add') {
                    diffParts.push(`Nuova per ${diff.to?.isTomorrow ? 'domani' : diff.to?.dayName?.slice(0, 3)}`);
                  } else if (subjDay.status === 'remove') {
                    diffParts.push(`Solo ${diff.from?.isToday ? 'oggi' : diff.from?.dayName?.slice(0, 3)} · da togliere`);
                  }
                  if (subjDiff.toRemove.length > 0) diffParts.push(`${subjDiff.toRemove.length} da togliere`);
                  if (subjDiff.toAdd.length > 0) diffParts.push(`${subjDiff.toAdd.length} da aggiungere`);

                  const hasStatus = subjDay.status !== 'none' || subjDiff.status !== 'none';
                  const statusTone =
                    subjDay.status === 'remove' || subjDiff.status === 'remove'
                      ? 'text-error'
                      : subjDay.status === 'add' || subjDiff.status === 'add'
                        ? 'text-primary'
                        : 'text-on-surface-variant';

                  return (
                  <motion.div
                    key={group.subject}
                    layout
                    initial={{ opacity: 0, y: 12, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.96, y: -8 }}
                    transition={SPRING_SNAPPY}
                    className="card-surface p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2.5">
                          <span
                            className="w-3 h-3 rounded-full shrink-0"
                            style={{ background: group.color }}
                          />
                          <span className="font-display font-bold text-[15px] text-on-surface truncate">
                            {group.subject}
                          </span>
                          <span className="font-mono text-[10px] font-bold text-on-surface-variant bg-surface-container-highest px-2 py-0.5 rounded-full tabular-nums shrink-0">
                            {group.items.length}
                          </span>
                        </div>
                        {diffParts.length > 0 && (
                          <div
                            data-testid={`subject-diff-summary-${group.subject}`}
                            className={`text-xs mt-1 pl-[22px] tabular-nums ${statusTone}`}
                          >
                            {diffParts.join(' · ')}
                          </div>
                        )}
                      </div>

                      {hasStatus && (
                        <button
                          type="button"
                          onClick={() => {
                            if (isFilteredOnSubject) {
                              setDiffSubjectFilter('all');
                            } else {
                              setDayMode('diff');
                              setDiffSubjectFilter(group.subject);
                              if (typeof window !== 'undefined') {
                                window.scrollTo({ top: 0, behavior: 'smooth' });
                              }
                            }
                          }}
                          data-testid={`subject-diff-jump-${group.subject}`}
                          className={`px-2.5 py-1 min-h-[32px] rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1 border ${
                            isFilteredOnSubject
                              ? 'bg-primary-container text-on-primary-container border-primary/40'
                              : 'bg-surface-container-low text-primary border-outline-variant/70 hover:bg-surface-container'
                          }`}
                        >
                          <span className="icon text-[15px]">swap_horiz</span>
                          <span>{isFilteredOnSubject ? 'Mostra tutte' : 'Cosa cambio'}</span>
                        </button>
                      )}
                    </div>

                    <div className="space-y-2">
                      <AnimatePresence initial={false}>
                      {group.items.map(m => (
                        editingId === m.id ? (
                          <motion.form
                            key={`edit-${m.id}`}
                            layout
                            initial={{ opacity: 0, scale: 0.98 }}
                            animate={{ opacity: 1, scale: 1 }}
                            exit={{ opacity: 0, scale: 0.97 }}
                            transition={{ duration: 0.18, ease: EASE_OUT }}
                            onSubmit={saveEditMaterial}
                            data-testid={`edit-material-form-${m.id}`}
                            className="rounded-xl bg-surface-container-low border-2 border-primary p-3.5 space-y-3"
                          >
                            <div className="form-row">
                              <div className="form-group mb-0">
                                <label className="label" htmlFor={`bp-edit-subject-${m.id}`}>Materia</label>
                                <select
                                  id={`bp-edit-subject-${m.id}`}
                                  value={editSubject}
                                  onChange={e => setEditSubject(e.target.value)}
                                >
                                  {subjects.map(s => (
                                    <option key={s.subject} value={s.subject}>{s.subject}</option>
                                  ))}
                                  <option value="__custom__">Altra materia...</option>
                                </select>
                              </div>

                              {editSubject === '__custom__' && (
                                <div className="form-group mb-0">
                                  <label className="label" htmlFor={`bp-edit-custom-subject-${m.id}`}>Nome materia</label>
                                  <input
                                    id={`bp-edit-custom-subject-${m.id}`}
                                    placeholder="Nome materia"
                                    value={editCustomSubject}
                                    onChange={e => setEditCustomSubject(e.target.value)}
                                  />
                                </div>
                              )}
                            </div>

                            <div>
                              <label className="label" htmlFor={`bp-edit-item-${m.id}`}>Cosa devi portare</label>
                              <input
                                id={`bp-edit-item-${m.id}`}
                                placeholder="Nome oggetto o materiale"
                                value={editItemText}
                                onChange={e => setEditItemText(e.target.value)}
                              />
                            </div>

                            <div>
                              <span className="label">Quando ricordarlo</span>
                              <div className="flex gap-2">
                                <button
                                  type="button"
                                  className={`flex-1 py-2 px-3 text-xs whitespace-nowrap ${editScope === 'all' ? 'btn-tonal' : 'btn-ghost'}`}
                                  onClick={() => setEditScope('all')}
                                >
                                  Ogni lezione
                                </button>
                                <button
                                  type="button"
                                  className={`flex-1 py-2 px-3 text-xs whitespace-nowrap ${editScope === 'slot' ? 'btn-tonal' : 'btn-ghost'}`}
                                  onClick={() => setEditScope('slot')}
                                >
                                  Giorno / ora
                                </button>
                              </div>
                            </div>

                            {editScope === 'slot' && (
                              <div className="form-row">
                                <div className="form-group mb-0">
                                  <label className="label" htmlFor={`bp-edit-day-${m.id}`}>Giorno</label>
                                  <select
                                    id={`bp-edit-day-${m.id}`}
                                    value={editScopeDay}
                                    onChange={e => setEditScopeDay(e.target.value)}
                                  >
                                    {(schoolDays.includes(editScopeDay) ? schoolDays : [editScopeDay, ...schoolDays].filter(Boolean)).map(d => (
                                      <option key={d} value={d}>{d}</option>
                                    ))}
                                  </select>
                                </div>
                                <div className="form-group mb-0">
                                  <label className="label" htmlFor={`bp-edit-hour-${m.id}`}>Ora (opzionale)</label>
                                  <select
                                    id={`bp-edit-hour-${m.id}`}
                                    value={editScopeHour}
                                    onChange={e => setEditScopeHour(e.target.value)}
                                  >
                                    <option value="">Tutte le ore</option>
                                    {hours.map(h => <option key={h} value={String(h)}>{h}ª ora</option>)}
                                  </select>
                                </div>
                              </div>
                            )}

                            <div className="flex gap-2 pt-1">
                              <button
                                type="button"
                                className="btn-ghost flex-1 py-2"
                                onClick={cancelEditMaterial}
                              >
                                Annulla
                              </button>
                              <button
                                type="submit"
                                className="btn-primary flex-[2] py-2"
                                disabled={!canSaveEdit}
                              >
                                {editBusy ? 'Salvataggio...' : 'Salva'}
                              </button>
                            </div>
                          </motion.form>
                        ) : (
                          <motion.div
                            key={m.id}
                            layout
                            initial={{ opacity: 0, y: 10, scale: 0.97 }}
                            animate={{ opacity: 1, y: 0, scale: 1 }}
                            exit={{ opacity: 0, scale: 0.95, y: -6 }}
                            transition={SPRING_SNAPPY}
                            className="flex items-center justify-between gap-3 bg-surface-container-low rounded-xl px-3.5 py-2.5 min-h-[48px]"
                          >
                            <div className="min-w-0">
                              <div className="text-sm font-medium text-on-surface break-words">{m.item}</div>
                              <div className="font-mono text-[10.5px] text-on-surface-variant mt-0.5">
                                {formatMaterialScope(m)}
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                className="btn-edit min-w-[36px] min-h-[36px]"
                                onClick={() => startEditMaterial(m)}
                                title={`Modifica ${m.item}`}
                                aria-label={`Modifica ${m.item}`}
                              >
                                <span className="icon text-[18px]">edit</span>
                              </button>
                              <button
                                type="button"
                                className="btn-icon min-w-[36px] min-h-[36px] text-error"
                                onClick={() => onDeleteMaterial(m.id)}
                                title={`Elimina ${m.item}`}
                                aria-label={`Elimina ${m.item}`}
                              >
                                <span className="icon text-[19px]">delete</span>
                              </button>
                            </div>
                          </motion.div>
                        )
                      ))}
                      </AnimatePresence>
                    </div>
                  </motion.div>
                  );
                })}
                </AnimatePresence>
              </div>
            )}
          </div>
        </div>

        {/* Right Column on Desktop (Always open) / First on Mobile (Collapsible Dropdown) */}
        <div className="order-1 lg:order-2 lg:col-span-5 lg:sticky lg:top-20">
          <div className="card-surface p-4 sm:p-5">
            <button
              type="button"
              onClick={() => setAddOpen(o => !o)}
              aria-expanded={addOpen}
              className="w-full flex items-center justify-between gap-3 text-left lg:pointer-events-none"
            >
              <span className="flex items-center gap-2 font-mono text-[11px] font-bold tracking-[0.12em] text-on-surface-variant">
                <span className="icon text-[18px] text-primary">add_circle</span>
                AGGIUNGI MATERIALE RICORRENTE
              </span>
              <span
                className={`icon text-[20px] text-on-surface-variant lg:hidden transition-transform ${
                  addOpen ? 'rotate-180' : ''
                }`}
              >
                expand_more
              </span>
            </button>

            <form
              onSubmit={submitMaterial}
              className={`${addOpen ? 'block' : 'hidden'} lg:block space-y-4 mt-4`}
            >
              <div>
                <label className="label" htmlFor="bp-subject">Materia</label>
                <select
                  id="bp-subject"
                  value={selectedSubject}
                  onChange={e => setSelectedSubject(e.target.value)}
                >
                  {subjects.map(s => (
                    <option key={s.subject} value={s.subject}>{s.subject}</option>
                  ))}
                  <option value="__custom__">Altra materia...</option>
                </select>
              </div>

              {selectedSubject === '__custom__' && (
                <div>
                  <label className="label" htmlFor="bp-custom-subject">Nome materia</label>
                  <input
                    id="bp-custom-subject"
                    placeholder="Nome materia"
                    value={customSubject}
                    onChange={e => setCustomSubject(e.target.value)}
                  />
                </div>
              )}

              <div>
                <label className="label" htmlFor="bp-item">Cosa devi portare</label>
                <input
                  id="bp-item"
                  placeholder="Nome oggetto o materiale"
                  value={itemText}
                  onChange={e => setItemText(e.target.value)}
                />
              </div>

              <div>
                <span className="label">Quando ricordarlo</span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    className={`flex-1 py-2.5 px-3 text-xs whitespace-nowrap ${scope === 'all' ? 'btn-tonal' : 'btn-ghost'}`}
                    onClick={() => setScope('all')}
                  >
                    Ogni lezione
                  </button>
                  <button
                    type="button"
                    className={`flex-1 py-2.5 px-3 text-xs whitespace-nowrap ${scope === 'slot' ? 'btn-tonal' : 'btn-ghost'}`}
                    onClick={() => setScope('slot')}
                  >
                    Giorno / ora
                  </button>
                </div>
              </div>

              {scope === 'slot' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="label" htmlFor="bp-scope-day">Giorno</label>
                    <select id="bp-scope-day" value={scopeDay} onChange={e => setScopeDay(e.target.value)}>
                      {schoolDays.map(d => <option key={d} value={d}>{d}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="label" htmlFor="bp-scope-hour">Ora (opzionale)</label>
                    <select id="bp-scope-hour" value={scopeHour} onChange={e => setScopeHour(e.target.value)}>
                      <option value="">Tutte le ore</option>
                      {hours.map(h => <option key={h} value={h}>{h}ª ora</option>)}
                    </select>
                  </div>
                </div>
              )}

              <button
                type="submit"
                className="btn-primary w-full min-h-[46px]"
                disabled={!canSubmit}
              >
                {busy ? 'Salvataggio...' : 'Aggiungi allo zaino'}
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
