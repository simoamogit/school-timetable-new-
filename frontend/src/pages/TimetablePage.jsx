import { Fragment, useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import api from '../api/index.js';
import DayView from './DayView.jsx';
import CompitiPage from './CompitiPage.jsx';
import StatsPage, { GradeModal } from './StatsPage.jsx';
import BackpackPage from './BackpackPage.jsx';
import QuickAddModal from '../components/QuickAddModal.jsx';
import DetailsModal from '../components/DetailsModal.jsx';
import AssistantModal from '../components/AssistantModal.jsx';
import QuickSearchModal from '../components/QuickSearchModal.jsx';
import ScheduleChangeModal from '../components/ScheduleChangeModal.jsx';
import FilePreviewModal from '../components/FilePreviewModal.jsx';
import AttachmentsStrip from '../components/AttachmentsStrip.jsx';
import ConfirmShortcutCard from '../components/ConfirmShortcutCard.jsx';
import { ShortcutKbdHint, useConfirmShortcut } from '../hooks/useConfirmShortcut.jsx';
import { buildGradePrefillFromTest, getCurrentSchoolPeriod } from '../utils/grades.js';
import {
  LAST_MAIN_VIEW_KEY,
  VALID_MAIN_VIEWS,
  readStoredTab,
  writeStoredTab,
} from '../utils/navigationState.js';
import { formatStorageGB, RETENTION_DAYS, STORAGE_WARNING_BYTES, STORAGE_LIMIT_BYTES } from '../utils/attachments.js';
import GoogleSignInButton from '../components/GoogleSignInButton.jsx';
import { resolveGoogleClientId } from '../utils/googleGsi.js';
import { addDays, fromIso, todayIso, toIso, autoDayView, isSmallScreen, TASK_KINDS, isTask } from '../utils/dates.js';
import {
  getMaterialsForSlot,
  getUniqueSubjects,
  getUniqueRooms,
  findMatchingSubject,
  filterSubjectSuggestions,
  normalizeSubject,
  applyMaterialUpdate,
  buildMaterialPayload,
  formatMaterialScope,
  buildBackpackDiff,
  getSubjectDiffSummary,
  getSubjectDayStatus,
  getSubjectConsecutiveRepeats,
  readDiffRemovedIds,
  writeDiffRemovedIds,
  readSubjectDiffState,
  writeSubjectDiffState,
} from '../utils/materials.js';
import {
  getNoteSubject,
  getUpcomingLessonDates,
  nextLessonDate,
  resolveTaskPlacement,
  summarizeTasks,
} from '../utils/tasks.js';
import {
  readTimetableCache,
  writeTimetableCache,
  isValidTimetableBundle,
  shouldApplyServerBundle,
} from '../utils/cache.js';
import {
  getWeekBounds,
  getWeekOffsetForIso,
  formatWeekRange,
  getWeekRelativeLabel,
  filterCellNotesForWeek,
  filterCellSubsForWeek,
} from '../utils/weeks.js';
import {
  normalizeBellSchedule,
  normalizeBellScheduleConfig,
  generateBellSchedule,
  validateBellScheduleConfig,
  getBreaksFromSchedule,
  getBellEntryForHour,
  hasCustomBellSchedule,
  getWeeklyBreakRow,
  parseTimeToMinutes,
  getLiveBellStatus,
  isScheduleChangeSub,
  resolveDayTimeline,
} from '../utils/bellSchedule.js';
import DatePicker from '../components/DatePicker.jsx';
import LoadingIndicator from '../components/LoadingIndicator.jsx';
import TextField from '../components/TextField.jsx';
import { useSnackbar } from '../components/SnackbarProvider.jsx';
import { useConfirm } from '../components/ConfirmProvider.jsx';
import { CheckPop, DirectionalSlide, EASE_OUT, SPRING_SNAPPY, ModalOverlay, ModalPanel, SlidingPill } from '../components/motion.jsx';
import { SUBJECT_COLORS, VACATION_COLORS, getContrastText } from '../constants/colors.js';

// Su mobile/touch, autoFocus su un campo apre subito la tastiera virtuale
// non appena si apre la modal — fastidioso se si voleva solo guardare i
// dettagli. Su desktop invece è comodo poter scrivere subito.
const isTouchDevice = typeof window !== 'undefined'
  && (('ontouchstart' in window) || navigator.maxTouchPoints > 0);

// ─── Icona Material Symbols ─────────────────────────────────────────────────
function Icon({ name, size = 20, filled = false, style }) {
  return <span aria-hidden="true" className={`icon${filled ? ' filled' : ''}`} style={{ fontSize: size, ...style }}>{name}</span>;
}

// ─── TimetableCell ────────────────────────────────────────────────────────────
function TimetableCell({ day, hour, slot, cellNotes, cellSubs, cellMaterials = [], bellTimeLabel = null, isLocked, isDragOver, isDragging,
  isCurrentHour = false, isSkipped = false, skipLabel = null, vacation, onExpand, onClick, onDragStart, onDragOver, onDragLeave, onDrop }) {
  const isEmpty = !slot?.subject && slot?.slot_type !== 'free';
  const isFree = slot?.slot_type === 'free';

  // Note e supplenze unite in un'unica lista, ordinata dalla scadenza più
  // vicina alla più lontana. Le note senza data (nessuna scadenza) finiscono
  // in fondo, dopo tutte quelle datate.
  const items = useMemo(() => {
    const noteItems = cellNotes.filter(n => !(isTask(n) && n.done))
      .map(n => ({ kind: isTask(n) ? 'task' : 'note', date: n.note_date, data: n }));
    const subItems = cellSubs.map(s => ({ kind: 'sub', date: s.sub_date, data: s }));
    return [...noteItems, ...subItems].sort((a, b) => {
      const rank = x => (x.kind === 'task' && x.data.kind === 'test' ? 0 : x.kind === 'task' ? 1 : 2);
      if (a.date && b.date) return a.date.localeCompare(b.date) || rank(a) - rank(b);
      if (a.date) return -1;
      if (b.date) return 1;
      return rank(a) - rank(b);
    });
  }, [cellNotes, cellSubs]);

  const [pagerIndex, setPagerIndex] = useState(0);
  const idx = items.length ? pagerIndex % items.length : 0;
  const current = items[idx];
  const taskKind = current?.kind === 'task' ? current.data.kind : null;
  const fgColor = isFree ? 'var(--on-free-container)' : isEmpty ? 'var(--on-surface-variant)' : getContrastText(slot.color);

  const changePage = (e, delta) => {
    e.stopPropagation();
    if (items.length < 2) return;
    setPagerIndex(p => (p + delta + items.length) % items.length);
  };

  return (
    <div
      draggable={!isLocked && !!slot?.subject && !isFree}
      onDragStart={onDragStart}
      onDragOver={e => { e.preventDefault(); onDragOver(); }}
      onDragLeave={onDragLeave}
      onDrop={e => { e.preventDefault(); onDrop(); }}
      onClick={onClick}
      data-current-hour={isCurrentHour ? 'true' : undefined}
      className={[
        'timetable-cell-wrap flex flex-col gap-1 cursor-pointer select-none relative rounded-2xl',
        vacation ? 'opacity-60' : 'opacity-100',
        isDragOver ? 'cell-drag-over' : '',
        isDragging ? 'cell-dragging' : '',
      ].join(' ')}
    >
      {/* Materia dell'ora: card pulita e leggibile, allineata a Oggi/Compiti/Statistiche */}
      <motion.div
        whileTap={{ scale: 0.97 }}
        transition={{ duration: 0.12, ease: EASE_OUT }}
        className={[
          'timetable-cell-card rounded-2xl px-2.5 py-2.5 min-h-[76px] flex flex-col items-center justify-center text-center relative overflow-hidden',
          isEmpty || isSkipped ? 'is-empty border border-dashed border-outline-variant bg-surface-container-low' : '',
          isSkipped ? 'opacity-65' : '',
          isCurrentHour && !isSkipped ? 'ring-2 ring-primary ring-offset-1 ring-offset-[var(--surface)] shadow-md' : '',
        ].join(' ')}
        style={{
          background: isSkipped ? 'var(--surface-container-low)' : isFree ? 'var(--free-container)' : isEmpty ? undefined : slot.color,
          color: isSkipped ? 'var(--on-surface-variant)' : fgColor,
        }}
      >
        {isSkipped && (
          <span className="font-mono text-[9.5px] font-bold tracking-[0.05em] px-1.5 py-0.5 rounded-full bg-surface-container-high text-on-surface-variant uppercase mb-1 leading-none">
            {skipLabel ? skipLabel.replace(' posticipata', '').replace(' anticipata', '') : 'SALTATA'}
          </span>
        )}
        {isCurrentHour && !isSkipped && (
          <span
            className="absolute top-1.5 right-1.5 font-mono text-[9.5px] font-bold tracking-[0.06em] px-1.5 py-0.5 rounded-md leading-none"
            style={{
              background: isEmpty ? 'var(--primary)' : 'rgba(0,0,0,0.22)',
              color: isEmpty ? 'var(--on-primary)' : fgColor,
            }}
          >
            ORA
          </span>
        )}

        {isFree ? (
          <>
            <span className="font-mono text-[11px] font-bold tracking-[0.06em] leading-tight">
              LIBERA
            </span>
            {bellTimeLabel && (
              <span className="font-mono text-[10.5px] opacity-85 mt-1 tabular-nums">
                {bellTimeLabel}
              </span>
            )}
          </>
        ) : isEmpty ? (
          <>
            <Icon name={isLocked ? 'lock' : 'add'} size={18} style={{ color: 'var(--outline)' }} />
            {bellTimeLabel && (
              <span className="font-mono text-[10.5px] text-on-surface-variant mt-1 tabular-nums">
                {bellTimeLabel}
              </span>
            )}
          </>
        ) : (
          <>
            <span className={`text-[13px] font-bold leading-snug max-w-full break-words px-0.5 ${isSkipped ? 'line-through opacity-75' : ''}`}>
              {slot.subject}
            </span>
            {(slot?.room || bellTimeLabel) && (
              <span className="font-mono text-[10.5px] font-medium opacity-90 mt-0.5 max-w-full truncate px-0.5 tabular-nums">
                {[slot?.room, bellTimeLabel].filter(Boolean).join(' · ')}
              </span>
            )}
            {cellMaterials.length > 0 && (
              <span
                title={`Materiale: ${cellMaterials.map(m => m.item).join(', ')}`}
                className="inline-flex items-center gap-1 mt-1.5 px-2 py-0.5 rounded-full bg-black/15 font-mono text-[10.5px] font-bold leading-none tabular-nums"
              >
                <Icon name="backpack" size={12} />
                {cellMaterials.length}
              </span>
            )}
          </>
        )}
      </motion.div>

      {/* Box note/supplenze: testo nitido >= 10.5px con transizione pager fluida */}
      {items.length > 0 && (
        <div
          className="flex items-stretch rounded-xl min-h-[30px] overflow-hidden transition-transform duration-150"
          style={{
            background: current.kind === 'sub' ? 'var(--warning-container)' : taskKind ? `var(--${taskKind}-container)` : 'var(--surface-container-high)',
            color: current.kind === 'sub' ? 'var(--on-warning-container)' : taskKind ? `var(--on-${taskKind}-container)` : 'var(--on-surface-variant)',
          }}
        >
          {items.length > 1 && (
            <button
              type="button"
              onClick={e => changePage(e, -1)}
              aria-label="Nota precedente"
              className="w-6 shrink-0 flex items-center justify-center opacity-75 hover:opacity-100 hover:bg-black/5 dark:hover:bg-white/5 transition-opacity"
            >
              <Icon name="chevron_left" size={14} />
            </button>
          )}

          <button
            type="button"
            title="Tocca per ingrandire"
            onClick={e => { e.stopPropagation(); onExpand?.(); }}
            className={`flex-1 min-w-0 py-1 ${items.length > 1 ? 'px-0.5' : 'px-2.5'} flex items-center justify-center gap-1.5 text-center overflow-hidden ${onExpand ? 'cursor-zoom-in' : 'cursor-pointer'}`}
          >
            <AnimatePresence mode="wait" initial={false}>
              <motion.span
                key={`${current.kind}-${current.data.id || idx}`}
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.14, ease: EASE_OUT }}
                className="flex items-center justify-center gap-1.5 min-w-0 max-w-full"
              >
                <span className={`text-[11px] leading-tight truncate ${current.kind === 'sub' || taskKind ? 'font-bold' : 'font-medium'}`}>
                  {(() => {
                    if (current.kind === 'sub') return current.data.substitute;
                    const prefix = taskKind ? `${TASK_KINDS[taskKind].short}: ` : '';
                    const nSubj = current.data.subject;
                    const showSubj = nSubj && normalizeSubject(nSubj) !== normalizeSubject(slot?.subject);
                    return `${prefix}${showSubj ? `${nSubj} · ` : ''}${current.data.content}`;
                  })()}
                </span>
                {current.date && (
                  <span className="font-mono text-[10px] font-semibold opacity-80 shrink-0 tabular-nums">
                    {fromIso(current.date).toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit' })}
                  </span>
                )}
              </motion.span>
            </AnimatePresence>
          </button>

          {items.length > 1 && (
            <button
              type="button"
              onClick={e => changePage(e, 1)}
              aria-label="Nota successiva"
              className="w-6 shrink-0 flex items-center justify-center opacity-75 hover:opacity-100 hover:bg-black/5 dark:hover:bg-white/5 transition-opacity"
            >
              <Icon name="chevron_right" size={14} />
            </button>
          )}
        </div>
      )}

      {vacation && (
        <div
          className="absolute inset-x-0 top-0 h-[76px] rounded-2xl pointer-events-none flex items-end justify-center pb-1.5"
          style={{ background: `color-mix(in srgb, ${vacation.color} 10%, transparent)` }}
        >
          <span
            className="font-mono text-[10px] font-bold tracking-[0.04em] px-1.5 rounded"
            style={{ color: vacation.color, background: 'color-mix(in srgb, var(--surface-container-lowest) 70%, transparent)' }}
          >
            {vacation.name.slice(0, 12)}
          </span>
        </div>
      )}
    </div>
  );
}

function VacationModal({ onClose, onSave, existing }) {
  const [name, setName] = useState(existing?.name || '');
  const [startDate, setStartDate] = useState(existing?.start_date || '');
  const [endDate, setEndDate] = useState(existing?.end_date || '');
  const [color, setColor] = useState(existing?.color || VACATION_COLORS[0]);

  const save = () => {
    if (!name.trim() || !startDate || !endDate) return;
    if (endDate < startDate) return;
    onSave({ name: name.trim(), start_date: startDate, end_date: endDate, color });
  };

  useConfirmShortcut(save, Boolean(name.trim() && startDate && endDate && endDate >= startDate));

  const nights = startDate && endDate
    ? Math.max(0, Math.round((new Date(endDate) - new Date(startDate)) / 86400000) + 1)
    : 0;

  return (
    <ModalOverlay onBackdropClick={onClose}>
      <ModalPanel className="modal">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 'var(--space-200)' }}>
          <div>
            <div style={{ fontFamily: 'var(--mono)', fontSize: 10, color: 'var(--text3)', letterSpacing: '0.1em', marginBottom: 4 }}>
              {existing ? 'MODIFICA' : 'NUOVA'} VACANZA
            </div>
            <h2 style={{ fontSize: 20, fontWeight: 400 }}>{existing ? existing.name : 'Aggiungi vacanza'}</h2>
          </div>
          <button onClick={onClose} className="btn-icon"><Icon name="close" /></button>
        </div>

        <TextField label="Nome vacanza" placeholder="es. Natale, Pasqua, Estate..." value={name}
          onChange={e => setName(e.target.value)} autoFocus={!isTouchDevice}
          onKeyDown={e => e.key === 'Enter' && save()} style={{ marginBottom: 'var(--space-200)' }} />

        <div className="form-row" style={{ marginBottom: 'var(--space-150)' }}>
          <div>
            <label className="label">Dal</label>
            <DatePicker value={startDate} onChange={setStartDate} />
          </div>
          <div>
            <label className="label">Al</label>
            <DatePicker value={endDate} onChange={setEndDate} min={startDate} />
          </div>
        </div>

        {nights > 0 && (
          <div style={{
            background: 'var(--secondary-container)', color: 'var(--on-secondary-container)',
            borderRadius: 'var(--r-md)', padding: '8px 12px',
            marginBottom: 'var(--space-150)', fontSize: 12, fontFamily: 'var(--mono)'
          }}>
            {nights} {nights === 1 ? 'giorno' : 'giorni'} di vacanza
          </div>
        )}

        <div className="form-group">
          <label className="label">Colore</label>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {VACATION_COLORS.map(c => (
              <button key={c} onClick={() => setColor(c)} style={{
                width: 32, height: 32, borderRadius: '50%', background: c, padding: 0, border: 'none',
                outline: color === c ? '2px solid var(--text)' : 'none', outlineOffset: 2,
              }} />
            ))}
          </div>
        </div>

        {name && (
          <div style={{
            background: `color-mix(in srgb, ${color} 18%, var(--surface-container-lowest))`,
            borderRadius: 'var(--r-md)', padding: '10px 14px', marginBottom: 'var(--space-200)',
            display: 'flex', alignItems: 'center', gap: 10
          }}>
            <div style={{ width: 10, height: 10, borderRadius: '50%', background: color, flexShrink: 0 }} />
            <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>{name}</span>
          </div>
        )}

        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn-ghost" onClick={onClose} style={{ flex: 1, padding: 12 }}>Annulla</button>
          <button className="btn-primary" onClick={save}
            disabled={!name.trim() || !startDate || !endDate || endDate < startDate}
            style={{ flex: 2, padding: 12 }}>
            {existing ? 'Salva modifiche' : 'Aggiungi vacanza'}
            <ShortcutKbdHint />
          </button>
        </div>
      </ModalPanel>
    </ModalOverlay>
  );
}

// ─── CellModal ────────────────────────────────────────────────────────────────
function CellModal({ cell, hours, schoolDays = [], hiddenHours = [], slots = [], defaultDate = null, isLocked, notes, attachments = [], substitutions, materials = [],
  settings = null, vacations = [], packedItems = [], extraHours = 0, initialTab,
  initialEditNoteId = null, onClose, onSave, onDelete, onAddNote, onEditNote, onDeleteNote, onToggleTask,
  onUploadAttachments, onDeleteAttachment, onPreviewAttachment,
  onAddSub, onEditSub, onDeleteSub, onAddMaterial, onUpdateMaterial, onDeleteMaterial, onTogglePack }) {
  const confirmDialog = useConfirm();

  const [tab, setTab] = useState(initialTab || (isLocked ? 'notes' : 'edit'));
  const [subject, setSubject] = useState(cell.subject || '');
  const [room, setRoom] = useState(cell.room || '');
  const [color, setColor] = useState(cell.color || SUBJECT_COLORS[0]);
  const [colorTouched, setColorTouched] = useState(Boolean(cell.subject));
  const [slotType, setSlotType] = useState(cell.slot_type || 'subject');

  const existingSubjects = useMemo(() => getUniqueSubjects(slots), [slots]);
  const existingRooms = useMemo(() => getUniqueRooms(slots), [slots]);
  const suggestedSubjects = useMemo(
    () => filterSubjectSuggestions(existingSubjects, subject),
    [existingSubjects, subject]
  );

  const handleSubjectInputChange = (val) => {
    setSubject(val);
    const match = findMatchingSubject(existingSubjects, val);
    if (match && !colorTouched) {
      setColor(match.color);
    }
  };

  const pickExistingSubject = (item) => {
    setSubject(item.subject);
    setColor(item.color);
    setColorTouched(false);
  };

  const initialEditTarget = useMemo(() => (
    initialEditNoteId ? notes.find(n => n.id === initialEditNoteId) || null : null
  ), [initialEditNoteId, notes]);

  const [noteContent, setNoteContent] = useState('');
  const [noteDate, setNoteDate] = useState('');
  const [noteKind, setNoteKind] = useState('note');
  const [noteTargetHour, setNoteTargetHour] = useState(cell.hour);
  const [notePendingFiles, setNotePendingFiles] = useState([]);
  const [showCompletedNotes, setShowCompletedNotes] = useState(false);

  const [editingNoteId, setEditingNoteId] = useState(() => initialEditTarget?.id || null);
  const [editNoteKind, setEditNoteKind] = useState(() => initialEditTarget?.kind || 'note');
  const [editNoteContent, setEditNoteContent] = useState(() => initialEditTarget?.content || '');
  const [editNoteDate, setEditNoteDate] = useState(() => initialEditTarget?.note_date || '');
  const [editNoteDay, setEditNoteDay] = useState(() => initialEditTarget?.day || cell.day);
  const [editNoteHour, setEditNoteHour] = useState(() => initialEditTarget?.hour || cell.hour);
  const [editNoteSubject, setEditNoteSubject] = useState(() => (
    initialEditTarget ? getNoteSubject(initialEditTarget, slots) : (cell.subject || '')
  ));

  const [subText, setSubText] = useState('');
  const [subHourFrom, setSubHourFrom] = useState(cell.hour);
  const [subHourTo, setSubHourTo] = useState(cell.hour);
  const [subDate, setSubDate] = useState(defaultDate || todayIso());
  const [subNote, setSubNote] = useState('');
  const [editingSubId, setEditingSubId] = useState(null);
  const [editSub, setEditSub] = useState({});

  const [matItem, setMatItem] = useState('');
  const [matScope, setMatScope] = useState('subject'); // 'subject' | 'slot'
  const [editingMatId, setEditingMatId] = useState(null);
  const [editMatItem, setEditMatItem] = useState('');
  const [editMatScope, setEditMatScope] = useState('subject');
  const [editMatDay, setEditMatDay] = useState(cell.day);
  const [editMatHour, setEditMatHour] = useState('');
  const [editMatBusy, setEditMatBusy] = useState(false);

  const cellMaterials = useMemo(() => {
    if (!cell.subject || cell.slot_type === 'free') return [];
    return getMaterialsForSlot({ subject: cell.subject, day: cell.day, hour: cell.hour, materials });
  }, [cell, materials]);

  const { fullDiff, subjectDiff, subjectDayStatus, weeklyRepeats } = useMemo(() => {
    if (!cell.subject || cell.slot_type === 'free' || !settings) {
      return { fullDiff: null, subjectDiff: null, subjectDayStatus: null, weeklyRepeats: [] };
    }
    const computed = buildBackpackDiff({
      now: new Date(),
      settings,
      slots,
      substitutions,
      vacations,
      hiddenHours,
      materials,
      packedItems,
      extraHours,
    });
    const summary = getSubjectDiffSummary(computed, cell.subject);
    const dayStatus = getSubjectDayStatus(computed.subjects, cell.subject);
    const repeats = getSubjectConsecutiveRepeats({
      subject: cell.subject,
      settings,
      slots,
      hiddenHours,
      extraHours,
    });

    return {
      fullDiff: computed,
      subjectDiff: summary.status === 'none' ? null : {
        fromDateIso: computed.from?.dateIso || '',
        toDateIso: computed.to?.dateIso || '',
        toDayName: computed.to?.dayName || '',
        isTomorrow: Boolean(computed.to?.isTomorrow),
        ...summary,
      },
      subjectDayStatus: dayStatus.status === 'none' ? null : {
        fromDateIso: computed.from?.dateIso || '',
        toDateIso: computed.to?.dateIso || '',
        fromDayName: computed.from?.dayName || '',
        toDayName: computed.to?.dayName || '',
        isFromToday: Boolean(computed.from?.isToday),
        isToTomorrow: Boolean(computed.to?.isTomorrow),
        ...dayStatus,
      },
      weeklyRepeats: repeats,
    };
  }, [cell.subject, cell.slot_type, settings, slots, substitutions, vacations, hiddenHours, materials, packedItems, extraHours]);

  const diffFromIso = fullDiff?.from?.dateIso || '';
  const diffToIso = fullDiff?.to?.dateIso || '';

  const [diffRemovedIds, setDiffRemovedIds] = useState(() =>
    readDiffRemovedIds(diffFromIso, diffToIso)
  );
  const [subjectDiffChecks, setSubjectDiffChecks] = useState(() =>
    readSubjectDiffState(diffFromIso, diffToIso)
  );

  useEffect(() => {
    setDiffRemovedIds(readDiffRemovedIds(diffFromIso, diffToIso));
    setSubjectDiffChecks(readSubjectDiffState(diffFromIso, diffToIso));
  }, [diffFromIso, diffToIso]);

  useEffect(() => {
    if (typeof window === 'undefined' || !diffFromIso || !diffToIso) return undefined;
    const onSync = (ev) => {
      if (ev?.detail?.fromDateIso === diffFromIso && ev?.detail?.toDateIso === diffToIso) {
        setSubjectDiffChecks(readSubjectDiffState(diffFromIso, diffToIso));
      }
    };
    window.addEventListener('zaino-subject-diff-change', onSync);
    return () => window.removeEventListener('zaino-subject-diff-change', onSync);
  }, [diffFromIso, diffToIso]);

  const toggleDiffRemoveItem = (id) => {
    if (!diffFromIso || !diffToIso) return;
    const numId = Number(id);
    setDiffRemovedIds(prev => {
      const next = prev.includes(numId) ? prev.filter(x => x !== numId) : [...prev, numId];
      writeDiffRemovedIds(diffFromIso, diffToIso, next);
      return next;
    });
  };

  const toggleCellSubjectDiff = (bucket) => {
    if (!diffFromIso || !diffToIso || !cell.subject) return;
    const key = normalizeSubject(cell.subject);
    if (!key) return;
    setSubjectDiffChecks(prev => {
      const list = prev[bucket] || [];
      const next = {
        ...prev,
        [bucket]: list.includes(key) ? list.filter(x => x !== key) : [...list, key],
      };
      writeSubjectDiffState(diffFromIso, diffToIso, next);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('zaino-subject-diff-change', {
            detail: { fromDateIso: diffFromIso, toDateIso: diffToIso },
          })
        );
      }
      return next;
    });
  };

  const cellNotes = notes
    .filter(n => n.day === cell.day && n.hour === cell.hour)
    .sort((a, b) => {
      if (a.note_date && b.note_date) return new Date(a.note_date) - new Date(b.note_date);
      if (a.note_date) return -1;
      if (b.note_date) return 1;
      return new Date(b.created_at) - new Date(a.created_at);
    });
  const activeCellNotes = cellNotes.filter(n => !(isTask(n) && n.done));
  const completedCellNotes = cellNotes.filter(n => isTask(n) && n.done);
  const cellUpcomingDates = useMemo(() => (
    getUpcomingLessonDates({
      subject: cell.subject || '',
      slots,
      hiddenHours,
      schoolDays,
      limit: 3,
    })
  ), [cell.subject, slots, hiddenHours, schoolDays]);

  const cellSubs = substitutions
    .filter(s => !isScheduleChangeSub(s) && s.day === cell.day && s.hour === cell.hour)
    .sort((a, b) => new Date(a.sub_date) - new Date(b.sub_date));

  const addPlacement = useMemo(() => {
    if (!noteDate) {
      return { day: cell.day, hour: cell.hour, matchingHours: [cell.hour], subjectFoundOnDay: true, isSchoolDay: true };
    }
    return resolveTaskPlacement({
      dateIso: noteDate,
      subject: cell.subject || '',
      currentDay: cell.day,
      currentHour: cell.hour,
      schoolDays,
      slots,
      hiddenHours,
      availableHours: hours,
    });
  }, [noteDate, cell.subject, cell.day, cell.hour, schoolDays, slots, hiddenHours, hours]);

  const handleNoteDateChange = (iso) => {
    setNoteDate(iso);
    if (!iso) {
      setNoteTargetHour(cell.hour);
      return;
    }
    const next = resolveTaskPlacement({
      dateIso: iso,
      subject: cell.subject || '',
      currentDay: cell.day,
      currentHour: cell.hour,
      schoolDays,
      slots,
      hiddenHours,
      availableHours: hours,
    });
    setNoteTargetHour(next.hour);
  };

  const resolvedAddDay = noteDate ? addPlacement.day : cell.day;
  const resolvedAddHour = noteDate
    ? (addPlacement.subjectFoundOnDay && addPlacement.matchingHours.includes(noteTargetHour)
      ? noteTargetHour
      : (addPlacement.subjectFoundOnDay ? addPlacement.hour : noteTargetHour))
    : cell.hour;
  const addDateOk = !noteDate || addPlacement.isSchoolDay;

  const editPlacement = useMemo(() => {
    if (!editingNoteId) return null;
    return resolveTaskPlacement({
      dateIso: editNoteDate,
      subject: editNoteSubject,
      currentDay: editNoteDay,
      currentHour: editNoteHour,
      schoolDays,
      slots,
      hiddenHours,
      availableHours: hours,
    });
  }, [editingNoteId, editNoteDate, editNoteSubject, editNoteDay, editNoteHour, schoolDays, slots, hiddenHours, hours]);

  const handleEditDateChange = (iso) => {
    setEditNoteDate(iso);
    if (!iso) return;
    const next = resolveTaskPlacement({
      dateIso: iso,
      subject: editNoteSubject,
      currentDay: editNoteDay,
      currentHour: editNoteHour,
      schoolDays,
      slots,
      hiddenHours,
      availableHours: hours,
    });
    if (next.day) setEditNoteDay(next.day);
    setEditNoteHour(next.hour);
  };

  const handleEditSubjectChange = (nextSubj) => {
    setEditNoteSubject(nextSubj);
    if (editNoteDate) {
      const next = resolveTaskPlacement({
        dateIso: editNoteDate,
        subject: nextSubj,
        currentDay: editNoteDay,
        currentHour: editNoteHour,
        schoolDays,
        slots,
        hiddenHours,
        availableHours: hours,
      });
      if (next.day) setEditNoteDay(next.day);
      setEditNoteHour(next.hour);
    }
  };

  const handleSelectNoteKind = (k) => {
    setNoteKind(k);
    if (k !== 'note' && !noteDate) {
      const suggested = nextLessonDate({
        subject: cell.subject || '',
        slots,
        hiddenHours,
        schoolDays,
      });
      if (suggested) handleNoteDateChange(suggested);
    }
  };

  const editDateOk = !editNoteDate || !editPlacement || editPlacement.isSchoolDay;

  const addMat = async () => {
    const subj = String(cell.subject || '').trim();
    if (!subj || !matItem.trim()) return;
    await onAddMaterial({
      subject: subj,
      item: matItem.trim(),
      day: matScope === 'slot' ? cell.day : null,
      hour: matScope === 'slot' ? cell.hour : null,
    });
    setMatItem('');
  };

  const startEditMat = (m) => {
    setEditingMatId(m.id);
    setEditMatItem(m.item || '');
    setEditMatScope(m.day ? 'slot' : 'subject');
    setEditMatDay(m.day || cell.day);
    setEditMatHour(m.hour !== null && m.hour !== undefined ? String(m.hour) : '');
  };

  const saveEditMat = async (m) => {
    const subj = String(m?.subject || cell.subject || '').trim();
    if (!subj || !editMatItem.trim() || !onUpdateMaterial || editMatBusy) return;
    setEditMatBusy(true);
    try {
      const payload = buildMaterialPayload({
        subject: subj,
        item: editMatItem,
        scope: editMatScope === 'slot' ? 'slot' : 'all',
        day: editMatDay,
        hour: editMatHour,
      });
      await onUpdateMaterial(m.id, payload);
      setEditingMatId(null);
    } finally {
      setEditMatBusy(false);
    }
  };

  const saveSlot = () => {
    onSave({ day: cell.day, hour: cell.hour, subject, room: slotType === 'free' ? '' : room.trim(), color, slot_type: slotType });
    onClose();
  };

  const deleteSlot = async () => {
    const ok = await confirmDialog(`Eliminare "${cell.subject}" da ${cell.day} ora ${cell.hour}?`, { danger: true, confirmLabel: 'Elimina' });
    if (!ok) return;
    onDelete({ day: cell.day, hour: cell.hour });
    onClose();
  };

  const addNote = async () => {
    if (!noteContent.trim() || !addDateOk) return;
    const newId = await onAddNote({
      day: resolvedAddDay,
      hour: resolvedAddHour,
      content: noteContent.trim(),
      note_date: noteDate || null,
      kind: noteKind,
      subject: cell.subject || null,
    });
    if (newId && notePendingFiles.length > 0 && onUploadAttachments) {
      try {
        await onUploadAttachments(newId, notePendingFiles);
      } catch {
        // Error snackbar handled in parent
      }
    }
    setNoteContent('');
    setNoteDate('');
    setNotePendingFiles([]);
    setNoteTargetHour(cell.hour);
  };

  const startEditNote = (n) => {
    setEditingNoteId(n.id);
    setEditNoteContent(n.content);
    setEditNoteDate(n.note_date || '');
    setEditNoteKind(n.kind || 'note');
    setEditNoteDay(n.day);
    setEditNoteHour(n.hour);
    setEditNoteSubject(getNoteSubject(n, slots));
  };
  const saveEditNote = async () => {
    if (!editNoteContent.trim() || !editDateOk) return;
    await onEditNote(editingNoteId, {
      content: editNoteContent.trim(),
      note_date: editNoteDate || null,
      kind: editNoteKind,
      day: editNoteDay,
      hour: editNoteHour,
      subject: editNoteSubject || null,
    });
    setEditingNoteId(null);
  };

  const addSub = async () => {
    if (!subText.trim() || !subDate) return;
    await onAddSub({ day: cell.day, hour: subHourFrom, hour_to: subHourTo, substitute: subText, sub_date: subDate, note: subNote });
    setSubText(''); setSubNote('');
  };

  const startEditSub = (s) => {
    setEditingSubId(s.id);
    setEditSub({ substitute: s.substitute, hour: s.hour, hour_to: s.hour_to || s.hour, sub_date: s.sub_date, note: s.note || '' });
  };
  const saveEditSub = async () => {
    await onEditSub(editingSubId, editSub);
    setEditingSubId(null);
  };

  useConfirmShortcut(() => {
    if (tab === 'edit' && !isLocked) {
      saveSlot();
    } else if (tab === 'notes') {
      if (editingNoteId) saveEditNote();
      else addNote();
    } else if (tab === 'subs') {
      if (editingSubId) saveEditSub();
      else addSub();
    }
  }, tab === 'edit' || tab === 'notes' || tab === 'subs');

  const tabs = [
    ...(isLocked ? [] : [{ id: 'edit', label: 'Materia', icon: 'edit' }]),
    { id: 'notes', label: `Note e compiti${cellNotes.length ? ` (${cellNotes.length})` : ''}`, icon: 'sticky_note_2' },
    { id: 'materials', label: `Materiale${cellMaterials.length ? ` (${cellMaterials.length})` : ''}`, icon: 'backpack' },
    { id: 'subs', label: `Supplenze${cellSubs.length ? ` (${cellSubs.length})` : ''}`, icon: 'swap_horiz' }
  ];

  return (
    <ModalOverlay onBackdropClick={onClose}>
      <ModalPanel className="modal modal-flush">
        <div className="flex justify-between items-start px-5 pt-5">
          <div>
            <div className="font-mono text-[10.5px] font-semibold text-on-surface-variant tracking-[0.1em] mb-1">
              {cell.day.toUpperCase()} · ORA {cell.hour}{cell.room ? ` · ${cell.room}` : ''}
            </div>
            <h2 className="font-display text-xl font-bold text-on-surface">
              {slotType === 'free' ? 'Ora libera' : cell.subject || 'Cella vuota'}
            </h2>
            {isLocked && <span className="font-mono text-[11px] font-semibold text-warning">BLOCCATO</span>}
          </div>
          <button onClick={onClose} className="btn-icon" aria-label="Chiudi"><Icon name="close" /></button>
        </div>

        {/* Zona centrale: scrolla SOLO se il contenuto non entra nei 88vh
            disponibili (min-height:0 è essenziale perché un figlio flex si
            restringa invece di forzare la modal a crescere all'infinito).
            Con contenuti normali non compare nessuna barra di scorrimento. */}
        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '16px 20px 0' }}>
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={tab}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.17, ease: EASE_OUT }}
            >
          {tab === 'edit' && (
            <div>
              <div style={{ display: 'flex', gap: 6, marginBottom: 'var(--space-200)' }}>
                {[{ v: 'subject', l: 'Materia' }, { v: 'free', l: 'Ora libera' }].map(opt => (
                  <button key={opt.v} onClick={() => setSlotType(opt.v)} className={opt.v === slotType ? 'btn-tonal' : 'btn-ghost'}
                    style={{ flex: 1, padding: 10, fontSize: 13 }}>
                    {opt.l}
                  </button>
                ))}
              </div>

              {slotType === 'subject' && (
                <>
                  <TextField label="Nome materia" placeholder="es. Matematica" value={subject}
                    onChange={e => handleSubjectInputChange(e.target.value)}
                    onKeyDown={e => e.key === 'Enter' && saveSlot()} autoFocus={!isTouchDevice} style={{ marginBottom: 'var(--space-150)' }} />

                  {existingSubjects.length > 0 && (
                    <div style={{ marginBottom: 'var(--space-200)' }}>
                      <label className="label" style={{ marginBottom: 6 }}>Materie già inserite</label>
                      {suggestedSubjects.length > 0 ? (
                        <div data-testid="subject-quick-chips" style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                          {suggestedSubjects.map(item => {
                            const selected = normalizeSubject(subject) === normalizeSubject(item.subject);
                            return (
                              <button
                                key={item.subject}
                                type="button"
                                className={`chip${selected ? ' selected' : ''}`}
                                onClick={() => pickExistingSubject(item)}
                                aria-pressed={selected}
                                style={{
                                  padding: '5px 11px',
                                  fontSize: 12,
                                  borderColor: selected ? item.color : undefined,
                                }}
                              >
                                <span
                                  aria-hidden="true"
                                  style={{
                                    width: 9,
                                    height: 9,
                                    borderRadius: '50%',
                                    background: item.color,
                                    flexShrink: 0,
                                  }}
                                />
                                {item.subject}
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <div style={{ fontSize: 11.5, color: 'var(--text3)' }}>
                          Nuova materia — scegli il colore qui sotto.
                        </div>
                      )}
                    </div>
                  )}

                  <TextField
                    label="Aula / Laboratorio (opzionale)"
                    placeholder="es. Aula 2B, Lab. Informatica"
                    value={room}
                    onChange={e => setRoom(e.target.value)}
                    onKeyDown={e => e.key === 'Enter' && saveSlot()}
                    style={{ marginBottom: existingRooms.length > 0 ? 8 : 'var(--space-200)' }}
                  />

                  {existingRooms.length > 0 && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 'var(--space-200)' }}>
                      {existingRooms.map(r => {
                        const selected = room.trim().toLowerCase() === r.toLowerCase();
                        return (
                          <button
                            key={r}
                            type="button"
                            className={`chip${selected ? ' selected' : ''}`}
                            onClick={() => setRoom(selected ? '' : r)}
                            style={{ padding: '4px 10px', fontSize: 11.5 }}
                          >
                            {r}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  <div className="form-group">
                    <label className="label">Colore</label>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
                      {SUBJECT_COLORS.map(c => (
                        <button key={c} type="button" onClick={() => { setColor(c); setColorTouched(true); }}
                          aria-label={`Colore ${c}`} style={{
                            width: 32, height: 32, borderRadius: 'var(--r-sm)', background: c, padding: 0,
                            border: color === c ? '2px solid var(--text)' : '2px solid transparent',
                          }} />
                      ))}
                    </div>
                  </div>
                  <div style={{
                    background: color, padding: '10px 14px', marginBottom: 'var(--space-200)',
                    borderRadius: 'var(--r-md)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8,
                  }}>
                    <span style={{ fontWeight: 600, fontSize: 14, color: getContrastText(color) }}>{subject || 'Anteprima'}</span>
                    {room.trim() && (
                      <span style={{ fontFamily: 'var(--mono)', fontSize: 11, fontWeight: 600, color: getContrastText(color), opacity: 0.85 }}>
                        {room.trim()}
                      </span>
                    )}
                  </div>
                  {cell.subject && (subjectDayStatus || weeklyRepeats.length > 0) && (
                    <div
                      data-testid="cell-modal-edit-subject-repeat"
                      className="rounded-xl bg-surface-container-low border border-outline-variant/70 px-3.5 py-2.5 mb-3 flex items-center justify-between gap-2.5"
                    >
                      <div className="min-w-0 text-xs text-on-surface-variant">
                        {subjectDayStatus && (
                          <div className="font-semibold text-on-surface flex items-center gap-1.5">
                            <span className="icon text-[15px] text-primary">
                              {subjectDayStatus.status === 'repeated' ? 'repeat' : 'swap_horiz'}
                            </span>
                            <span>
                              {subjectDayStatus.status === 'repeated'
                                ? `Ripetuta da ${subjectDayStatus.isFromToday ? 'oggi' : subjectDayStatus.fromDayName.slice(0, 3)} a ${subjectDayStatus.isToTomorrow ? 'domani' : subjectDayStatus.toDayName.slice(0, 3)}`
                                : subjectDayStatus.status === 'add'
                                  ? `Nuova per ${subjectDayStatus.isToTomorrow ? 'domani' : subjectDayStatus.toDayName.slice(0, 3)} (da aggiungere)`
                                  : `Solo ${subjectDayStatus.isFromToday ? 'oggi' : subjectDayStatus.fromDayName.slice(0, 3)} (da togliere)`}
                            </span>
                          </div>
                        )}
                        {weeklyRepeats.length > 0 && (
                          <div className="font-mono text-[10.5px] mt-0.5 tabular-nums">
                            Ripetuta: {weeklyRepeats.map(p => `${p.fromDay.slice(0, 3)} → ${p.toDay.slice(0, 3)}`).join(', ')}
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => setTab('materials')}
                        className="text-xs font-semibold text-primary hover:underline shrink-0 whitespace-nowrap"
                      >
                        Zaino →
                      </button>
                    </div>
                  )}
                </>
              )}

              {slotType === 'free' && (
                <div style={{
                  background: 'var(--free-container)', borderRadius: 'var(--r-md)',
                  padding: '12px 16px', marginBottom: 'var(--space-200)', color: 'var(--on-free-container)', fontSize: 13
                }}>
                  Mostrata come buco / ora libera nella tabella.
                </div>
              )}

              {cell.subject && (
                <button onClick={deleteSlot} className="btn-danger" style={{ width: '100%', marginBottom: 10 }}>
                  Svuota cella
                </button>
              )}
              <div style={{ display: 'flex', gap: 8 }}>
                <button className="btn-ghost" onClick={onClose} style={{ flex: 1, padding: 12 }}>Annulla</button>
                <button className="btn-primary" onClick={saveSlot} style={{ flex: 2, padding: 12 }}>
                  Salva
                  <ShortcutKbdHint />
                </button>
              </div>
            </div>
          )}

          {tab === 'notes' && (
            <div>
              <div className="flex gap-1.5 p-1 rounded-full bg-surface-container-highest" style={{ marginBottom: 'var(--space-200)' }}>
                {Object.entries(TASK_KINDS).map(([k, v]) => {
                  const active = noteKind === k;
                  return (
                    <button
                      key={k}
                      type="button"
                      onClick={() => handleSelectNoteKind(k)}
                      className={`relative flex-1 px-2.5 py-2 rounded-full text-[13px] font-semibold transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap ${
                        active ? 'text-primary' : 'text-on-surface-variant hover:text-on-surface'
                      }`}
                    >
                      {active && (
                        <SlidingPill
                          layoutId="cell-note-kind-pill"
                          className="absolute inset-0 rounded-full bg-surface-container-lowest shadow-xs"
                        />
                      )}
                      <span className="relative z-10 inline-flex items-center gap-1.5">
                        <Icon name={v.icon} size={16} />
                        <span>{v.label}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
              <div className="form-group">
                <label className="label">{noteKind === 'note' ? 'Nuova nota' : `Nuov${noteKind === 'test' ? 'a' : 'o'} ${TASK_KINDS[noteKind].label.toLowerCase()}`}</label>
                <textarea placeholder={noteKind === 'test' ? 'Cosa c\'è in programma...' : noteKind === 'homework' ? 'Cosa devi fare...' : 'Nota per questa lezione...'} value={noteContent}
                  onChange={e => setNoteContent(e.target.value)} rows={3}
                  style={{ resize: 'vertical' }} autoFocus={!isTouchDevice} />
              </div>
              <div className="form-group">
                <label className="label">{noteKind === 'note' ? 'Data (eliminata il giorno dopo)' : noteKind === 'test' ? 'Data della verifica' : 'Data di consegna'}</label>
                {noteKind !== 'note' && cellUpcomingDates.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
                    {cellUpcomingDates.map(u => {
                      const dt = fromIso(u.iso);
                      const wd = dt.toLocaleDateString('it-IT', { weekday: 'short' }).replace('.', '');
                      const dm = dt.toLocaleDateString('it-IT', { day: 'numeric', month: 'short' }).replace('.', '');
                      const label = u.isTomorrow ? `Domani · ${dm}` : `${wd.charAt(0).toUpperCase() + wd.slice(1)} ${dm}`;
                      return (
                        <button
                          key={u.iso}
                          type="button"
                          onClick={() => handleNoteDateChange(u.iso)}
                          className={`chip${noteDate === u.iso ? ' selected' : ''}`}
                          style={{ padding: '4px 10px', fontSize: 11.5 }}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                )}
                <DatePicker value={noteDate} onChange={handleNoteDateChange} allowClear={noteKind === 'note'} placeholder="Nessuna scadenza" />
                {noteDate && !addDateOk && (
                  <div style={{ fontSize: 12, color: 'var(--error)', marginTop: 6 }}>
                    {addPlacement.day} non è un giorno di scuola: scegli un'altra data.
                  </div>
                )}
                {noteDate && addDateOk && (resolvedAddDay !== cell.day || resolvedAddHour !== cell.hour) && (
                  <div style={{
                    marginTop: 8, padding: '8px 10px', borderRadius: 'var(--r-sm)', fontSize: 12,
                    background: addPlacement.subjectFoundOnDay ? 'var(--secondary-container)' : 'var(--warning-container)',
                    color: addPlacement.subjectFoundOnDay ? 'var(--on-secondary-container)' : 'var(--on-warning-container)',
                  }}>
                    {addPlacement.subjectFoundOnDay ? (
                      <>
                        <div>
                          Data di <strong>{resolvedAddDay}</strong> → salvata automaticamente su <strong>{resolvedAddDay} · {resolvedAddHour}ª ora</strong>
                        </div>
                        {addPlacement.matchingHours.length > 1 && (
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
                            {addPlacement.matchingHours.map(h => (
                              <button key={h} type="button" className={`chip${resolvedAddHour === h ? ' selected' : ''}`}
                                style={{ padding: '2px 8px', fontSize: 11 }} onClick={() => setNoteTargetHour(h)}>
                                {h}ª ora
                              </button>
                            ))}
                          </div>
                        )}
                      </>
                    ) : (
                      <div>
                        <div style={{ marginBottom: 6 }}>
                          Data di <strong>{resolvedAddDay}</strong>{cell.subject ? ` (${cell.subject} non è in orario quel giorno)` : ''} — scegli l'ora:
                        </div>
                        <select value={resolvedAddHour} onChange={e => setNoteTargetHour(Number(e.target.value))}>
                          {hours.map(h => {
                            const s = slots.find(x => x.day === resolvedAddDay && x.hour === h);
                            const what = s?.slot_type === 'free' ? 'ora libera' : s?.subject || 'vuota';
                            return <option key={h} value={h}>{h}ª ora — {what}</option>;
                          })}
                        </select>
                      </div>
                    )}
                  </div>
                )}
              </div>
              <div style={{ marginBottom: 'var(--space-150)' }}>
                <AttachmentsStrip
                  pendingFiles={notePendingFiles}
                  onAddPending={(files) => setNotePendingFiles(prev => [...prev, ...files])}
                  onRemovePending={(idx) => setNotePendingFiles(prev => prev.filter((_, i) => i !== idx))}
                />
              </div>
              <button className="btn-primary" onClick={addNote} disabled={!noteContent.trim() || !addDateOk}
                style={{ width: '100%', marginBottom: 'var(--space-200)', padding: 12 }}>
                {noteKind === 'note' ? 'Aggiungi nota' : `Aggiungi ${TASK_KINDS[noteKind].label.toLowerCase()}`}
                <ShortcutKbdHint />
              </button>

              {(() => {
                const renderCellNoteRow = (n) => (
                  <motion.div
                    key={n.id}
                    layout
                    initial={{ opacity: 0, y: 10, scale: 0.97 }}
                    animate={{ opacity: n.done && isTask(n) ? 0.65 : 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.95, y: -6 }}
                    transition={SPRING_SNAPPY}
                    className="note-card"
                    style={isTask(n) ? {
                      background: `var(--${n.kind}-container)`, color: `var(--on-${n.kind}-container)` } : undefined}
                  >
                    {editingNoteId === n.id ? (
                      <div style={{ width: '100%' }}>
                        <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
                          <select value={editNoteKind} onChange={e => setEditNoteKind(e.target.value)} style={{ flex: 1 }}>
                            {Object.entries(TASK_KINDS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                          </select>
                          {existingSubjects.length > 0 && (
                            <select
                              aria-label="Materia"
                              value={editNoteSubject || ''}
                              onChange={e => handleEditSubjectChange(e.target.value)}
                              style={{ flex: 1 }}
                            >
                              <option value="">Nessuna materia</option>
                              {existingSubjects.map(s => <option key={s.subject} value={s.subject}>{s.subject}</option>)}
                            </select>
                          )}
                        </div>
                        <textarea value={editNoteContent} onChange={e => setEditNoteContent(e.target.value)}
                          rows={2} style={{ resize: 'vertical', marginBottom: 8 }} />
                        <DatePicker value={editNoteDate} onChange={handleEditDateChange} allowClear={editNoteKind === 'note'} placeholder="Nessuna scadenza" />
                        {editNoteDate && !editDateOk && (
                          <div style={{ fontSize: 12, color: 'var(--error)', marginTop: 6 }}>
                            {editPlacement.day} non è un giorno di scuola: scegli un'altra data.
                          </div>
                        )}
                        {editNoteDate && editDateOk && (editNoteDay !== n.day || editNoteHour !== n.hour) && (
                          <div data-testid="edit-auto-move" style={{
                            marginTop: 8, padding: '8px 10px', borderRadius: 'var(--r-sm)', fontSize: 12,
                            background: editPlacement?.subjectFoundOnDay ? 'var(--secondary-container)' : 'var(--warning-container)',
                            color: editPlacement?.subjectFoundOnDay ? 'var(--on-secondary-container)' : 'var(--on-warning-container)',
                          }}>
                            {editPlacement?.subjectFoundOnDay ? (
                              <>
                                <div>
                                  Spostata automaticamente a <strong>{editNoteDay} · {editNoteHour}ª ora</strong>
                                  {editNoteSubject ? ` (${editNoteSubject})` : ''}
                                </div>
                                {editPlacement.matchingHours.length > 1 && (
                                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
                                    {editPlacement.matchingHours.map(h => (
                                      <button key={h} type="button" className={`chip${editNoteHour === h ? ' selected' : ''}`}
                                        style={{ padding: '2px 8px', fontSize: 11 }} onClick={() => setEditNoteHour(h)}>
                                        {h}ª ora
                                      </button>
                                    ))}
                                  </div>
                                )}
                              </>
                            ) : (
                              <div>
                                <div style={{ marginBottom: 6 }}>
                                  Spostata a <strong>{editNoteDay}</strong>{editNoteSubject ? ` (${editNoteSubject} non è in orario quel giorno)` : ''} — scegli l'ora:
                                </div>
                                <select value={editNoteHour} onChange={e => setEditNoteHour(Number(e.target.value))}>
                                  {hours.map(h => {
                                    const s = slots.find(x => x.day === editNoteDay && x.hour === h);
                                    const what = s?.slot_type === 'free' ? 'ora libera' : s?.subject || 'vuota';
                                    return <option key={h} value={h}>{h}ª ora — {what}</option>;
                                  })}
                                </select>
                              </div>
                            )}
                          </div>
                        )}
                        <div style={{ marginTop: 10 }}>
                          <AttachmentsStrip
                            attachments={attachments.filter(a => Number(a.note_id) === Number(n.id))}
                            onPreview={onPreviewAttachment}
                            onUploadFiles={onUploadAttachments ? (files) => onUploadAttachments(n.id, files) : undefined}
                            onDelete={onDeleteAttachment}
                          />
                        </div>
                        <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                          <button className="btn-ghost" onClick={() => setEditingNoteId(null)}
                            style={{ flex: 1, padding: '7px' }}>Annulla</button>
                          <button className="btn-primary" onClick={saveEditNote} disabled={!editNoteContent.trim() || !editDateOk}
                            style={{ flex: 2, padding: '7px' }}>Salva</button>
                        </div>
                      </div>
                    ) : (
                      <div className="note-card-header" style={{ width: '100%', alignItems: 'center' }}>
                        {isTask(n) && (
                          <button className={`task-check${n.done ? ' on' : ''}`} style={{ marginRight: 10 }}
                            title={n.done ? 'Segna come da fare' : 'Segna come fatto'}
                            onClick={() => onToggleTask(n.id, !n.done)}>
                            {n.done && (
                              <CheckPop checked={n.done} className="inline-flex">
                                <span className="icon" style={{ fontSize: 14 }}>check</span>
                              </CheckPop>
                            )}
                          </button>
                        )}
                        <div style={{ flex: 1, minWidth: 0 }}>
                          {isTask(n) && <span className={`kind-tag ${n.kind}`}>{TASK_KINDS[n.kind].short}</span>}
                          <p style={{ textDecoration: isTask(n) && n.done ? 'line-through' : 'none', marginTop: isTask(n) ? 4 : 0, color: 'inherit' }}>{n.content}</p>
                          {n.note_date && <span className="meta">{new Date(n.note_date + 'T00:00:00').toLocaleDateString('it-IT')}</span>}
                          <AttachmentsStrip
                            compact
                            attachments={attachments.filter(a => Number(a.note_id) === Number(n.id))}
                            onPreview={onPreviewAttachment}
                          />
                        </div>
                        <div className="note-card-actions">
                          <button className="btn-edit" onClick={() => startEditNote(n)} title="Modifica">
                            <Icon name="edit" size={16} />
                          </button>
                          <button className="btn-icon" onClick={() => onDeleteNote(n.id)}
                            style={{ color: 'var(--danger)', minWidth: 32, minHeight: 32 }}>
                            <Icon name="delete" size={16} />
                          </button>
                        </div>
                      </div>
                    )}
                  </motion.div>
                );

                if (cellNotes.length === 0) {
                  return <div className="empty-state">Nessuna nota o compito per questa cella.</div>;
                }
                return (
                  <>
                    {activeCellNotes.length === 0 ? (
                      <div className="empty-state" style={{ marginBottom: 8 }}>Nessuna attività da fare.</div>
                    ) : (
                      <AnimatePresence initial={false}>
                        {activeCellNotes.map(renderCellNoteRow)}
                      </AnimatePresence>
                    )}
                    {completedCellNotes.length > 0 && (
                      <div style={{ marginTop: 10 }}>
                        <button
                          type="button"
                          onClick={() => setShowCompletedNotes(v => !v)}
                          className="btn-ghost"
                          style={{ width: '100%', padding: '8px 12px', fontSize: 12, justifyContent: 'space-between' }}
                        >
                          <span>Completati ({completedCellNotes.length})</span>
                          <Icon name={showCompletedNotes ? 'expand_less' : 'expand_more'} size={18} />
                        </button>
                        <AnimatePresence initial={false}>
                          {showCompletedNotes && (
                            <motion.div
                              key="completed-notes"
                              initial={{ opacity: 0, height: 0 }}
                              animate={{ opacity: 1, height: 'auto' }}
                              exit={{ opacity: 0, height: 0 }}
                              transition={{ duration: 0.2, ease: EASE_OUT }}
                              style={{ marginTop: 8, overflow: 'hidden' }}
                            >
                              {completedCellNotes.map(renderCellNoteRow)}
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    )}
                  </>
                );
              })()}
            </div>
          )}

          {tab === 'subs' && (
            <div>
              <TextField label="Supplente / materia alternativa" placeholder="es. Prof. Rossi" value={subText}
                onChange={e => setSubText(e.target.value)} autoFocus={!isTouchDevice} style={{ marginBottom: 'var(--space-150)' }} />
              <div className="form-row">
                <div className="form-group">
                  <label className="label">Ora inizio</label>
                  <select value={subHourFrom} onChange={e => {
                    setSubHourFrom(Number(e.target.value));
                    setSubHourTo(t => Math.max(t, Number(e.target.value)));
                  }}>
                    {hours.map(h => <option key={h} value={h}>{h}ª ora</option>)}
                  </select>
                </div>
                <div className="form-group">
                  <label className="label">Ora fine</label>
                  <select value={subHourTo} onChange={e => setSubHourTo(Number(e.target.value))}>
                    {hours.filter(h => h >= subHourFrom).map(h => <option key={h} value={h}>{h}ª ora</option>)}
                  </select>
                </div>
              </div>
              <div className="form-group">
                <label className="label">Data *</label>
                <DatePicker value={subDate} onChange={setSubDate} />
              </div>
              <TextField label="Nota (opzionale)" placeholder="Dettagli..." value={subNote}
                onChange={e => setSubNote(e.target.value)} style={{ marginBottom: 'var(--space-150)' }} />
              <button className="btn-primary" onClick={addSub} disabled={!subText.trim() || !subDate}
                style={{ width: '100%', marginBottom: 'var(--space-200)', padding: 12 }}>
                Aggiungi supplenza
                <ShortcutKbdHint />
              </button>

              {cellSubs.length === 0
                ? <div className="empty-state">Nessuna supplenza.</div>
                : (
                  <AnimatePresence initial={false}>
                  {cellSubs.map(s => (
                  <motion.div
                    key={s.id}
                    layout
                    initial={{ opacity: 0, y: 10, scale: 0.97 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.95, y: -6 }}
                    transition={SPRING_SNAPPY}
                    className="note-card"
                  >
                    {editingSubId === s.id ? (
                      <div style={{ width: '100%' }}>
                        <div className="form-group">
                          <input value={editSub.substitute}
                            onChange={e => setEditSub(p => ({ ...p, substitute: e.target.value }))} />
                        </div>
                        <div className="form-row">
                          <div className="form-group">
                            <select value={editSub.hour}
                              onChange={e => setEditSub(p => ({ ...p, hour: Number(e.target.value) }))}>
                              {hours.map(h => <option key={h} value={h}>{h}ª ora</option>)}
                            </select>
                          </div>
                          <div className="form-group">
                            <select value={editSub.hour_to}
                              onChange={e => setEditSub(p => ({ ...p, hour_to: Number(e.target.value) }))}>
                              {hours.map(h => <option key={h} value={h}>{h}ª ora</option>)}
                            </select>
                          </div>
                        </div>
                        <div className="form-group">
                          <DatePicker value={editSub.sub_date} onChange={d => setEditSub(p => ({ ...p, sub_date: d }))} />
                        </div>
                        <div className="form-group">
                          <input placeholder="Nota..." value={editSub.note}
                            onChange={e => setEditSub(p => ({ ...p, note: e.target.value }))} />
                        </div>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button className="btn-ghost" onClick={() => setEditingSubId(null)}
                            style={{ flex: 1, padding: '7px' }}>Annulla</button>
                          <button className="btn-primary" onClick={saveEditSub}
                            style={{ flex: 2, padding: '7px' }}>Salva</button>
                        </div>
                      </div>
                    ) : (
                      <div className="note-card-header" style={{ width: '100%' }}>
                        <div style={{ flex: 1 }}>
                          <p style={{ fontWeight: 600 }}>{s.substitute}</p>
                          <span className="meta">
                            {new Date(s.sub_date).toLocaleDateString('it-IT')}
                            {' · '}
                            {s.hour_to && s.hour_to !== s.hour ? `ore ${s.hour}–${s.hour_to}` : `ora ${s.hour}`}
                          </span>
                          {s.note && <p style={{ fontSize: 12, color: 'var(--text2)', marginTop: 2 }}>{s.note}</p>}
                        </div>
                        <div className="note-card-actions">
                          <button className="btn-edit" onClick={() => startEditSub(s)} title="Modifica">
                            <Icon name="edit" size={16} />
                          </button>
                          <button className="btn-icon" onClick={() => onDeleteSub(s.id)}
                            style={{ color: 'var(--danger)', minWidth: 32, minHeight: 32 }}>
                            <Icon name="delete" size={16} />
                          </button>
                        </div>
                      </div>
                    )}
                  </motion.div>
                ))}
                  </AnimatePresence>
                )
              }
            </div>
          )}

          {tab === 'materials' && (
            <div>
              {!cell.subject || slotType === 'free' ? (
                <div className="empty-state">
                  Imposta prima una materia in questa cella per associare il materiale da portare.
                </div>
              ) : (
                <>
                  {(subjectDayStatus || weeklyRepeats.length > 0) && (
                    <div
                      data-testid="cell-modal-subject-repeat"
                      className="mb-4 pb-4 border-b border-outline-variant/70 space-y-2"
                    >
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-on-surface">
                        <span className="icon text-[17px] text-primary">repeat</span>
                        <span>Continuità materia tra giorni</span>
                      </div>

                      {subjectDayStatus && (() => {
                        const subjKey = normalizeSubject(cell.subject);
                        const fromBrief = subjectDayStatus.isFromToday ? 'oggi' : subjectDayStatus.fromDayName.slice(0, 3);
                        const toBrief = subjectDayStatus.isToTomorrow ? 'domani' : subjectDayStatus.toDayName.slice(0, 3);
                        const isRemoved = subjectDiffChecks.removed.includes(subjKey);
                        const isAdded = subjectDiffChecks.added.includes(subjKey);
                        const isConfirmed = subjectDiffChecks.confirmed.includes(subjKey);
                        const checked =
                          subjectDayStatus.status === 'remove'
                            ? isRemoved
                            : subjectDayStatus.status === 'add'
                              ? isAdded
                              : isConfirmed;
                        const bucket =
                          subjectDayStatus.status === 'remove'
                            ? 'removed'
                            : subjectDayStatus.status === 'add'
                              ? 'added'
                              : 'confirmed';

                        return (
                          <button
                            type="button"
                            onClick={() => toggleCellSubjectDiff(bucket)}
                            aria-pressed={checked}
                            data-testid={`cell-subject-diff-toggle-${subjectDayStatus.status}`}
                            className={`w-full min-h-[46px] flex items-center justify-between gap-3 px-3.5 py-2 rounded-xl border text-left transition-colors ${
                              checked
                                ? 'bg-success-container/60 border-success/30 text-on-surface'
                                : subjectDayStatus.status === 'remove'
                                  ? 'bg-error-container/35 hover:bg-error-container/50 border-error/25 text-on-surface'
                                  : 'bg-surface-container-low hover:bg-surface-container border-outline-variant text-on-surface'
                            }`}
                          >
                            <span className="flex items-center gap-2.5 min-w-0 flex-1">
                              <span
                                aria-hidden="true"
                                className={`w-4.5 h-4.5 rounded-md border-2 flex items-center justify-center shrink-0 ${
                                  checked
                                    ? 'bg-success border-success text-on-success'
                                    : subjectDayStatus.status === 'remove'
                                      ? 'border-error/70 text-transparent'
                                      : 'border-primary/70 text-transparent'
                                }`}
                              >
                                {checked && <span className="icon text-[13px]">check</span>}
                              </span>
                              <span className="min-w-0">
                                <span className={`block text-xs sm:text-sm font-semibold ${checked && subjectDayStatus.status !== 'repeated' ? 'line-through opacity-80' : ''}`}>
                                  {subjectDayStatus.status === 'repeated'
                                    ? `Ripetuta da ${fromBrief} a ${toBrief}`
                                    : subjectDayStatus.status === 'add'
                                      ? `Nuova materia per ${toBrief}`
                                      : `Solo ${fromBrief} — non c'è ${toBrief}`}
                                </span>
                                <span className="block font-mono text-[10.5px] text-on-surface-variant tabular-nums">
                                  {subjectDayStatus.status === 'repeated'
                                    ? `${fromBrief} ${subjectDayStatus.entry.fromHours.map(h => `${h}ª`).join(', ')} → ${toBrief} ${subjectDayStatus.entry.toHours.map(h => `${h}ª`).join(', ')}`
                                    : subjectDayStatus.status === 'add'
                                      ? `${toBrief} · ${subjectDayStatus.entry.toHours.map(h => `${h}ª ora`).join(', ')}`
                                      : `${fromBrief} · ${subjectDayStatus.entry.fromHours.map(h => `${h}ª ora`).join(', ')}`}
                                </span>
                              </span>
                            </span>
                            <span className={`text-xs font-semibold shrink-0 whitespace-nowrap ${
                              checked
                                ? 'text-success'
                                : subjectDayStatus.status === 'remove'
                                  ? 'text-error'
                                  : subjectDayStatus.status === 'add'
                                    ? 'text-primary'
                                    : 'text-on-surface-variant'
                            }`}>
                              {subjectDayStatus.status === 'remove'
                                ? (checked ? 'Tolta' : 'Da togliere')
                                : subjectDayStatus.status === 'add'
                                  ? (checked ? 'Nello zaino' : 'Da aggiungere')
                                  : (checked ? 'Confermata' : 'Già dentro')}
                            </span>
                          </button>
                        );
                      })()}

                      {weeklyRepeats.length > 0 && (
                        <div className="text-xs text-on-surface-variant px-1">
                          Giorni consecutivi nella settimana:{' '}
                          <span className="font-mono font-semibold text-on-surface tabular-nums">
                            {weeklyRepeats.map(p => `${p.fromDay.slice(0, 3)} → ${p.toDay.slice(0, 3)}`).join(' · ')}
                          </span>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="form-group">
                    <label className="label" htmlFor="cm-mat-item">Materiale da portare per {cell.subject}</label>
                    <input
                      id="cm-mat-item"
                      placeholder="Nome oggetto o materiale"
                      value={matItem}
                      onChange={e => setMatItem(e.target.value)}
                      onKeyDown={e => e.key === 'Enter' && addMat()}
                    />
                  </div>
                  <div style={{ display: 'flex', gap: 6, marginBottom: 'var(--space-150)' }}>
                    <button
                      type="button"
                      className={matScope === 'subject' ? 'btn-tonal' : 'btn-ghost'}
                      style={{ flex: 1, padding: '8px 10px', fontSize: 12 }}
                      onClick={() => setMatScope('subject')}
                    >
                      Ogni {cell.subject}
                    </button>
                    <button
                      type="button"
                      className={matScope === 'slot' ? 'btn-tonal' : 'btn-ghost'}
                      style={{ flex: 1, padding: '8px 10px', fontSize: 12 }}
                      onClick={() => setMatScope('slot')}
                    >
                      Solo {cell.day} · {cell.hour}ª ora
                    </button>
                  </div>
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={addMat}
                    disabled={!matItem.trim()}
                    style={{ width: '100%', marginBottom: 'var(--space-200)', padding: 12 }}
                  >
                    Aggiungi materiale
                  </button>

                  {cellMaterials.length === 0 ? (
                    <div className="empty-state">Nessun materiale impostato per {cell.subject}.</div>
                  ) : (
                    <AnimatePresence initial={false}>
                    {cellMaterials.map(m => (
                      <motion.div
                        key={m.id}
                        layout
                        initial={{ opacity: 0, y: 10, scale: 0.97 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.95, y: -6 }}
                        transition={SPRING_SNAPPY}
                        className="note-card"
                      >
                        {editingMatId === m.id ? (
                          <div style={{ width: '100%' }}>
                            <div className="form-group">
                              <label className="label" htmlFor={`cm-edit-mat-${m.id}`}>Nome materiale</label>
                              <input
                                id={`cm-edit-mat-${m.id}`}
                                value={editMatItem}
                                onChange={e => setEditMatItem(e.target.value)}
                                onKeyDown={e => e.key === 'Enter' && saveEditMat(m)}
                              />
                            </div>
                            <div style={{ display: 'flex', gap: 6, marginBottom: 'var(--space-150)' }}>
                              <button
                                type="button"
                                className={editMatScope === 'subject' ? 'btn-tonal' : 'btn-ghost'}
                                style={{ flex: 1, padding: '7px 10px', fontSize: 12 }}
                                onClick={() => setEditMatScope('subject')}
                              >
                                Ogni {cell.subject}
                              </button>
                              <button
                                type="button"
                                className={editMatScope === 'slot' ? 'btn-tonal' : 'btn-ghost'}
                                style={{ flex: 1, padding: '7px 10px', fontSize: 12 }}
                                onClick={() => setEditMatScope('slot')}
                              >
                                Giorno / ora
                              </button>
                            </div>
                            {editMatScope === 'slot' && (
                              <div className="form-row">
                                <div className="form-group">
                                  <label className="label" htmlFor={`cm-edit-mat-day-${m.id}`}>Giorno</label>
                                  <select
                                    id={`cm-edit-mat-day-${m.id}`}
                                    value={editMatDay}
                                    onChange={e => setEditMatDay(e.target.value)}
                                  >
                                    {(schoolDays.includes(editMatDay) ? schoolDays : [editMatDay, ...schoolDays].filter(Boolean)).map(d => (
                                      <option key={d} value={d}>{d}</option>
                                    ))}
                                  </select>
                                </div>
                                <div className="form-group">
                                  <label className="label" htmlFor={`cm-edit-mat-hour-${m.id}`}>Ora</label>
                                  <select
                                    id={`cm-edit-mat-hour-${m.id}`}
                                    value={editMatHour}
                                    onChange={e => setEditMatHour(e.target.value)}
                                  >
                                    <option value="">Tutte le ore</option>
                                    {hours.map(h => <option key={h} value={String(h)}>{h}ª ora</option>)}
                                  </select>
                                </div>
                              </div>
                            )}
                            <div style={{ display: 'flex', gap: 6 }}>
                              <button
                                type="button"
                                className="btn-ghost"
                                onClick={() => setEditingMatId(null)}
                                style={{ flex: 1, padding: '7px' }}
                              >
                                Annulla
                              </button>
                              <button
                                type="button"
                                className="btn-primary"
                                onClick={() => saveEditMat(m)}
                                disabled={!editMatItem.trim() || editMatBusy}
                                style={{ flex: 2, padding: '7px' }}
                              >
                                {editMatBusy ? 'Salvataggio...' : 'Salva'}
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="note-card-header" style={{ width: '100%', alignItems: 'center' }}>
                            <div style={{ flex: 1 }}>
                              <p style={{ fontWeight: 600 }}>{m.item}</p>
                              <span className="meta">
                                {formatMaterialScope(m, { prefixAll: `Ogni lezione di ${m.subject}`, prefixSlot: 'Solo ' })}
                              </span>
                            </div>
                            <div className="note-card-actions">
                              <button
                                type="button"
                                className="btn-edit"
                                onClick={() => startEditMat(m)}
                                title={`Modifica ${m.item}`}
                                aria-label={`Modifica ${m.item}`}
                              >
                                <Icon name="edit" size={16} />
                              </button>
                              <button
                                type="button"
                                className="btn-icon"
                                onClick={() => onDeleteMaterial(m.id)}
                                title={`Elimina ${m.item}`}
                                aria-label={`Elimina ${m.item}`}
                                style={{ color: 'var(--danger)', minWidth: 32, minHeight: 32 }}
                              >
                                <Icon name="delete" size={16} />
                              </button>
                            </div>
                          </div>
                        )}
                      </motion.div>
                    ))}
                    </AnimatePresence>
                  )}

                  {subjectDiff && (
                    <div
                      data-testid="cell-modal-backpack-diff"
                      className="mt-4 pt-4 pb-4 border-t border-outline-variant/70 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-on-surface">
                          <span className="icon text-[17px] text-primary">swap_horiz</span>
                          <span>
                            Zaino rispetto a oggi
                            {subjectDiff.toDayName
                              ? ` · per ${subjectDiff.isTomorrow ? 'domani' : subjectDiff.toDayName.toLowerCase()}`
                              : ''}
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-col gap-1.5">
                        {subjectDiff.toRemove.map(entry => {
                          const isRemoved = diffRemovedIds.includes(Number(entry.id));
                          return (
                            <button
                              key={`cm-diff-remove-${entry.id}`}
                              type="button"
                              onClick={() => toggleDiffRemoveItem(entry.id)}
                              aria-pressed={isRemoved}
                              data-testid={`cell-diff-remove-${entry.id}`}
                              className={`w-full min-h-[42px] flex items-center justify-between gap-3 px-3 py-2 rounded-xl border text-left transition-colors ${
                                isRemoved
                                  ? 'bg-surface-container-low/70 border-outline-variant/50 text-on-surface-variant'
                                  : 'bg-error-container/35 hover:bg-error-container/50 border-error/25 text-on-surface'
                              }`}
                            >
                              <span className="flex items-center gap-2.5 min-w-0 flex-1">
                                <span
                                  aria-hidden="true"
                                  className={`w-4.5 h-4.5 rounded-md border-2 flex items-center justify-center shrink-0 ${
                                    isRemoved ? 'bg-success border-success text-on-success' : 'border-error/70 text-transparent'
                                  }`}
                                >
                                  {isRemoved && <span className="icon text-[13px]">check</span>}
                                </span>
                                <span className={`text-xs sm:text-sm font-medium truncate ${isRemoved ? 'line-through opacity-75' : ''}`}>
                                  {entry.item}
                                </span>
                              </span>
                              <span className={`text-xs font-semibold shrink-0 whitespace-nowrap ${isRemoved ? 'text-success' : 'text-error'}`}>
                                {isRemoved ? 'Tolto' : 'Da togliere'}
                              </span>
                            </button>
                          );
                        })}

                        {subjectDiff.toAdd.map(entry => (
                          <button
                            key={`cm-diff-add-${entry.id}`}
                            type="button"
                            onClick={() => onTogglePack?.(entry.id, subjectDiff.toDateIso, !entry.packed)}
                            aria-pressed={entry.packed}
                            data-testid={`cell-diff-add-${entry.id}`}
                            className={`w-full min-h-[42px] flex items-center justify-between gap-3 px-3 py-2 rounded-xl border text-left transition-colors ${
                              entry.packed
                                ? 'bg-success-container text-on-success-container border-success/30'
                                : 'bg-surface-container-low hover:bg-surface-container border-outline-variant text-on-surface'
                            }`}
                          >
                            <span className="flex items-center gap-2.5 min-w-0 flex-1">
                              <span
                                aria-hidden="true"
                                className={`w-4.5 h-4.5 rounded-md border-2 flex items-center justify-center shrink-0 ${
                                  entry.packed ? 'bg-success border-success text-on-success' : 'border-primary/70 text-transparent'
                                }`}
                              >
                                {entry.packed && <span className="icon text-[13px]">check</span>}
                              </span>
                              <span className={`text-xs sm:text-sm font-medium truncate ${entry.packed ? 'line-through opacity-85' : ''}`}>
                                {entry.item}
                              </span>
                            </span>
                            <span className={`text-xs font-semibold shrink-0 whitespace-nowrap ${entry.packed ? 'text-on-success-container' : 'text-primary'}`}>
                              {entry.packed ? 'Nello zaino' : 'Da aggiungere'}
                            </span>
                          </button>
                        ))}

                        {subjectDiff.keep.map(entry => (
                          <button
                            key={`cm-diff-keep-${entry.id}`}
                            type="button"
                            onClick={() => onTogglePack?.(entry.id, subjectDiff.toDateIso, !entry.packed)}
                            aria-pressed={entry.packed}
                            data-testid={`cell-diff-keep-${entry.id}`}
                            className={`w-full min-h-[40px] flex items-center justify-between gap-3 px-3 py-1.5 rounded-xl border text-left transition-colors ${
                              entry.packed
                                ? 'bg-success-container/50 border-success/25 text-on-surface'
                                : 'bg-surface-container-low/60 hover:bg-surface-container border-outline-variant/60 text-on-surface'
                            }`}
                          >
                            <span className="flex items-center gap-2.5 min-w-0 flex-1">
                              <span
                                aria-hidden="true"
                                className={`w-4.5 h-4.5 rounded-md border-2 flex items-center justify-center shrink-0 ${
                                  entry.packed ? 'bg-success border-success text-on-success' : 'border-outline text-transparent'
                                }`}
                              >
                                {entry.packed && <span className="icon text-[13px]">check</span>}
                              </span>
                              <span className="text-xs sm:text-sm font-medium truncate">{entry.item}</span>
                            </span>
                            <span className="text-xs font-medium text-on-surface-variant shrink-0 whitespace-nowrap">
                              {entry.packed ? 'Confermato' : 'Resta nello zaino'}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
            </motion.div>
          </AnimatePresence>
        </div>

        <div style={{ padding: '12px 20px calc(12px + env(safe-area-inset-bottom,0px))', borderTop: '1px solid var(--outline-variant)', flexShrink: 0 }}>
          <div className="bottom-nav" style={{ boxShadow: 'none', background: 'transparent' }}>
            {tabs.map(t => (
              <button key={t.id} className={`bottom-nav-item${tab === t.id ? ' active' : ''}`} onClick={() => setTab(t.id)}>
                <span className="bottom-nav-pill relative" style={tab === t.id ? { background: 'transparent' } : undefined}>
                  {tab === t.id && (
                    <SlidingPill
                      layoutId="cell-modal-nav-pill"
                      className="absolute inset-0 rounded-full bg-primary-container"
                    />
                  )}
                  <span className="relative z-10 inline-flex items-center justify-center">
                    <Icon name={t.icon} size={20} />
                  </span>
                </span>
                <span>{t.label}</span>
              </button>
            ))}
          </div>
        </div>
      </ModalPanel>
    </ModalOverlay>
  );
}

// ─── SettingsPanel ────────────────────────────────────────────────────────────
function SettingsPanel({ onClose, onReset, onExport, onImport, isLocked, onToggleLock,
  theme, onThemeChange, fileRef, hiddenHours, onRestoreHour, avatarColor, onAvatarColorChange,
  shareToken, onCreateShare, onDeleteShare, onLogout,
  vacations, onAddVacation, onEditVacation, onDeleteVacation,
  storageStats = null,
  initialTab = 'general', bellSchedule = [], schoolDays = [], maxHour = 6, onSaveBellSchedule }) {
  const confirmDialog = useConfirm();
  const showSnackbar = useSnackbar();

  const [tab, setTab] = useState(initialTab);
  useEffect(() => {
    if (initialTab) setTab(initialTab);
  }, [initialTab]);
  const [changelog, setChangelog] = useState([]);
  const [clLoading, setClLoading] = useState(false);

  const [accountInfo, setAccountInfo] = useState({
    loading: true,
    email: '',
    googleLinked: false,
    hasPassword: true,
  });
  const [googleClientId, setGoogleClientId] = useState(
    () => String(import.meta.env.VITE_GOOGLE_CLIENT_ID || '').trim()
  );
  const [googleLinkBusy, setGoogleLinkBusy] = useState(false);

  useEffect(() => {
    let active = true;
    api.get('/auth/me')
      .then(res => {
        if (!active) return;
        setAccountInfo({
          loading: false,
          email: res.data?.email || '',
          googleLinked: Boolean(res.data?.googleLinked),
          hasPassword: Boolean(res.data?.hasPassword),
        });
      })
      .catch(() => {
        if (active) setAccountInfo(prev => ({ ...prev, loading: false }));
      });
    resolveGoogleClientId().then(id => {
      if (active && id) setGoogleClientId(id);
    });
    return () => { active = false; };
  }, []);

  const handleLinkGoogleToken = async (accessToken) => {
    setGoogleLinkBusy(true);
    try {
      const res = await api.post('/auth/link-google', { accessToken });
      setAccountInfo(prev => ({
        ...prev,
        googleLinked: Boolean(res.data?.googleLinked),
        hasPassword: Boolean(res.data?.hasPassword ?? prev.hasPassword),
      }));
      showSnackbar('Account Google collegato! Ora puoi entrare con Google.');
    } catch (err) {
      showSnackbar(err?.response?.data?.error || 'Impossibile collegare l\'account Google');
    } finally {
      setGoogleLinkBusy(false);
    }
  };

  const handleUnlinkGoogle = async () => {
    const ok = await confirmDialog(
      'Dopo lo scollegamento potrai comunque accedere con la tua email e password.',
      { title: 'Scollegare account Google?', confirmLabel: 'Scollega' }
    );
    if (!ok) return;
    setGoogleLinkBusy(true);
    try {
      const res = await api.delete('/auth/link-google');
      setAccountInfo(prev => ({
        ...prev,
        googleLinked: Boolean(res.data?.googleLinked),
      }));
      showSnackbar('Account Google scollegato');
    } catch (err) {
      showSnackbar(err?.response?.data?.error || 'Impossibile scollegare Google');
    } finally {
      setGoogleLinkBusy(false);
    }
  };

  const [bellConfigDraft, setBellConfigDraft] = useState(() => normalizeBellScheduleConfig(bellSchedule));
  const [selectedBellDay, setSelectedBellDay] = useState(null); // null = Tutti i giorni
  const [savingBell, setSavingBell] = useState(false);

  useEffect(() => {
    setBellConfigDraft(normalizeBellScheduleConfig(bellSchedule));
  }, [bellSchedule]);

  const hasDayOverride = selectedBellDay
    ? Array.isArray(bellConfigDraft.byDay?.[selectedBellDay]) && bellConfigDraft.byDay[selectedBellDay].length > 0
    : false;

  const activeRawEntries = selectedBellDay
    ? (hasDayOverride ? bellConfigDraft.byDay[selectedBellDay] : bellConfigDraft.default)
    : bellConfigDraft.default;

  const bellDraft = useMemo(
    () => normalizeBellSchedule(activeRawEntries, maxHour),
    [activeRawEntries, maxHour]
  );

  const [presetStart, setPresetStart] = useState(() => bellDraft[0]?.start || '08:00');
  const [presetLessonMin, setPresetLessonMin] = useState(() => {
    const first = bellDraft[0];
    const diff = first ? (parseTimeToMinutes(first.end) - parseTimeToMinutes(first.start)) : 60;
    return [40, 45, 50, 55, 60].includes(diff) ? diff : 60;
  });
  const [presetBreakAfter, setPresetBreakAfter] = useState(() => {
    const br = getBreaksFromSchedule(bellDraft)[0];
    return br ? br.afterHour : 0;
  });
  const [presetBreakMin, setPresetBreakMin] = useState(() => {
    const br = getBreaksFromSchedule(bellDraft)[0];
    return br && [10, 15, 20, 25, 30].includes(br.minutes) ? br.minutes : 15;
  });

  useEffect(() => {
    setPresetStart(bellDraft[0]?.start || '08:00');
    const firstDiff = bellDraft[0] ? (parseTimeToMinutes(bellDraft[0].end) - parseTimeToMinutes(bellDraft[0].start)) : 60;
    setPresetLessonMin([40, 45, 50, 55, 60].includes(firstDiff) ? firstDiff : 60);
    const br = getBreaksFromSchedule(bellDraft)[0];
    setPresetBreakAfter(br ? br.afterHour : 0);
    setPresetBreakMin(br && [10, 15, 20, 25, 30].includes(br.minutes) ? br.minutes : 15);
  }, [selectedBellDay, bellSchedule, maxHour]);

  const bellValidation = useMemo(() => validateBellScheduleConfig(bellConfigDraft), [bellConfigDraft]);

  const setActiveEntries = (nextEntries) => {
    setBellConfigDraft(prev => {
      if (selectedBellDay) {
        return {
          ...prev,
          byDay: { ...prev.byDay, [selectedBellDay]: nextEntries },
        };
      }
      return { ...prev, default: nextEntries };
    });
  };

  const applyBellPreset = () => {
    setActiveEntries(generateBellSchedule({
      firstStart: presetStart,
      lessonMinutes: presetLessonMin,
      hoursCount: maxHour,
      breakAfterHour: presetBreakAfter,
      breakMinutes: presetBreakAfter > 0 ? presetBreakMin : 0,
    }));
  };

  const updateBellRow = (hour, field, val) => {
    const updated = bellDraft.map(row => row.hour === hour ? { ...row, [field]: val } : row);
    setActiveEntries(updated);
  };

  const clearDayOverride = () => {
    if (!selectedBellDay) return;
    setBellConfigDraft(prev => {
      const nextByDay = { ...prev.byDay };
      delete nextByDay[selectedBellDay];
      return { ...prev, byDay: nextByDay };
    });
  };

  const saveBell = async () => {
    if (!bellValidation.valid || !onSaveBellSchedule) return;
    setSavingBell(true);
    try {
      const payload = {
        default: bellConfigDraft.default.length > 0 || Object.keys(bellConfigDraft.byDay).length > 0
          ? bellConfigDraft.default
          : bellDraft,
        byDay: bellConfigDraft.byDay,
      };
      await onSaveBellSchedule(payload);
    } catch (e) {
      showSnackbar(e?.response?.data?.error || 'Errore nel salvataggio degli orari');
    } finally {
      setSavingBell(false);
    }
  };

  const resetBell = async () => {
    const emptyCfg = { default: [], byDay: {} };
    setBellConfigDraft(emptyCfg);
    setSelectedBellDay(null);
    setPresetStart('08:00');
    setPresetLessonMin(60);
    setPresetBreakAfter(0);
    setPresetBreakMin(15);
    if (!onSaveBellSchedule) return;
    setSavingBell(true);
    try {
      await onSaveBellSchedule(emptyCfg);
    } catch {
      showSnackbar('Errore nel ripristino');
    } finally {
      setSavingBell(false);
    }
  };

  const loadChangelog = async () => {
    setClLoading(true);
    try { const r = await api.get('/timetable/changelog'); setChangelog(r.data); }
    catch (_) { }
    finally { setClLoading(false); }
  };

  const shareUrl = shareToken ? `${window.location.origin}/share/${shareToken}` : null;

  const [linkCopied, setLinkCopied] = useState(false);

  const copyShare = () => {
    navigator.clipboard.writeText(shareUrl);
    showSnackbar('Link copiato negli appunti');
    setLinkCopied(true);
    setTimeout(() => setLinkCopied(false), 1800);
  };

  const actionLabel = (action, details) => {
    switch (action) {
      case 'slot_changed': return `${details.day} ora ${details.hour} · "${details.from}" → "${details.to}"`;
      case 'slot_free': return `${details.day} ora ${details.hour} · Ora libera`;
      case 'slot_deleted': return `${details.day} ora ${details.hour} · "${details.subject}" eliminata`;
      case 'slot_swapped': return `Scambiati: ${details.from?.day} ${details.from?.hour} ↔ ${details.to?.day} ${details.to?.hour}`;
      case 'note_added': return `Nota aggiunta · ${details.day} ora ${details.hour}`;
      case 'note_deleted': return `Nota eliminata · ${details.day} ora ${details.hour}`;
      case 'sub_added': return `Supplenza: ${details.substitute} · ${details.day} (${new Date(details.sub_date).toLocaleDateString('it-IT')})`;
      case 'material_added': return `Zaino: "${details.item}" aggiunto per ${details.subject}`;
      case 'material_updated': return `Zaino: "${details.item}" aggiornato per ${details.subject}`;
      case 'material_deleted': return `Zaino: "${details.item}" rimosso da ${details.subject}`;
      case 'bell_schedule_updated': return 'Orari campanella aggiornati';
      case 'timetable_reset': return 'Orario riconfigurato: tutte le materie sono state cancellate';
      default: return action;
    }
  };

  const [editingVac, setEditingVac] = useState(null);
  const [vacFilter, setVacFilter] = useState('upcoming');

  const settingsTabs = [
    { id: 'general', label: 'Generale', icon: 'tune' },
    { id: 'vacations', label: 'Vacanze', icon: 'beach_access' },
    { id: 'share', label: 'Link', icon: 'link' },
    { id: 'hours', label: 'Orari', icon: 'schedule' },
    { id: 'changelog', label: 'Log', icon: 'history' },
  ];

  const deleteVacation = async (vac) => {
    const ok = await confirmDialog(`Eliminare "${vac.name}"?`, { danger: true, confirmLabel: 'Elimina' });
    if (ok) onDeleteVacation(vac.id);
  };

  const reset = async () => {
    const ok = await confirmDialog('Riconfigurare l\'orario cancellerà tutte le materie. L\'azione non è reversibile.',
      { title: 'Riconfigurare orario?', danger: true, confirmLabel: 'Riconfigura' });
    if (ok) onReset();
  };

  const deleteShare = async () => {
    const ok = await confirmDialog('Chiunque abbia il link salvato non potrà più vedere il tuo orario.',
      { title: 'Revocare il link?', danger: true, confirmLabel: 'Revoca' });
    if (ok) onDeleteShare();
  };

  return (
    <ModalOverlay onBackdropClick={onClose}>
      <ModalPanel className="modal modal-flush settings-modal" testId="settings-modal">
        <div className="flex justify-between items-center px-6 pt-3 sm:pt-5 pb-4 border-b border-outline-variant/60 shrink-0">
          <h2 className="font-display text-xl font-bold text-on-surface">Impostazioni</h2>
          <button onClick={onClose} className="btn-icon" aria-label="Chiudi impostazioni"><Icon name="close" /></button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={tab}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.17, ease: EASE_OUT }}
            >
          {tab === 'general' && (
            <div>
              <div style={{
                display: 'flex', alignItems: 'center', gap: 14, padding: '4px 0 var(--space-200)',
              }}>
                <div style={{
                  width: 44, height: 44, borderRadius: '50%', background: avatarColor,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  flexShrink: 0, fontSize: 17, fontWeight: 700, color: 'var(--text)'
                }}>
                  {(localStorage.getItem('username') || '?')[0].toUpperCase()}
                </div>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 12, color: 'var(--text2)', marginBottom: 6 }}>Colore avatar</div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {SUBJECT_COLORS.map(c => (
                      <button key={c} onClick={() => onAvatarColorChange(c)} style={{
                        width: 22, height: 22, borderRadius: '50%', background: c, padding: 0,
                        border: avatarColor === c ? '2px solid var(--text)' : '2px solid transparent'
                      }} />
                    ))}
                  </div>
                </div>
              </div>

              {/* Toggle come intere card cliccabili: colore e icona riflettono lo stato */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--space-150)', marginBottom: 'var(--space-200)' }}>
                <button
                  onClick={() => onThemeChange(theme === 'dark' ? 'light' : 'dark')}
                  className="setting-box"
                  style={{
                    alignItems: 'flex-start', textAlign: 'left', cursor: 'pointer',
                    background: theme === 'dark' ? '#2B2B31' : '#FFE9A0',
                    color: theme === 'dark' ? '#E8E3EC' : '#5C4700',
                  }}>
                  <div className="icon-circle" style={{
                    background: theme === 'dark' ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.08)',
                    color: 'inherit'
                  }}>
                    <Icon name={theme === 'dark' ? 'dark_mode' : 'light_mode'} size={20} filled />
                  </div>
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>Tema {theme === 'dark' ? 'scuro' : 'chiaro'}</div>
                    <div style={{ fontSize: 11, opacity: 0.75 }}>Tocca per cambiare</div>
                  </div>
                </button>
                <button
                  onClick={onToggleLock}
                  className="setting-box"
                  style={{
                    alignItems: 'flex-start', textAlign: 'left', cursor: 'pointer',
                    background: isLocked ? '#FFB4AA' : '#BFEAC0',
                    color: isLocked ? '#410002' : '#0B3D13',
                  }}>
                  <div className="icon-circle" style={{ background: 'rgba(0,0,0,0.08)', color: 'inherit' }}>
                    <Icon name={isLocked ? 'lock' : 'lock_open'} size={20} filled />
                  </div>
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>{isLocked ? 'Bloccato' : 'Sbloccato'}</div>
                    <div style={{ fontSize: 11, opacity: 0.75 }}>Tocca per cambiare</div>
                  </div>
                </button>
              </div>

              <div
                data-testid="settings-google-card"
                className="rounded-2xl bg-surface-container-low border border-outline-variant/60 p-3.5 mb-4"
              >
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <div className="flex items-center gap-2 min-w-0">
                    <Icon name="account_circle" size={18} className="text-primary shrink-0" />
                    <span className="text-[13.5px] font-semibold text-on-surface truncate">
                      Account Google
                    </span>
                  </div>
                  <span
                    data-testid="settings-google-status"
                    className={`font-mono text-[10px] font-bold tracking-[0.06em] uppercase px-2 py-0.5 rounded-full shrink-0 ${
                      accountInfo.loading
                        ? 'bg-surface-container text-on-surface-variant'
                        : accountInfo.googleLinked
                          ? 'bg-tertiary-container text-on-tertiary-container'
                          : 'bg-surface-container text-on-surface-variant'
                    }`}
                  >
                    {accountInfo.loading ? '...' : accountInfo.googleLinked ? 'Collegato' : 'Non collegato'}
                  </span>
                </div>

                {accountInfo.email && (
                  <div className="text-[11.5px] font-mono text-on-surface-variant mb-2 truncate">
                    {accountInfo.email}
                  </div>
                )}

                {accountInfo.googleLinked ? (
                  <div className="flex flex-col gap-2">
                    <p className="text-[12px] text-on-surface-variant leading-snug">
                      {accountInfo.hasPassword
                        ? 'Puoi accedere sia con Google che con email e password.'
                        : 'Questo account usa Google come metodo di accesso principale.'}
                    </p>
                    {accountInfo.hasPassword && (
                      <button
                        type="button"
                        disabled={googleLinkBusy}
                        onClick={handleUnlinkGoogle}
                        className="btn-ghost text-xs justify-start self-start px-3 py-1.5"
                      >
                        <Icon name="link_off" size={15} />
                        <span>{googleLinkBusy ? 'Attendere...' : 'Scollega Google'}</span>
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-col gap-2.5">
                    <p className="text-[12px] text-on-surface-variant leading-snug">
                      Collega il tuo account Google per entrare con un clic senza ricordare la password.
                    </p>
                    <GoogleSignInButton
                      testId="settings-link-google-btn"
                      label="Collega account Google"
                      clientId={googleClientId}
                      disabled={accountInfo.loading || googleLinkBusy}
                      onToken={handleLinkGoogleToken}
                      onError={(msg) => showSnackbar(msg)}
                      className="min-h-[42px] text-[13.5px]"
                    />
                  </div>
                )}
              </div>

              {(() => {
                const used = Number(storageStats?.totalBytes || 0);
                const limit = Number(storageStats?.limitBytes || STORAGE_LIMIT_BYTES);
                const warn = Number(storageStats?.warningBytes || STORAGE_WARNING_BYTES);
                const retention = Number(storageStats?.retentionDays || RETENTION_DAYS);
                const pct = Math.min(100, Math.round((used / limit) * 1000) / 10);
                const isLimit = Boolean(storageStats?.isLimitReached || used >= limit);
                const isWarn = Boolean(storageStats?.isWarning || used >= warn);
                return (
                  <div
                    data-testid="settings-storage-card"
                    className={`rounded-2xl border p-3.5 mb-4 ${
                      isLimit
                        ? 'bg-error-container/25 border-error/50'
                        : isWarn
                          ? 'bg-warning/10 border-warning/50'
                          : 'bg-surface-container-low border-outline-variant'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <span className="font-mono text-[10.5px] font-bold tracking-[0.08em] uppercase text-on-surface-variant">
                        Spazio allegati (R2)
                      </span>
                      <span className={`font-mono text-[11px] font-bold tabular-nums ${
                        isLimit ? 'text-error' : isWarn ? 'text-warning' : 'text-on-surface'
                      }`}>
                        {formatStorageGB(used)} / {formatStorageGB(limit)}
                      </span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-surface-container-highest overflow-hidden mb-2">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          isLimit ? 'bg-error' : isWarn ? 'bg-warning' : 'bg-primary'
                        }`}
                        style={{ width: `${Math.max(used > 0 ? 1.5 : 0, pct)}%` }}
                      />
                    </div>
                    <div className="text-[11.5px] text-on-surface-variant leading-snug">
                      I compiti completati e i relativi allegati vengono cancellati automaticamente dopo <strong>{retention} giorni</strong> dal completamento (quelli ancora da fare restano salvati). Avviso a 8 GB, blocco a 10 GB.
                    </div>
                    {isWarn && (
                      <div className={`mt-2 text-[11.5px] font-semibold ${isLimit ? 'text-error' : 'text-warning'}`}>
                        {isLimit
                          ? 'Limite di 10 GB raggiunto: nuovi caricamenti bloccati. Elimina qualche allegato o attendi la pulizia automatica.'
                          : 'Attenzione: hai superato gli 8 GB di spazio. Elimina gli allegati non più utili per restare gratuito.'}
                      </div>
                    )}
                  </div>
                );
              })()}

              <ConfirmShortcutCard />

              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <button onClick={onExport} className="btn-ghost" style={{ justifyContent: 'flex-start', display: 'flex', alignItems: 'center', gap: 10, padding: 12 }}>
                  <Icon name="download" size={18} /> Esporta dati (.json)
                </button>
                <button onClick={() => fileRef.current?.click()} className="btn-ghost" style={{ justifyContent: 'flex-start', display: 'flex', alignItems: 'center', gap: 10, padding: 12 }}>
                  <Icon name="upload_file" size={18} /> Importa dati (.json)
                </button>
                <input ref={fileRef} type="file" accept=".json" style={{ display: 'none' }} onChange={onImport} />
                <button onClick={reset} className="btn-danger" style={{ justifyContent: 'flex-start', display: 'flex', alignItems: 'center', gap: 10 }}>
                  <Icon name="restart_alt" size={18} /> Riconfigura orario
                </button>
                <button onClick={onLogout} className="btn-ghost" style={{ justifyContent: 'flex-start', display: 'flex', alignItems: 'center', gap: 10, padding: 12, color: 'var(--text2)' }}>
                  <Icon name="logout" size={18} /> Esci dall'account
                </button>
              </div>
            </div>
          )}

          {tab === 'share' && (
            <div>
              <p style={{ fontSize: 13, color: 'var(--text2)', marginBottom: 'var(--space-200)', lineHeight: 1.6 }}>
                Link sola lettura — chiunque ce l'abbia può vedere il tuo orario senza account.
              </p>
              <AnimatePresence mode="wait" initial={false}>
                {!shareToken ? (
                  <motion.div
                    key="share-empty"
                    initial={{ opacity: 0, scale: 0.97 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.96 }}
                    transition={{ duration: 0.16, ease: EASE_OUT }}
                  >
                    <button className="btn-primary" onClick={onCreateShare} style={{ width: '100%', padding: 12 }}>
                      Genera link
                    </button>
                  </motion.div>
                ) : (
                  <motion.div
                    key="share-ready"
                    initial={{ opacity: 0, y: 12, scale: 0.95 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -6, scale: 0.96 }}
                    transition={SPRING_SNAPPY}
                  >
                    <div style={{
                      background: 'var(--surface-container-low)',
                      borderRadius: 'var(--r-md)', padding: '10px 12px', marginBottom: 10,
                      fontFamily: 'var(--mono)', fontSize: 11, wordBreak: 'break-all', color: 'var(--text2)',
                      border: '1px solid var(--primary)',
                    }}>
                      {shareUrl}
                    </div>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <motion.button
                        whileTap={{ scale: 0.97 }}
                        className="btn-primary"
                        onClick={copyShare}
                        style={{ flex: 2, padding: 12, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}
                      >
                        <CheckPop checked={linkCopied} className="inline-flex items-center gap-2">
                          <Icon name={linkCopied ? 'check' : 'content_copy'} size={16} />
                          <span>{linkCopied ? 'Copiato!' : 'Copia link'}</span>
                        </CheckPop>
                      </motion.button>
                      <button className="btn-danger" onClick={deleteShare} style={{ flex: 1, padding: 12 }}>Revoca</button>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}

          {tab === 'hours' && (
            <div>
              <div style={{
                background: 'var(--surface-container-low)',
                borderRadius: 'var(--r-lg)',
                padding: 14,
                marginBottom: 16,
              }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)', marginBottom: 4 }}>
                  Campanella e intervallo
                </div>
                <p style={{ fontSize: 12, color: 'var(--text2)', marginBottom: 10, lineHeight: 1.45 }}>
                  Imposta l'orario base o scegli un giorno specifico se fai ricreazione a un'ora diversa.
                </p>

                {schoolDays.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
                    <button
                      type="button"
                      className={`chip${selectedBellDay === null ? ' selected' : ''}`}
                      onClick={() => setSelectedBellDay(null)}
                      aria-pressed={selectedBellDay === null}
                      style={{ padding: '5px 11px', fontSize: 11.5 }}
                    >
                      Tutti i giorni
                    </button>
                    {schoolDays.map(d => {
                      const customized = Array.isArray(bellConfigDraft.byDay?.[d]) && bellConfigDraft.byDay[d].length > 0;
                      const active = selectedBellDay === d;
                      return (
                        <button
                          key={d}
                          type="button"
                          className={`chip${active ? ' selected' : ''}`}
                          onClick={() => setSelectedBellDay(d)}
                          aria-label={`Orario ${d}`}
                          aria-pressed={active}
                          style={{ padding: '5px 10px', fontSize: 11.5 }}
                        >
                          {d.slice(0, 3)}
                          {customized && (
                            <span aria-hidden="true" style={{
                              width: 6, height: 6, borderRadius: '50%',
                              background: active ? 'var(--primary)' : 'var(--tertiary)',
                              display: 'inline-block',
                            }} />
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}

                {selectedBellDay && (
                  <div style={{
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
                    padding: '7px 10px', borderRadius: 'var(--r-md)', marginBottom: 10,
                    background: hasDayOverride ? 'var(--tertiary-container)' : 'var(--surface-container)',
                    color: hasDayOverride ? 'var(--on-tertiary-container)' : 'var(--text2)',
                    fontSize: 11.5,
                  }}>
                    <span>
                      {hasDayOverride
                        ? `Orario personalizzato per ${selectedBellDay}`
                        : `Eredita da "Tutti i giorni"`}
                    </span>
                    {hasDayOverride && (
                      <button
                        type="button"
                        onClick={clearDayOverride}
                        style={{
                          background: 'none', border: 'none', color: 'inherit', fontWeight: 700,
                          fontSize: 11, padding: '2px 6px', textDecoration: 'underline',
                        }}
                      >
                        Usa orario base
                      </button>
                    )}
                  </div>
                )}

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 10 }}>
                  <div>
                    <label htmlFor="bell-first-start" className="label">Inizio 1ª ora</label>
                    <input
                      id="bell-first-start"
                      type="time"
                      value={presetStart}
                      onChange={e => setPresetStart(e.target.value)}
                    />
                  </div>
                  <div>
                    <label htmlFor="bell-lesson-min" className="label">Durata modulo</label>
                    <select
                      id="bell-lesson-min"
                      value={presetLessonMin}
                      onChange={e => setPresetLessonMin(Number(e.target.value))}
                    >
                      {[40, 45, 50, 55, 60].map(m => (
                        <option key={m} value={m}>{m} min</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 12 }}>
                  <div>
                    <label htmlFor="bell-break-after" className="label">Intervallo</label>
                    <select
                      id="bell-break-after"
                      value={presetBreakAfter}
                      onChange={e => setPresetBreakAfter(Number(e.target.value))}
                    >
                      <option value={0}>Nessuno</option>
                      {Array.from({ length: Math.max(0, maxHour - 1) }, (_, i) => i + 1).map(h => (
                        <option key={h} value={h}>Dopo {h}ª ora</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="bell-break-min" className="label">Durata pausa</label>
                    <select
                      id="bell-break-min"
                      value={presetBreakMin}
                      disabled={presetBreakAfter === 0}
                      onChange={e => setPresetBreakMin(Number(e.target.value))}
                      style={{ opacity: presetBreakAfter === 0 ? 0.5 : 1 }}
                    >
                      {[10, 15, 20, 25, 30].map(m => (
                        <option key={m} value={m}>{m} min</option>
                      ))}
                    </select>
                  </div>
                </div>

                <button
                  type="button"
                  className="btn-tonal"
                  onClick={applyBellPreset}
                  style={{ width: '100%', padding: '9px 14px', fontSize: 13, fontWeight: 600 }}
                >
                  Applica schema
                </button>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 12 }}>
                {bellDraft.map((entry, idx) => {
                  const sMin = parseTimeToMinutes(entry.start);
                  const eMin = parseTimeToMinutes(entry.end);
                  const dur = sMin !== null && eMin !== null && eMin > sMin ? eMin - sMin : null;
                  const next = bellDraft[idx + 1];
                  const nextStartMin = next ? parseTimeToMinutes(next.start) : null;
                  const gap = next && eMin !== null && nextStartMin !== null ? nextStartMin - eMin : 0;

                  return (
                    <Fragment key={entry.hour}>
                      <div style={{
                        display: 'grid',
                        gridTemplateColumns: '44px 1fr auto 1fr 44px',
                        alignItems: 'center',
                        gap: 6,
                        padding: '8px 10px',
                        background: 'var(--surface-container-low)',
                        borderRadius: 'var(--r-md)',
                      }}>
                        <span style={{ fontFamily: 'var(--mono)', fontSize: 12, fontWeight: 700, color: 'var(--text)' }}>
                          {entry.hour}ª
                        </span>
                        <input
                          type="time"
                          aria-label={`Inizio ${entry.hour}ª ora`}
                          value={entry.start}
                          onChange={e => updateBellRow(entry.hour, 'start', e.target.value)}
                        />
                        <span style={{ fontFamily: 'var(--mono)', fontSize: 11, color: 'var(--text3)' }}>→</span>
                        <input
                          type="time"
                          aria-label={`Fine ${entry.hour}ª ora`}
                          value={entry.end}
                          onChange={e => updateBellRow(entry.hour, 'end', e.target.value)}
                        />
                        <span style={{
                          fontFamily: 'var(--mono)', fontSize: 10, textAlign: 'right',
                          color: dur ? 'var(--text3)' : 'var(--danger)', fontWeight: 600,
                        }}>
                          {dur ? `${dur}'` : 'Err'}
                        </span>
                      </div>
                      {gap >= 5 && (
                        <div style={{
                          display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
                          padding: '5px 10px', borderRadius: 'var(--r-full)',
                          background: 'var(--tertiary-container)', color: 'var(--on-tertiary-container)',
                          fontFamily: 'var(--mono)', fontSize: 10, fontWeight: 600, letterSpacing: '0.04em',
                        }}>
                          ☕ Intervallo · {gap} min ({entry.end} – {next.start})
                        </div>
                      )}
                    </Fragment>
                  );
                })}
              </div>

              {!bellValidation.valid && (
                <div style={{
                  padding: '9px 12px', borderRadius: 'var(--r-md)', marginBottom: 12,
                  background: 'var(--error-container)', color: 'var(--on-error-container)',
                  fontSize: 12, fontWeight: 500,
                }}>
                  {bellValidation.error}
                </div>
              )}

              <div style={{ display: 'flex', gap: 8, marginBottom: 20 }}>
                <button
                  type="button"
                  className="btn-primary"
                  disabled={!bellValidation.valid || savingBell}
                  onClick={saveBell}
                  style={{ flex: 2, padding: '10px 14px' }}
                >
                  {savingBell ? 'Salvataggio...' : 'Salva orari'}
                </button>
                <button
                  type="button"
                  className="btn-ghost"
                  disabled={savingBell}
                  onClick={resetBell}
                  style={{ flex: 1, padding: '10px 10px', fontSize: 12 }}
                >
                  Ripristina standard
                </button>
              </div>

              <div style={{ borderTop: '1px solid var(--outline-variant)', paddingTop: 16 }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)', marginBottom: 6 }}>
                  Ore nascoste dalla tabella
                </div>
                {hiddenHours.length === 0 ? (
                  <div className="empty-state" style={{ padding: '14px 12px' }}>
                    Nessuna ora nascosta.<br />Hover sul numero ora → clicca ×
                  </div>
                ) : (
                  hiddenHours.sort((a, b) => a - b).map(h => (
                    <div key={h} style={{
                      display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                      padding: '10px 12px', background: 'var(--surface-container-low)', borderRadius: 'var(--r-md)', marginBottom: 6
                    }}>
                      <span style={{ fontFamily: 'var(--mono)', fontSize: 14 }}>{h}ª ora</span>
                      <button className="btn-ghost" onClick={() => onRestoreHour(h)}
                        style={{ padding: '5px 14px', fontSize: 13 }}>Ripristina</button>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {tab === 'vacations' && (
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 'var(--space-200)' }}>
                <p style={{ fontSize: 13, color: 'var(--text2)' }}>
                  Periodi visibili nella griglia settimanale.
                </p>
                <button className="btn-tonal" onClick={() => setEditingVac('new')}
                  style={{ padding: '8px 14px', fontSize: 13, flexShrink: 0 }}>
                  + Aggiungi
                </button>
              </div>

              <div style={{ display: 'flex', gap: 6, marginBottom: 'var(--space-150)' }}>
                {[['upcoming', 'Prossime'], ['all', 'Tutte']].map(([v, l]) => (
                  <button key={v} onClick={() => setVacFilter(v)} className={`chip${vacFilter === v ? ' selected' : ''}`}>
                    {l}
                  </button>
                ))}
              </div>

              {(() => {
                const today = todayIso();
                const filtered = vacFilter === 'upcoming'
                  ? vacations.filter(v => v.end_date >= today)
                  : vacations;
                const sorted = [...filtered].sort((a, b) => a.start_date.localeCompare(b.start_date));

                if (sorted.length === 0) return (
                  <div className="empty-state">
                    {vacFilter === 'upcoming' ? 'Nessuna vacanza in arrivo.' : 'Nessuna vacanza salvata.'}
                    <br />
                    <button onClick={() => setEditingVac('new')}
                      style={{
                        marginTop: 8, background: 'none', border: 'none', color: 'var(--primary)',
                        cursor: 'pointer', fontSize: 13, fontFamily: 'var(--font)'
                      }}>
                      + Aggiungi la prima
                    </button>
                  </div>
                );

                return sorted.map(vac => {
                  const isPast = vac.end_date < today;
                  const isActive = vac.start_date <= today && vac.end_date >= today;
                  const nights = Math.round((new Date(vac.end_date) - new Date(vac.start_date)) / 86400000) + 1;
                  return (
                    <div key={vac.id} style={{
                      background: `color-mix(in srgb, ${vac.color} 12%, var(--surface-container-lowest))`,
                      borderRadius: 'var(--r-md)',
                      padding: '12px 14px', marginBottom: 8,
                      opacity: isPast ? 0.55 : 1,
                    }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                        <div style={{ flex: 1 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                            <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--text)' }}>{vac.name}</span>
                            {isActive && (
                              <span style={{
                                fontFamily: 'var(--mono)', fontSize: 9, fontWeight: 700,
                                background: vac.color, color: 'var(--surface)', borderRadius: 'var(--r-xs)',
                                padding: '1px 5px'
                              }}>IN CORSO</span>
                            )}
                            {isPast && (
                              <span style={{
                                fontFamily: 'var(--mono)', fontSize: 9, color: 'var(--text3)',
                                background: 'var(--surface-container-high)', borderRadius: 'var(--r-xs)', padding: '1px 5px'
                              }}>PASSATA</span>
                            )}
                          </div>
                          <div style={{ fontFamily: 'var(--mono)', fontSize: 11, color: 'var(--text3)' }}>
                            {new Date(vac.start_date).toLocaleDateString('it-IT', { day: '2-digit', month: 'short' })}
                            {' → '}
                            {new Date(vac.end_date).toLocaleDateString('it-IT', { day: '2-digit', month: 'short', year: 'numeric' })}
                            {' · '}
                            {nights} {nights === 1 ? 'giorno' : 'giorni'}
                          </div>
                        </div>
                        <div style={{ display: 'flex', gap: 4 }}>
                          <button className="btn-edit" onClick={() => setEditingVac(vac)} title="Modifica">
                            <Icon name="edit" size={16} />
                          </button>
                          <button className="btn-icon" onClick={() => deleteVacation(vac)}
                            style={{ color: 'var(--danger)', minWidth: 32, minHeight: 32 }}>
                            <Icon name="delete" size={16} />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                });
              })()}

              <AnimatePresence>
                {editingVac && (
                  <VacationModal
                    key={editingVac === 'new' ? 'vac-new' : `vac-${editingVac.id}`}
                    existing={editingVac === 'new' ? null : editingVac}
                    onClose={() => setEditingVac(null)}
                    onSave={async (data) => {
                      if (editingVac === 'new') await onAddVacation(data);
                      else await onEditVacation(editingVac.id, data);
                      setEditingVac(null);
                    }}
                  />
                )}
              </AnimatePresence>
            </div>
          )}

          {tab === 'changelog' && (
            <div>
              {clLoading ? (
                <div style={{ display: 'flex', justifyContent: 'center', padding: 24 }}><LoadingIndicator size={28} /></div>
              ) : changelog.length === 0 ? (
                <div className="empty-state">Nessuna modifica registrata.</div>
              ) : (
                <div>
                  {changelog.map(entry => (
                    <div key={entry.id} style={{
                      padding: '10px 0', borderBottom: '1px solid var(--border)',
                      display: 'flex', gap: 12, alignItems: 'flex-start'
                    }}>
                      <span style={{
                        fontFamily: 'var(--mono)', fontSize: 10, color: 'var(--text3)',
                        flexShrink: 0, marginTop: 2
                      }}>
                        {new Date(entry.created_at).toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit' })}
                      </span>
                      <span style={{ fontSize: 12, color: 'var(--text)', lineHeight: 1.5 }}>
                        {actionLabel(entry.action, entry.details || {})}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
            </motion.div>
          </AnimatePresence>
        </div>

        <div className="px-4 pt-2.5 pb-[calc(10px+env(safe-area-inset-bottom,0px))] border-t border-outline-variant/60 shrink-0">
          <div className="bottom-nav" style={{ boxShadow: 'none', background: 'transparent' }}>
            {settingsTabs.map(t => (
              <button key={t.id} className={`bottom-nav-item${tab === t.id ? ' active' : ''}`}
                onClick={() => { setTab(t.id); if (t.id === 'changelog') loadChangelog(); }}>
                <span className="bottom-nav-pill relative" style={tab === t.id ? { background: 'transparent' } : undefined}>
                  {tab === t.id && (
                    <SlidingPill
                      layoutId="settings-modal-nav-pill"
                      className="absolute inset-0 rounded-full bg-primary-container"
                    />
                  )}
                  <span className="relative z-10 inline-flex items-center justify-center">
                    <Icon name={t.icon} size={20} />
                  </span>
                </span>
                <span>{t.label}</span>
              </button>
            ))}
          </div>
        </div>
      </ModalPanel>
    </ModalOverlay>
  );
}

// ─── Main ─────────────────────────────────────────────────────────────────────
export default function TimetablePage({
  user,
  initialData = null,
  initialDataFresh = false,
  onLogout,
  theme,
  onThemeChange,
  isOnline,
}) {
  const showSnackbar = useSnackbar();
  const confirmDialog = useConfirm();

  const [settings, setSettings] = useState(() => initialData?.settings || null);
  const [slots, setSlots] = useState(() => initialData?.slots || []);
  const [notes, setNotes] = useState(() => initialData?.notes || []);
  const [attachments, setAttachments] = useState(() => initialData?.attachments || []);
  const [storageStats, setStorageStats] = useState(() => initialData?.storageStats || null);
  const [previewAttachment, setPreviewAttachment] = useState(null);
  const [substitutions, setSubstitutions] = useState(() => initialData?.substitutions || []);
  const [selectedCell, setSelectedCell] = useState(null);
  const [modalInitialTab, setModalInitialTab] = useState(null);
  const [modalInitialEditNoteId, setModalInitialEditNoteId] = useState(null);
  const [loading, setLoading] = useState(() => !initialData?.settings);
  const [isLocked, setIsLocked] = useState(() => Boolean(initialData?.settings?.locked));
  const [hiddenHours, setHiddenHours] = useState(() => initialData?.settings?.hiddenHours || []);
  const [avatarColor, setAvatarColor] = useState(() => initialData?.settings?.avatarColor || SUBJECT_COLORS[0]);
  const [shareToken, setShareToken] = useState(() => initialData?.shareToken || null);
  const [vacations, setVacations] = useState(() => initialData?.vacations || []);
  const [materials, setMaterials] = useState(() => initialData?.materials || []);
  const [packedItems, setPackedItems] = useState(() => initialData?.packedItems || []);
  const [grades, setGrades] = useState(() => initialData?.grades || []);
  const [absences, setAbsences] = useState(() => initialData?.absences || []);
  const [showAssistant, setShowAssistant] = useState(false);
  const [assistantMode, setAssistantMode] = useState('modal');
  const openAssistantModal = useCallback(() => {
    setAssistantMode('modal');
    setShowAssistant(true);
  }, []);
  const [showQuickSearch, setShowQuickSearch] = useState(false);
  const [showQuickGrade, setShowQuickGrade] = useState(false);
  const [quickGradeDraft, setQuickGradeDraft] = useState(null);
  const [scheduleChangeModal, setScheduleChangeModal] = useState(null);
  const [nowTick, setNowTick] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNowTick(new Date()), 30000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowQuickSearch(prev => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
  const [weekOffset, setWeekOffset] = useState(0);
  const [weekDir, setWeekDir] = useState(1);
  const shiftWeek = useCallback((delta) => {
    setWeekDir(delta >= 0 ? 1 : -1);
    setWeekOffset(w => w + delta);
  }, []);
  const goToCurrentWeek = useCallback(() => {
    setWeekDir(weekOffset > 0 ? -1 : 1);
    setWeekOffset(0);
  }, [weekOffset]);
  const weekBounds = useMemo(() => getWeekBounds(weekOffset), [weekOffset]);
  const weekDates = weekBounds.datesByDay;
  const getVacationForDay = useCallback((dayName) => {
    const date = weekDates[dayName];
    if (!date) return null;
    return vacations.find(v => date >= v.start_date && date <= v.end_date) || null;
  }, [vacations, weekDates]);
  const [showSettings, setShowSettings] = useState(false);
  const [settingsTab, setSettingsTab] = useState('general');
  // Schermi piccoli: 05:00–14:00 apre "Oggi", il resto della giornata "Domani".
  // Su schermi grandi si parte dall'orario settimanale.
  const initialStoredViewRef = useRef(readStoredTab(LAST_MAIN_VIEW_KEY, VALID_MAIN_VIEWS));
  const [view, setView] = useState(() => initialStoredViewRef.current || (isSmallScreen() ? autoDayView() : 'week'));
  const userPickedView = useRef(Boolean(initialStoredViewRef.current));
  const chooseView = (v) => {
    userPickedView.current = true;
    writeStoredTab(LAST_MAIN_VIEW_KEY, v, VALID_MAIN_VIEWS);
    setView(v);
  };
  useEffect(() => {
    writeStoredTab(LAST_MAIN_VIEW_KEY, view, VALID_MAIN_VIEWS);
  }, [view]);
  useEffect(() => {
    // Se l'utente non ha scelto a mano, la vista segue l'orario (cambio alle 05:00 e alle 14:00).
    const t = setInterval(() => {
      if (userPickedView.current || !isSmallScreen()) return;
      setView(v => (v === 'today' || v === 'tomorrow') ? autoDayView() : v);
    }, 60000);
    return () => clearInterval(t);
  }, []);
  const [dragFrom, setDragFrom] = useState(null);
  const [dragOver, setDragOver] = useState(null);
  const [timetableHidden, setTimetableHidden] = useState(
    () => localStorage.getItem('timetable_hidden') === '1'
  );
  const [extraHours, setExtraHours] = useState(
    () => parseInt(localStorage.getItem('extra_hours') || '0')
  );
  const [fabOpen, setFabOpen] = useState(false);
  const [details, setDetails] = useState(null); // { day, hour, iso } vista ingrandita
  const [quickAdd, setQuickAdd] = useState(null); // null | 'note' | 'homework' | 'test' | { kind, subject }
  const [quickEditTask, setQuickEditTask] = useState(null);
  const fileInputRef = useRef(null);

  const mutationVersionRef = useRef(0);
  const hasSettingsRef = useRef(Boolean(initialData?.settings));
  const markMutated = useCallback(() => {
    mutationVersionRef.current += 1;
  }, []);

  const applyBundle = useCallback((data) => {
    if (!isValidTimetableBundle(data)) return;
    const s = data.settings;
    hasSettingsRef.current = true;
    setSettings(s);
    setIsLocked(Boolean(s.locked));
    setHiddenHours(s.hiddenHours || []);
    setAvatarColor(s.avatarColor || SUBJECT_COLORS[0]);
    setSlots(data.slots || []);
    setNotes(data.notes || []);
    setAttachments(data.attachments || []);
    if (data.storageStats !== undefined) setStorageStats(data.storageStats || null);
    setSubstitutions(data.substitutions || []);
    setVacations(data.vacations || []);
    setMaterials(data.materials || []);
    setPackedItems(data.packedItems || []);
    setGrades(data.grades || []);
    setAbsences(data.absences || []);
    if (data.shareToken !== undefined) setShareToken(data.shareToken || null);
  }, []);

  const load = useCallback(async ({ silent = false, retry = 0 } = {}) => {
    if (!silent) setLoading(true);
    const startVersion = mutationVersionRef.current;
    try {
      const res = await api.get('/timetable/all');
      if (!isValidTimetableBundle(res.data)) {
        return;
      }
      if (!shouldApplyServerBundle({
        startVersion,
        currentVersion: mutationVersionRef.current,
        bundle: res.data,
      })) {
        if (retry < 1) {
          setTimeout(() => load({ silent: true, retry: retry + 1 }), 250);
        }
        return;
      }
      applyBundle(res.data);
      writeTimetableCache(user?.username, res.data);
    } catch (e) {
      if (mutationVersionRef.current === startVersion && !hasSettingsRef.current) {
        const cached = readTimetableCache(user?.username);
        if (cached) applyBundle(cached);
      }
    } finally {
      setLoading(false);
    }
  }, [applyBundle, user?.username]);

  useEffect(() => {
    if (initialDataFresh && initialData?.settings) return;
    load({ silent: Boolean(initialData?.settings) });
  }, [load, initialData, initialDataFresh]);

  useEffect(() => {
    if (!settings) return;
    hasSettingsRef.current = true;
    writeTimetableCache(user?.username, {
      settings: { ...settings, locked: isLocked, hiddenHours, avatarColor, theme },
      slots,
      notes,
      attachments,
      storageStats,
      substitutions,
      vacations,
      materials,
      packedItems,
      grades,
      absences,
      shareToken,
    });
  }, [user?.username, settings, isLocked, hiddenHours, avatarColor, theme, slots, notes, attachments, storageStats, substitutions, vacations, materials, packedItems, grades, absences, shareToken]);

  useEffect(() => {
    const handler = (e) => {
      const tag = e.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'Escape') {
        if (previewAttachment) {
          setPreviewAttachment(null);
          return;
        }
        setSelectedCell(null);
        setShowSettings(false);
        setFabOpen(false);
        setQuickAdd(null);
        setQuickEditTask(null);
        setDetails(null);
        if (showAssistant && assistantMode === 'modal') {
          setShowAssistant(false);
        }
      }
      if (selectedCell && (e.key === 'n' || e.key === 'N')) setModalInitialTab('notes');
      if (selectedCell && (e.key === 's' || e.key === 'S')) setModalInitialTab('subs');
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [selectedCell, showAssistant, assistantMode, previewAttachment]);

  const getSlot = (day, hour) => slots.find(s => s.day === day && s.hour === hour);

  const openCell = (day, hour, tab = null, editNoteId = null) => {
    if (timetableHidden) return;
    const slot = getSlot(day, hour) || { day, hour, subject: '', room: '', color: SUBJECT_COLORS[0], slot_type: 'subject' };
    setSelectedCell(slot);
    setModalInitialTab(tab);
    setModalInitialEditNoteId(editNoteId);
  };

  const handleSave = async ({ day, hour, subject, room = '', color, slot_type }) => {
    const cleanRoom = slot_type === 'free' ? '' : String(room || '').trim();
    markMutated();
    await api.post('/timetable/slots', { day, hour, subject, room: cleanRoom, color, slot_type });
    markMutated();
    setSlots(prev => {
      const idx = prev.findIndex(s => s.day === day && s.hour === hour);
      const ns = { day, hour, subject, room: cleanRoom, color, slot_type };
      return idx >= 0 ? prev.map((s, i) => i === idx ? ns : s) : [...prev, ns];
    });
  };

  const handleDeleteSlot = async ({ day, hour }) => {
    markMutated();
    await api.delete('/timetable/slots', { data: { day, hour } });
    markMutated();
    setSlots(prev => prev.filter(s => !(s.day === day && s.hour === hour)));
    showSnackbar('Materia eliminata');
  };

  const handleSwap = async (from, to) => {
    if (from.day === to.day && from.hour === to.hour) return;
    markMutated();
    try {
      await api.post('/timetable/slots/swap', { from, to });
      const res = await api.get('/timetable/slots');
      markMutated();
      setSlots(res.data);
    } catch { showSnackbar('Errore nello spostamento'); }
  };

  const snackbarWeekOpts = (iso) => {
    if (!iso) return undefined;
    const targetOffset = getWeekOffsetForIso(iso);
    if (targetOffset === null) return undefined;
    if (view === 'week' && targetOffset === weekOffset) return undefined;
    return {
      actionLabel: 'Vai alla settimana',
      onAction: () => { chooseView('week'); setWeekOffset(targetOffset); },
    };
  };

  const handleAddNote = async (data) => {
    markMutated();
    const res = await api.post('/timetable/notes', data);
    markMutated();
    setNotes(prev => [...prev, { ...data, kind: data.kind || 'note', done: false, id: res.data.id, created_at: new Date().toISOString() }]);
    const kindLabel = data.kind === 'test' ? 'Verifica aggiunta' : data.kind === 'homework' ? 'Compito aggiunto' : 'Nota aggiunta';
    showSnackbar(data.day && data.hour ? `${kindLabel} su ${data.day} (${data.hour}ª ora)` : kindLabel, snackbarWeekOpts(data.note_date));
    return res.data.id;
  };

  const handleEditNote = async (id, data) => {
    markMutated();
    const prevNote = notes.find(n => n.id === id);
    await api.put(`/timetable/notes/${id}`, data);
    markMutated();
    setNotes(prev => prev.map(n => n.id === id ? { ...n, ...data } : n));
    const opts = snackbarWeekOpts(data.note_date);
    if (prevNote && data.day && data.hour && (prevNote.day !== data.day || prevNote.hour !== data.hour)) {
      const movedKind = data.kind || prevNote.kind || 'note';
      const movedLabel = movedKind === 'homework' ? 'Compito spostato' : movedKind === 'test' ? 'Verifica spostata' : 'Nota spostata';
      showSnackbar(`${movedLabel} a ${data.day} (${data.hour}ª ora)`, opts);
    } else {
      showSnackbar('Modifica salvata', opts);
    }
  };

  const handleAddNotesBatch = async (items = []) => {
    if (!items.length) return null;
    markMutated();
    const created = [];
    for (const item of items) {
      const res = await api.post('/timetable/notes', item);
      created.push({ ...item, kind: item.kind || 'homework', done: false, id: res.data.id, created_at: new Date().toISOString() });
    }
    markMutated();
    setNotes(prev => [...prev, ...created]);
    const label = created.length === 1 ? 'Compito aggiunto' : `Compito ricorrente aggiunto (${created.length} date)`;
    showSnackbar(label, snackbarWeekOpts(created[0]?.note_date));
    return created[0]?.id || null;
  };

  const openGradeFromTest = (task) => {
    const draft = buildGradePrefillFromTest(task, slots, todayIso());
    if (!draft) return;
    setQuickGradeDraft(draft);
    setShowQuickGrade(true);
  };

  const handleToggleTask = async (id, done) => {
    const target = notes.find(n => n.id === id);
    markMutated();
    setNotes(prev => prev.map(n => n.id === id ? { ...n, done } : n)); // ottimistico
    try {
      await api.patch(`/timetable/notes/${id}/done`, { done });
      if (done && target?.kind === 'test') {
        showSnackbar('Verifica completata! Vuoi segnare il voto?', {
          actionLabel: 'Registra voto',
          onAction: () => openGradeFromTest(target),
        });
      }
    }
    catch {
      markMutated();
      setNotes(prev => prev.map(n => n.id === id ? { ...n, done: !done } : n));
      showSnackbar('Errore nel salvataggio');
    }
  };

  const handleDeleteNote = async (id) => {
    markMutated();
    const target = notes.find(n => n.id === id);
    const delRes = await api.delete(`/timetable/notes/${id}`);
    markMutated();
    setNotes(prev => prev.filter(n => n.id !== id));
    setAttachments(prev => prev.filter(a => Number(a.note_id) !== Number(id)));
    if (delRes?.data?.storageStats) setStorageStats(delRes.data.storageStats);
    const msg = target?.kind === 'test'
      ? 'Verifica eliminata'
      : target?.kind === 'homework'
        ? 'Compito eliminato'
        : 'Nota eliminata';
    showSnackbar(msg);
  };

  const handleUploadAttachments = async (noteId, files = []) => {
    if (!noteId || !files.length) return [];
    const uploaded = [];
    for (const file of files) {
      const fd = new FormData();
      fd.append('file', file, file.name);
      markMutated();
      try {
        const res = await api.post(`/timetable/notes/${noteId}/attachments`, fd, {
          timeout: 120000,
        });
        if (res.data?.attachment) {
          uploaded.push(res.data.attachment);
          setAttachments(prev => [...prev, res.data.attachment]);
        }
        if (res.data?.storageStats) {
          setStorageStats(res.data.storageStats);
        }
      } catch (err) {
        const msg = err?.response?.data?.error || 'Errore nel caricamento dell\'allegato';
        showSnackbar(msg);
        throw err;
      } finally {
        markMutated();
      }
    }
    if (uploaded.length > 0) {
      showSnackbar(uploaded.length === 1 ? 'Allegato aggiunto' : `${uploaded.length} allegati aggiunti`);
    }
    return uploaded;
  };

  const handleDeleteAttachment = async (attId) => {
    markMutated();
    try {
      const delRes = await api.delete(`/timetable/attachments/${attId}`);
      markMutated();
      setAttachments(prev => prev.filter(a => Number(a.id) !== Number(attId)));
      if (delRes?.data?.storageStats) setStorageStats(delRes.data.storageStats);
      showSnackbar('Allegato eliminato');
    } catch (err) {
      showSnackbar(err?.response?.data?.error || 'Errore nella rimozione dell\'allegato');
    }
  };

  const handleAddSub = async (data, opts = {}) => {
    markMutated();
    const res = await api.post('/timetable/substitutions', data);
    markMutated();
    setSubstitutions(prev => [...prev, { ...data, id: res.data.id }]);
    showSnackbar(opts.message || (isScheduleChangeSub(data) ? 'Variazione orario salvata' : 'Supplenza aggiunta'), snackbarWeekOpts(data.sub_date));
  };

  const handleEditSub = async (id, data, opts = {}) => {
    markMutated();
    await api.put(`/timetable/substitutions/${id}`, data);
    markMutated();
    setSubstitutions(prev => prev.map(s => s.id === id ? { ...s, ...data } : s));
    if (opts.message) showSnackbar(opts.message, snackbarWeekOpts(data.sub_date));
  };

  const handleDeleteSub = async (id, opts = {}) => {
    const target = substitutions.find(s => s.id === id);
    markMutated();
    await api.delete(`/timetable/substitutions/${id}`);
    markMutated();
    setSubstitutions(prev => prev.filter(s => s.id !== id));
    showSnackbar(opts.message || (isScheduleChangeSub(target) ? 'Variazione orario rimossa' : 'Supplenza eliminata'));
  };

  const handleSaveScheduleChange = async (payload, replaceId = null) => {
    if (replaceId) {
      await handleEditSub(replaceId, payload, { message: 'Variazione orario aggiornata' });
    } else {
      await handleAddSub(payload, { message: 'Variazione orario salvata' });
    }
  };

  const handleAddVacation = async (data) => {
    markMutated();
    try {
      const res = await api.post('/timetable/vacations', data);
      markMutated();
      setVacations(prev => [...prev, { ...data, id: res.data.id }]);
      showSnackbar('Vacanza aggiunta');
    } catch { showSnackbar('Errore'); }
  };

  const handleEditVacation = async (id, data) => {
    markMutated();
    try {
      await api.put(`/timetable/vacations/${id}`, data);
      markMutated();
      setVacations(prev => prev.map(v => v.id === id ? { ...v, ...data } : v));
      showSnackbar('Vacanza aggiornata');
    } catch { showSnackbar('Errore'); }
  };

  const handleDeleteVacation = async (id) => {
    markMutated();
    try {
      await api.delete(`/timetable/vacations/${id}`);
      markMutated();
      setVacations(prev => prev.filter(v => v.id !== id));
      showSnackbar('Vacanza eliminata');
    } catch { showSnackbar('Errore'); }
  };

  const handleAddMaterial = async (data) => {
    markMutated();
    const res = await api.post('/timetable/materials', data);
    markMutated();
    setMaterials(prev => [...prev, { ...data, id: res.data.id }]);
    showSnackbar(`"${data.item}" aggiunto allo zaino`);
  };

  const handleUpdateMaterial = async (id, data) => {
    markMutated();
    try {
      const res = await api.put(`/timetable/materials/${id}`, data);
      const updated = res.data?.material || { ...data, id };
      markMutated();
      setMaterials(prev => applyMaterialUpdate(prev, updated));
      showSnackbar(`"${updated.item}" aggiornato`);
    } catch (e) {
      showSnackbar(e.response?.data?.error || 'Errore nella modifica');
      throw e;
    }
  };

  const handleDeleteMaterial = async (id) => {
    markMutated();
    await api.delete(`/timetable/materials/${id}`);
    markMutated();
    setMaterials(prev => prev.filter(m => m.id !== id));
    setPackedItems(prev => prev.filter(p => Number(p.material_id) !== Number(id)));
    showSnackbar('Materiale rimosso');
  };

  const handleTogglePack = async (materialId, packDate, packed) => {
    markMutated();
    setPackedItems(prev => {
      const idx = prev.findIndex(p => Number(p.material_id) === Number(materialId) && p.pack_date === packDate);
      const next = { material_id: Number(materialId), pack_date: packDate, packed };
      return idx >= 0 ? prev.map((p, i) => i === idx ? next : p) : [...prev, next];
    });
    try {
      await api.post('/timetable/materials/pack', { materialId, packDate, packed });
    } catch {
      showSnackbar('Errore nel salvataggio');
      load();
    }
  };

  const handleAddGrade = async (data) => {
    markMutated();
    const res = await api.post('/timetable/grades', data);
    const saved = res.data?.grade || { ...data, id: res.data?.id };
    markMutated();
    setGrades(prev => [saved, ...prev]);
    showSnackbar(`Voto ${saved.value_raw || saved.value} aggiunto in ${saved.subject}`);
  };

  const handleEditGrade = async (id, data) => {
    markMutated();
    const res = await api.put(`/timetable/grades/${id}`, data);
    const updated = res.data?.grade || { ...data, id };
    markMutated();
    setGrades(prev => prev.map(g => Number(g.id) === Number(id) ? { ...g, ...updated } : g));
    showSnackbar('Voto aggiornato');
  };

  const handleDeleteGrade = async (id) => {
    markMutated();
    await api.delete(`/timetable/grades/${id}`);
    markMutated();
    setGrades(prev => prev.filter(g => Number(g.id) !== Number(id)));
    showSnackbar('Voto eliminato');
  };

  const handleAddAbsence = async (data) => {
    markMutated();
    const res = await api.post('/timetable/absences', data);
    const saved = res.data?.absence || { ...data, id: res.data?.id };
    markMutated();
    setAbsences(prev => [saved, ...prev]);
    const label = saved.kind === 'late' ? 'Ritardo registrato' : saved.kind === 'early_exit' ? 'Uscita anticipata registrata' : 'Assenza registrata';
    showSnackbar(label);
  };

  const handleEditAbsence = async (id, data) => {
    markMutated();
    const res = await api.put(`/timetable/absences/${id}`, data);
    const updated = res.data?.absence || { ...data, id };
    markMutated();
    setAbsences(prev => prev.map(a => Number(a.id) === Number(id) ? { ...a, ...updated } : a));
    showSnackbar('Voce aggiornata');
  };

  const handleDeleteAbsence = async (id) => {
    markMutated();
    await api.delete(`/timetable/absences/${id}`);
    markMutated();
    setAbsences(prev => prev.filter(a => Number(a.id) !== Number(id)));
    showSnackbar('Voce eliminata');
  };

  const handleUpdateMaxAbsences = async (maxAbsences) => {
    markMutated();
    const res = await api.post('/timetable/settings/max-absences', { maxAbsences });
    const saved = Number(res.data?.maxAbsences || maxAbsences);
    markMutated();
    setSettings(prev => (prev ? { ...prev, maxAbsences: saved } : prev));
    showSnackbar(`Soglia annuale impostata a ${saved} giorni`);
  };

  const handleUndoAiSnapshot = async (snapshot) => {
    if (!snapshot) return false;
    markMutated();
    const res = await api.post('/ai/undo', { snapshot });
    const restored = res.data?.timetableData;
    if (!isValidTimetableBundle(restored)) return false;
    markMutated();
    applyBundle(restored);
    writeTimetableCache(user?.username, restored);
    if (restored.settings?.theme && restored.settings.theme !== theme && onThemeChange) {
      onThemeChange(restored.settings.theme);
    }
    showSnackbar('Modifiche AI annullate');
    return true;
  };

  const handleAssistantMutated = (bundle, undoSnapshot = null) => {
    if (!isValidTimetableBundle(bundle)) return;
    markMutated();
    applyBundle(bundle);
    writeTimetableCache(user?.username, bundle);
    if (bundle.settings?.theme && bundle.settings.theme !== theme && onThemeChange) {
      onThemeChange(bundle.settings.theme);
    }
    if (undoSnapshot) {
      showSnackbar('Modifiche AI applicate', {
        actionLabel: 'Annulla',
        duration: 9000,
        onAction: () => {
          handleUndoAiSnapshot(undoSnapshot).catch(() => {
            showSnackbar('Impossibile annullare le modifiche AI');
          });
        },
      });
    }
  };

  const toggleLock = async () => {
    const nl = !isLocked;
    markMutated();
    try {
      await api.post('/timetable/settings/lock', { locked: nl });
      markMutated();
      setIsLocked(nl);
      showSnackbar(nl ? 'Orario bloccato' : 'Orario sbloccato');
    } catch { showSnackbar('Errore nel cambio di stato'); }
  };

  const resetSetup = async () => {
    await api.post('/timetable/settings/reset');
    window.location.reload();
  };

  const toggleHideHour = async (hour) => {
    markMutated();
    const newHidden = hiddenHours.includes(hour) ? hiddenHours.filter(h => h !== hour) : [...hiddenHours, hour];
    setHiddenHours(newHidden);
    await api.post('/timetable/settings/hidden-hours', { hiddenHours: newHidden });
  };

  const handleAvatarColorChange = async (color) => {
    markMutated();
    setAvatarColor(color);
    await api.post('/timetable/settings/avatar', { avatarColor: color });
  };

  const handleSaveBellSchedule = async (nextSchedule) => {
    markMutated();
    const res = await api.post('/timetable/settings/bell-schedule', { bellSchedule: nextSchedule });
    const saved = res.data.bellSchedule || { default: [], byDay: {} };
    markMutated();
    setSettings(prev => (prev ? { ...prev, bellSchedule: saved } : prev));
    showSnackbar(hasCustomBellSchedule(saved) ? 'Orari campanella salvati' : 'Orari standard ripristinati');
  };

  const toggleTimetableHidden = () => {
    const v = !timetableHidden;
    setTimetableHidden(v);
    localStorage.setItem('timetable_hidden', v ? '1' : '0');
  };

  const handleExport = async () => {
    try {
      const res = await api.get('/timetable/export');
      const blob = new Blob([JSON.stringify(res.data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url;
      a.download = `orario-${new Date().toISOString().split('T')[0]}.json`;
      a.click(); URL.revokeObjectURL(url);
      setShowSettings(false);
    } catch { showSnackbar('Errore export'); }
  };

  const handleImportFile = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!data.settings || !data.slots) return showSnackbar('File non valido');
      const ok = await confirmDialog('Importare sovrascriverà tutti i dati attuali. L\'azione non è reversibile.',
        { title: 'Importare dati?', danger: true, confirmLabel: 'Importa' });
      if (!ok) return;
      markMutated();
      await api.post('/timetable/import', data);
      showSnackbar('Importazione completata');
      setShowSettings(false);
      load();
    } catch { showSnackbar('Errore importazione'); }
    finally { e.target.value = ''; }
  };

  const handleCreateShare = async () => {
    markMutated();
    try { const r = await api.post('/timetable/share'); markMutated(); setShareToken(r.data.token); }
    catch { showSnackbar('Errore'); }
  };

  const handleDeleteShare = async () => {
    markMutated();
    await api.delete('/timetable/share');
    markMutated();
    setShareToken(null);
    showSnackbar('Link revocato');
  };

  const [mobileWeekDay, setMobileWeekDay] = useState(null);
  const todayStr = todayIso();
  const tomorrowStr = toIso(addDays(fromIso(todayStr), 1));
  const taskSummary = useMemo(
    () => summarizeTasks(notes, { todayIso: todayStr, tomorrowIso: tomorrowStr }),
    [notes, todayStr, tomorrowStr]
  );

  const maxHour = Math.min((settings?.hoursPerDay || 6) + extraHours, 10);
  const allHoursExtended = Array.from({ length: maxHour }, (_, i) => i + 1);
  const hours = allHoursExtended.filter(h => !hiddenHours.includes(h));
  const days = settings?.schoolDays || [];
  const bellCfg = settings?.bellSchedule;
  const weekTimelines = useMemo(() => {
    const out = {};
    for (const d of days) {
      out[d] = resolveDayTimeline({
        bellSchedule: bellCfg || [],
        day: d,
        hours,
        dateIso: weekDates[d] || null,
        substitutions,
      });
    }
    return out;
  }, [days, bellCfg, hours, weekDates, substitutions]);

  if (loading) return (
    <div className="min-h-screen bg-surface flex flex-col gap-4 justify-center items-center">
      <LoadingIndicator size={48} contained />
      <span className="font-mono text-[11px] font-semibold text-on-surface-variant tracking-[0.12em]">
        CARICAMENTO...
      </span>
    </div>
  );

  const todayDayLabel = ['Domenica', 'Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì', 'Sabato'][new Date().getDay()];
  const activeMobileWeekDay = (mobileWeekDay && days.includes(mobileWeekDay))
    ? mobileWeekDay
    : (days.includes(todayDayLabel) ? todayDayLabel : days[0]);

  const openFirstEmptyOrQuickAdd = () => {
    if (isLocked) {
      setQuickAdd('homework');
      return;
    }
    const targetDays = activeMobileWeekDay ? [activeMobileWeekDay, ...days.filter(d => d !== activeMobileWeekDay)] : days;
    for (const d of targetDays) {
      for (const h of hours) {
        const sl = getSlot(d, h);
        if (!sl?.subject && sl?.slot_type !== 'free') {
          openCell(d, h, 'edit');
          return;
        }
      }
    }
    if (days[0] && hours[0]) openCell(activeMobileWeekDay || days[0], hours[0], 'edit');
  };

  const navItems = [
    {
      id: 'day',
      label: 'Oggi',
      icon: 'today',
      active: view === 'today' || view === 'tomorrow',
      onClick: () => chooseView('today'),
    },
    {
      id: 'week',
      label: 'Orario',
      icon: 'calendar_view_week',
      active: view === 'week',
      onClick: () => chooseView('week'),
    },
    {
      id: 'tasks',
      label: 'Compiti',
      icon: 'assignment',
      active: view === 'tasks',
      badge: taskSummary.urgentCount,
      badgeTone: taskSummary.overdueCount > 0 ? 'error' : 'primary',
      onClick: () => chooseView('tasks'),
    },
    {
      id: 'backpack',
      label: 'Zaino',
      icon: 'backpack',
      active: view === 'backpack',
      onClick: () => chooseView('backpack'),
    },
    {
      id: 'stats',
      label: 'Statistiche',
      icon: 'bar_chart',
      active: view === 'stats',
      onClick: () => chooseView('stats'),
    },
  ];

  const hasCustomBell = hasCustomBellSchedule(bellCfg);
  const liveWeekStatus = getLiveBellStatus({
    bellSchedule: bellCfg || [],
    day: todayDayLabel,
    hours,
    now: nowTick,
    isSchoolDay: days.includes(todayDayLabel),
    isVacation: Boolean(vacations.find(v => todayStr >= v.start_date && todayStr <= v.end_date)),
    dateIso: todayStr,
    substitutions,
  });
  const currentLiveHour = weekOffset === 0 && liveWeekStatus?.kind === 'in_lesson'
    ? liveWeekStatus.currentHour
    : null;

  return (
    <div className="min-h-screen bg-surface text-on-surface flex flex-col">
      {/* Desktop Sticky Top Header (>= lg) */}
      <header className="hidden lg:block sticky top-0 z-40 h-16 bg-surface/92 backdrop-blur-md border-b border-outline-variant">
        <div className="max-w-7xl mx-auto px-6 h-full flex items-center justify-between gap-4">
          <div className="flex items-center gap-6 min-w-0">
            <div className="flex items-center gap-2.5 shrink-0">
              <div className="w-8 h-8 rounded-lg bg-primary text-on-primary flex items-center justify-center">
                <Icon name="menu_book" size={18} />
              </div>
              <span className="font-display font-bold text-sm tracking-tight text-on-surface whitespace-nowrap">
                ORARIO SCOLASTICO
              </span>
            </div>

            <nav className="flex items-center gap-1" aria-label="Navigazione principale">
              {navItems.map(item => (
                <button
                  key={item.id}
                  type="button"
                  onClick={item.onClick}
                  aria-pressed={item.active}
                  className={`relative px-3.5 py-1.5 min-h-[38px] rounded-full text-sm font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                    item.active
                      ? 'text-on-secondary-container font-semibold'
                      : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container'
                  }`}
                >
                  {item.active && (
                    <SlidingPill layoutId="desktop-nav-pill" className="absolute inset-0 rounded-full bg-secondary-container" />
                  )}
                  <span className="relative z-10 inline-flex items-center gap-1.5">
                    <Icon name={item.icon} size={18} filled={item.active} />
                    <span>{item.label}</span>
                    {item.badge > 0 && (
                      <span
                        data-testid={`nav-badge-${item.id}`}
                        className={`font-mono text-[10px] font-bold px-1.5 py-0.5 min-w-[18px] leading-none rounded-full text-center tabular-nums ${
                          item.badgeTone === 'error'
                            ? 'bg-error text-on-error'
                            : 'bg-primary text-on-primary'
                        }`}
                      >
                        {item.badge > 99 ? '99+' : item.badge}
                      </span>
                    )}
                  </span>
                </button>
              ))}
            </nav>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {!isOnline && (
              <span className="font-mono text-[10px] font-bold px-2.5 py-1 rounded-full bg-error-container text-on-error-container whitespace-nowrap">
                OFFLINE
              </span>
            )}

            <button
              type="button"
              onClick={() => setShowQuickSearch(true)}
              title="Ricerca rapida (Ctrl+K)"
              aria-label="Ricerca rapida"
              data-testid="open-quick-search-desktop"
              className="inline-flex items-center gap-2 px-3 py-1.5 min-h-[36px] rounded-full bg-surface-container hover:bg-surface-container-high border border-outline-variant/70 text-xs font-medium text-on-surface-variant hover:text-on-surface transition-colors whitespace-nowrap"
            >
              <Icon name="search" size={16} />
              <span>Cerca</span>
              <kbd className="font-mono text-[10px] font-semibold opacity-75 px-1.5 py-0.5 rounded bg-surface-container-lowest border border-outline-variant/60 leading-none">
                Ctrl K
              </kbd>
            </button>

            <button
              type="button"
              onClick={openAssistantModal}
              title="Assistente Scolastico AI"
              data-testid="open-assistant-desktop"
              className="btn-tonal px-3 py-1.5 min-h-[36px] text-xs font-semibold whitespace-nowrap"
            >
              <Icon name="smart_toy" size={17} />
              Assistente
            </button>

            <button
              type="button"
              onClick={toggleLock}
              title={isLocked ? 'Orario bloccato — tocca per sbloccare' : 'Orario sbloccato — tocca per bloccare'}
              aria-label={isLocked ? 'Orario bloccato' : 'Orario sbloccato'}
              className={`btn-icon w-9 h-9 min-w-[36px] min-h-[36px] ${isLocked ? 'text-warning' : ''}`}
            >
              <Icon name={isLocked ? 'lock' : 'lock_open'} size={20} filled={isLocked} />
            </button>

            <button
              type="button"
              onClick={toggleTimetableHidden}
              title={timetableHidden ? 'Mostra tabella' : 'Nascondi tabella'}
              aria-label={timetableHidden ? 'Mostra tabella' : 'Nascondi tabella'}
              className={`btn-icon w-9 h-9 min-w-[36px] min-h-[36px] ${timetableHidden ? 'text-primary' : ''}`}
            >
              <Icon name={timetableHidden ? 'visibility_off' : 'visibility'} size={20} />
            </button>

            <button
              type="button"
              onClick={() => { setSettingsTab('share'); setShowSettings(true); }}
              className="btn-ghost px-3.5 py-1.5 min-h-[36px] text-xs font-semibold whitespace-nowrap"
            >
              <Icon name="share" size={16} />
              Condividi
            </button>

            <button
              type="button"
              onClick={() => { setSettingsTab('general'); setShowSettings(true); }}
              title="Profilo e impostazioni"
              aria-label="Impostazioni"
              className="group relative w-9 h-9 rounded-full flex items-center justify-center text-sm font-bold shrink-0 border border-outline-variant/60 transition-transform hover:scale-105 active:scale-95 ring-0 hover:ring-2 hover:ring-primary/40"
              style={{ background: avatarColor, color: getContrastText(avatarColor) }}
            >
              {(user?.username || '?')[0].toUpperCase()}
              <span
                aria-hidden="true"
                className="w-3.5 h-3.5 rounded-full bg-surface-container-lowest border border-outline-variant flex items-center justify-center absolute -bottom-0.5 -right-0.5 text-on-surface-variant group-hover:text-primary transition-colors"
              >
                <Icon name="settings" size={10} />
              </span>
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Sticky Compact Header (< lg, 56px) */}
      <header className="lg:hidden sticky top-0 z-40 h-14 bg-surface/92 backdrop-blur-md border-b border-outline-variant px-4 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-primary text-on-primary flex items-center justify-center shrink-0">
            <Icon name="menu_book" size={16} />
          </div>
          <span className="font-display font-bold text-sm tracking-tight text-on-surface whitespace-nowrap">
            ORARIO
          </span>
          {!isOnline && (
            <span className="font-mono text-[9px] font-bold px-2 py-0.5 rounded-full bg-error-container text-on-error-container whitespace-nowrap">
              OFFLINE
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setShowQuickSearch(true)}
            title="Ricerca rapida"
            aria-label="Ricerca rapida"
            data-testid="open-quick-search-mobile"
            className="btn-icon w-10 h-10 min-w-[40px] min-h-[40px]"
          >
            <Icon name="search" size={20} />
          </button>

          <button
            type="button"
            onClick={openAssistantModal}
            title="Assistente Scolastico AI"
            aria-label="Apri assistente AI"
            data-testid="open-assistant-mobile"
            className="btn-icon w-10 h-10 min-w-[40px] min-h-[40px] text-primary"
          >
            <Icon name="smart_toy" size={20} />
          </button>

          <button
            type="button"
            onClick={toggleLock}
            title={isLocked ? 'Orario bloccato' : 'Orario sbloccato'}
            aria-label={isLocked ? 'Orario bloccato' : 'Orario sbloccato'}
            className={`btn-icon w-10 h-10 min-w-[40px] min-h-[40px] ${isLocked ? 'text-warning' : ''}`}
          >
            <Icon name={isLocked ? 'lock' : 'lock_open'} size={19} filled={isLocked} />
          </button>

          <button
            type="button"
            onClick={toggleTimetableHidden}
            title={timetableHidden ? 'Mostra tabella' : 'Nascondi tabella'}
            aria-label={timetableHidden ? 'Mostra tabella' : 'Nascondi tabella'}
            className={`btn-icon w-10 h-10 min-w-[40px] min-h-[40px] ${timetableHidden ? 'text-primary' : ''}`}
          >
            <Icon name={timetableHidden ? 'visibility_off' : 'visibility'} size={19} />
          </button>

          <button
            type="button"
            onClick={() => { setSettingsTab('general'); setShowSettings(true); }}
            title="Profilo e impostazioni"
            aria-label="Impostazioni"
            className="relative w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold shrink-0 border border-outline-variant/60 ml-0.5 active:scale-95 transition-transform"
            style={{ background: avatarColor, color: getContrastText(avatarColor) }}
          >
            {(user?.username || '?')[0].toUpperCase()}
            <span
              aria-hidden="true"
              className="w-3 h-3 rounded-full bg-surface-container-lowest border border-outline-variant flex items-center justify-center absolute -bottom-0.5 -right-0.5 text-on-surface-variant"
            >
              <Icon name="settings" size={8} />
            </span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 pt-5 pb-32 lg:pb-12">
        {storageStats?.isWarning && (
          <div
            role="alert"
            data-testid="r2-storage-warning-banner"
            className={`mb-4 rounded-2xl border px-4 py-3 flex flex-wrap items-center justify-between gap-3 ${
              storageStats.isLimitReached
                ? 'bg-error-container/30 border-error/50 text-on-surface'
                : 'bg-warning/10 border-warning/50 text-on-surface'
            }`}
          >
            <div className="flex items-start gap-2.5 min-w-0 flex-1">
              <span className={`icon text-[20px] shrink-0 mt-0.5 ${
                storageStats.isLimitReached ? 'text-error' : 'text-warning'
              }`}>
                {storageStats.isLimitReached ? 'error' : 'warning'}
              </span>
              <div className="text-xs sm:text-[13px] leading-snug">
                <div className="font-bold">
                  {storageStats.isLimitReached
                    ? `Spazio gratuito allegati esaurito (${formatStorageGB(storageStats.totalBytes)} / ${formatStorageGB(storageStats.limitBytes)})`
                    : `Attenzione: hai superato gli 8 GB di allegati (${formatStorageGB(storageStats.totalBytes)} / ${formatStorageGB(storageStats.limitBytes)})`}
                </div>
                <div className="text-on-surface-variant mt-0.5">
                  {storageStats.isLimitReached
                    ? `Nuovi caricamenti bloccati per evitare costi extra su Cloudflare R2. Elimina qualche file o segna come completate le attività vecchie (rimosse dopo ${storageStats.retentionDays || RETENTION_DAYS} gg).`
                    : `Per restare nel piano gratuito di Cloudflare R2 elimina i file non più utili o segna come completate le attività vecchie (rimosse dopo ${storageStats.retentionDays || RETENTION_DAYS} gg).`}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => { setSettingsTab('general'); setShowSettings(true); }}
              className="btn-tonal px-3 py-1.5 text-xs min-h-[34px] shrink-0"
            >
              Dettagli spazio
            </button>
          </div>
        )}
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={view === 'today' || view === 'tomorrow' ? 'day' : view}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.19, ease: EASE_OUT }}
          >
        {view === 'today' || view === 'tomorrow' ? (
          <DayView
            mode={view}
            onSwitchMode={chooseView}
            settings={settings}
            slots={slots}
            notes={notes}
            attachments={attachments}
            substitutions={substitutions}
            vacations={vacations}
            hiddenHours={hiddenHours}
            materials={materials}
            packedItems={packedItems}
            isLocked={isLocked}
            onOpenCell={openCell}
            extraHours={extraHours}
            onToggleTask={handleToggleTask}
            onTogglePack={handleTogglePack}
            onOpenBackpack={() => chooseView('backpack')}
            onOpenBellSettings={() => { setSettingsTab('hours'); setShowSettings(true); }}
            onOpenScheduleChange={(dateIso, editingChange = null) => setScheduleChangeModal({ dateIso, editingChange })}
            onDeleteScheduleChange={(id) => handleDeleteSub(id)}
            onPreviewAttachment={setPreviewAttachment}
            onExpand={(day, hour, iso) => setDetails({ day, hour, iso })}
          />
        ) : view === 'tasks' ? (
          <CompitiPage
            settings={settings}
            slots={slots}
            notes={notes}
            attachments={attachments}
            hiddenHours={hiddenHours}
            extraHours={extraHours}
            onToggleTask={handleToggleTask}
            onQuickAdd={(kind = 'homework', subject = '') => setQuickAdd({ kind, subject })}
            onEditNote={n => setQuickEditTask(n)}
            onRescheduleNote={handleEditNote}
            onDeleteNote={handleDeleteNote}
            onRegisterGrade={openGradeFromTest}
            onPreviewAttachment={setPreviewAttachment}
          />
        ) : view === 'backpack' ? (
          <BackpackPage
            settings={settings}
            slots={slots}
            substitutions={substitutions}
            vacations={vacations}
            hiddenHours={hiddenHours}
            materials={materials}
            packedItems={packedItems}
            extraHours={extraHours}
            onAddMaterial={handleAddMaterial}
            onUpdateMaterial={handleUpdateMaterial}
            onDeleteMaterial={handleDeleteMaterial}
            onTogglePack={handleTogglePack}
          />
        ) : view === 'stats' ? (
          <StatsPage
            settings={settings}
            slots={slots}
            notes={notes}
            substitutions={substitutions}
            vacations={vacations}
            hiddenHours={hiddenHours}
            grades={grades}
            absences={absences}
            maxAbsences={settings?.maxAbsences || 50}
            onToggleTask={handleToggleTask}
            onEditNote={n => setQuickEditTask(n)}
            onOpenTasks={() => chooseView('tasks')}
            onAddGrade={handleAddGrade}
            onEditGrade={handleEditGrade}
            onDeleteGrade={handleDeleteGrade}
            onAddAbsence={handleAddAbsence}
            onEditAbsence={handleEditAbsence}
            onDeleteAbsence={handleDeleteAbsence}
            onUpdateMaxAbsences={handleUpdateMaxAbsences}
            onOpenAssistant={openAssistantModal}
          />
        ) : (
          <AnimatePresence mode="wait" initial={false}>
          {timetableHidden ? (
          <motion.div
            key="timetable-hidden"
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: -8 }}
            transition={{ duration: 0.2, ease: EASE_OUT }}
            className="flex flex-col items-center justify-center min-h-[50vh] gap-4 p-6 text-center"
          >
            <motion.div
              initial={{ scale: 0.8 }}
              animate={{ scale: 1 }}
              transition={SPRING_SNAPPY}
              className="w-12 h-12 rounded-2xl bg-surface-container text-on-surface-variant flex items-center justify-center"
            >
              <Icon name="visibility_off" size={24} />
            </motion.div>
            <div className="text-sm text-on-surface-variant">Orario nascosto per privacy</div>
            <motion.button
              whileTap={{ scale: 0.96 }}
              type="button"
              className="btn-tonal px-5 py-2.5"
              onClick={toggleTimetableHidden}
            >
              <Icon name="visibility" size={18} />
              Mostra orario
            </motion.button>
          </motion.div>
        ) : (
          <motion.div
            key="timetable-visible"
            initial={{ opacity: 0, scale: 0.985, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: -6 }}
            transition={{ duration: 0.2, ease: EASE_OUT }}
            className="w-full"
          >
            {/* Weekly Header + Fixed Week Navigation + Compact Corner Actions */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3.5 mb-5">
              <div className="flex items-center justify-between gap-3">
                <h1 className="font-display font-bold text-2xl sm:text-[32px] leading-tight text-on-surface">
                  Orario Settimanale
                </h1>

                <div className="flex lg:hidden items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => { setSettingsTab('hours'); setShowSettings(true); }}
                    title="Modifica fasce"
                    aria-label="Modifica fasce"
                    className="btn-icon w-9 h-9 min-w-[36px] min-h-[36px] text-on-surface-variant"
                  >
                    <Icon name="tune" size={19} />
                  </button>
                  <button
                    type="button"
                    onClick={openFirstEmptyOrQuickAdd}
                    title="Aggiungi lezione"
                    aria-label="Aggiungi lezione"
                    className="btn-icon w-9 h-9 min-w-[36px] min-h-[36px] text-primary"
                  >
                    <Icon name="add" size={21} />
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-center lg:justify-end gap-2">
                {/* Fixed-width Week Navigation (< Oggi >) */}
                <div data-testid="week-nav" className="flex items-center gap-2 max-w-full">
                  <div
                    data-testid="week-pill"
                    className="flex items-center gap-1 w-[240px] sm:w-[264px] shrink-0 bg-surface-container-lowest border border-outline-variant rounded-full p-1"
                  >
                    <button
                      type="button"
                      className="btn-icon w-8 h-8 min-w-[32px] min-h-[32px] shrink-0"
                      onClick={() => shiftWeek(-1)}
                      aria-label="Settimana precedente"
                      title="Settimana precedente"
                    >
                      <Icon name="chevron_left" size={18} />
                    </button>
                    <div className="flex-1 min-w-0 px-1 text-center overflow-hidden">
                      <DirectionalSlide slideKey={`week-label-${weekOffset}`} direction={weekDir}>
                        <div
                          data-testid="week-range"
                          className="font-mono text-[11.5px] font-bold text-on-surface leading-tight truncate tabular-nums"
                        >
                          {formatWeekRange(weekDates, days)}
                        </div>
                        <div
                          data-testid="week-relative"
                          className={`font-mono text-[9px] tracking-[0.06em] font-semibold uppercase truncate mt-0.5 ${
                            weekOffset === 0 ? 'text-primary' : 'text-on-surface-variant'
                          }`}
                        >
                          {getWeekRelativeLabel(weekOffset)}
                        </div>
                      </DirectionalSlide>
                    </div>
                    <button
                      type="button"
                      className="btn-icon w-8 h-8 min-w-[32px] min-h-[32px] shrink-0"
                      onClick={() => shiftWeek(1)}
                      aria-label="Settimana successiva"
                      title="Settimana successiva"
                    >
                      <Icon name="chevron_right" size={18} />
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={goToCurrentWeek}
                    disabled={weekOffset === 0}
                    aria-label="Torna a questa settimana"
                    className={`inline-flex items-center justify-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-full text-xs font-semibold shrink-0 whitespace-nowrap transition-colors ${
                      weekOffset === 0
                        ? 'bg-primary-container text-on-primary-container opacity-90'
                        : 'bg-secondary-container text-on-secondary-container hover:opacity-90'
                    }`}
                  >
                    <Icon name="today" size={15} />
                    Oggi
                  </button>
                </div>

                <div className="hidden lg:flex items-center gap-1 shrink-0 ml-1">
                  <button
                    type="button"
                    onClick={() => { setSettingsTab('hours'); setShowSettings(true); }}
                    title="Modifica fasce"
                    aria-label="Modifica fasce"
                    className="btn-icon w-9 h-9 min-w-[36px] min-h-[36px] text-on-surface-variant"
                  >
                    <Icon name="tune" size={19} />
                  </button>
                  <button
                    type="button"
                    onClick={openFirstEmptyOrQuickAdd}
                    title="Aggiungi lezione"
                    aria-label="Aggiungi lezione"
                    className="btn-icon w-9 h-9 min-w-[36px] min-h-[36px] text-primary"
                  >
                    <Icon name="add" size={21} />
                  </button>
                </div>
              </div>
            </div>

            {/* MOBILE WEEKLY VIEW (< lg): Centered Day Pills + Vertical Hour Cards */}
            <DirectionalSlide slideKey={`week-grid-${weekOffset}`} direction={weekDir}>
            <div className="lg:hidden">
              <div className="overflow-x-auto no-scrollbar pb-3 mb-3">
                <div
                  data-testid="mobile-day-pills"
                  className="flex items-center justify-center gap-1.5 w-max mx-auto px-1"
                >
                  {days.map(day => {
                    const active = day === activeMobileWeekDay;
                    const dayDate = weekDates[day];
                    const isTodayCol = dayDate === todayStr;
                    const vac = getVacationForDay(day);
                    return (
                      <button
                        key={day}
                        type="button"
                        onClick={() => setMobileWeekDay(day)}
                        className={`relative min-h-[44px] px-3 py-1.5 rounded-2xl text-xs font-semibold flex flex-col items-center justify-center shrink-0 whitespace-nowrap transition-colors border ${
                          active
                            ? 'text-on-primary border-primary'
                            : isTodayCol
                              ? 'bg-primary-container text-on-primary-container border-primary/30'
                              : 'bg-surface-container-lowest text-on-surface-variant border-outline-variant'
                        }`}
                      >
                        {active && (
                          <SlidingPill layoutId="mobile-week-day-pill" className="absolute inset-0 rounded-2xl bg-primary" />
                        )}
                        <span className="relative z-10 font-mono font-bold tracking-wider">
                          {day.slice(0, 3).toUpperCase()}{vac ? ' 🏖️' : ''}
                        </span>
                        {dayDate && (
                          <span className="relative z-10 font-mono text-[9.5px] opacity-80 tabular-nums">
                            {fromIso(dayDate).toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit' })}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              <AnimatePresence mode="wait" initial={false}>
              {activeMobileWeekDay && (
                <motion.div
                  key={activeMobileWeekDay}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.17, ease: EASE_OUT }}
                  className="flex flex-col gap-2.5"
                >
                  {(() => {
                    const vac = getVacationForDay(activeMobileWeekDay);
                    if (!vac) return null;
                    return (
                      <div
                        className="rounded-2xl px-4 py-3 border border-outline-variant flex items-center gap-2.5 text-xs font-semibold"
                        style={{ background: `color-mix(in srgb, ${vac.color} 15%, var(--surface-container-lowest))`, color: vac.color }}
                      >
                        <span>🏖️</span>
                        <span>Vacanza: {vac.name}</span>
                      </div>
                    );
                  })()}

                  {hours.map((hour, hIdx) => {
                    const slot = getSlot(activeMobileWeekDay, hour);
                    const cellNotes = filterCellNotesForWeek(notes, {
                      day: activeMobileWeekDay, hour, weekStartIso: weekBounds.startIso, weekEndIso: weekBounds.endIso,
                    });
                    const cellSubs = filterCellSubsForWeek(substitutions, {
                      day: activeMobileWeekDay, hour, weekStartIso: weekBounds.startIso, weekEndIso: weekBounds.endIso,
                    }).filter(s => !isScheduleChangeSub(s));
                    const latestSub = cellSubs[0] || null;
                    const hasSub = !!latestSub;
                    const isFree = slot?.slot_type === 'free';
                    const isEmpty = !slot?.subject && !isFree;
                    const dayTl = weekTimelines[activeMobileWeekDay];
                    const resolvedEntry = dayTl?.entries?.find(e => e.hour === hour);
                    const isSkippedMobile = Boolean(resolvedEntry?.skipped);
                    const isModifiedMobile = Boolean(resolvedEntry?.modified);
                    const cellMats = !isEmpty && !isFree && !hasSub && !isSkippedMobile && slot?.subject
                      ? getMaterialsForSlot({ subject: slot.subject, day: activeMobileWeekDay, hour, materials })
                      : [];
                    const entry = resolvedEntry || getBellEntryForHour(bellCfg, hour, activeMobileWeekDay);
                    const nextHour = hours[hIdx + 1];
                    const nextEntry = nextHour ? (dayTl?.entries?.find(e => e.hour === nextHour) || getBellEntryForHour(bellCfg, nextHour, activeMobileWeekDay)) : null;
                    const gap = !isSkippedMobile && nextEntry && !nextEntry.skipped ? (parseTimeToMinutes(nextEntry.start) - parseTimeToMinutes(entry.end)) : 0;
                    const canExpand = cellNotes.length > 0 || cellSubs.length > 0 || cellMats.length > 0;

                    const cardBg = isSkippedMobile ? 'var(--surface-container-low)'
                      : hasSub ? 'var(--warning-container)'
                      : isFree ? 'var(--free-container)'
                      : isEmpty ? 'var(--surface-container-low)'
                      : slot.color;
                    const cardFg = isSkippedMobile ? 'var(--on-surface-variant)'
                      : hasSub ? 'var(--on-warning-container)'
                      : isFree ? 'var(--on-free-container)'
                      : isEmpty ? 'var(--on-surface-variant)'
                      : getContrastText(slot.color);

                    const isNowMobile = !isSkippedMobile && weekOffset === 0 && activeMobileWeekDay === todayDayLabel && currentLiveHour === hour;
                    return (
                      <Fragment key={`${activeMobileWeekDay}-${hour}`}>
                        <div
                          onClick={() => openCell(activeMobileWeekDay, hour)}
                          className={`grid grid-cols-[44px_1fr] gap-2.5 cursor-pointer ${isSkippedMobile ? 'opacity-65' : ''}`}
                        >
                          <div className="flex flex-col items-center pt-3 font-mono tabular-nums">
                            <span className={`text-base font-bold leading-none ${isNowMobile ? 'text-primary' : 'text-on-surface-variant'} ${isSkippedMobile ? 'line-through opacity-70' : ''}`}>{hour}</span>
                            {(hasCustomBell || isModifiedMobile) && (
                              <span className={`text-[10px] mt-1 ${isNowMobile || isModifiedMobile ? 'text-primary font-semibold' : 'text-on-surface-variant/80'} ${isSkippedMobile ? 'line-through opacity-70' : ''}`}>{entry.start}</span>
                            )}
                          </div>

                          <div
                            className={`min-w-0 overflow-hidden rounded-2xl px-4 py-3.5 min-h-[64px] flex flex-col justify-center gap-1.5 relative ${isNowMobile ? 'ring-2 ring-primary ring-offset-2 ring-offset-[var(--surface)]' : ''}`}
                            style={{
                              background: cardBg,
                              color: cardFg,
                              border: (isEmpty || isSkippedMobile) ? '1px dashed var(--outline-variant)' : 'none',
                            }}
                          >
                            {isSkippedMobile && (
                              <span className="inline-flex self-start items-center gap-1 font-mono text-[9.5px] font-bold tracking-[0.06em] px-2 py-0.5 rounded-full bg-surface-container-high text-on-surface-variant uppercase">
                                SALTATA · {resolvedEntry?.skipLabel}
                              </span>
                            )}
                            {canExpand && !isSkippedMobile && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setDetails({
                                    day: activeMobileWeekDay,
                                    hour,
                                    iso: weekDates[activeMobileWeekDay] || null,
                                    weekRange: { start: weekBounds.startIso, end: weekBounds.endIso },
                                  });
                                }}
                                aria-label="Ingrandisci dettagli"
                                className="absolute top-1.5 right-1.5 w-9 h-9 rounded-full flex items-center justify-center opacity-80 hover:opacity-100"
                                style={{ color: 'inherit' }}
                              >
                                <Icon name="open_in_full" size={18} />
                              </button>
                            )}

                            {isFree ? (
                              <div className="font-mono text-xs font-bold tracking-wider">ORA LIBERA</div>
                            ) : isEmpty ? (
                              <div className="text-sm flex items-center gap-1.5 min-w-0">
                                <Icon name={isLocked ? 'lock' : 'add'} size={17} />
                                <span className="truncate">{isLocked ? 'Vuota' : 'Aggiungi materia'}</span>
                              </div>
                            ) : hasSub ? (
                              <div className="min-w-0">
                                {slot?.subject && (
                                  <div className="text-xs line-through opacity-75 break-words pr-8">{slot.subject}</div>
                                )}
                                <div className="font-bold text-[15px] break-words pr-8">{latestSub.substitute}</div>
                                <div className="font-mono text-[10.5px] opacity-85 mt-0.5 break-words">
                                  Supplenza · {fromIso(latestSub.sub_date).toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit' })}
                                </div>
                              </div>
                            ) : (
                              <div className={`font-semibold text-[15px] pr-8 break-words ${isSkippedMobile ? 'line-through opacity-75' : ''}`}>{slot.subject}</div>
                            )}

                            {(hasCustomBell || isModifiedMobile || (!isFree && !isEmpty && slot?.room)) && (
                              <div className="font-mono text-[10.5px] opacity-75 tabular-nums break-words">
                                {(hasCustomBell || isModifiedMobile) ? `${entry.start} – ${entry.end}` : ''}
                                {(hasCustomBell || isModifiedMobile) && !isFree && !isEmpty && slot?.room ? ' · ' : ''}
                                {!isFree && !isEmpty && slot?.room ? slot.room : ''}
                              </div>
                            )}

                            {(cellMats.length > 0 || cellNotes.length > 0) && (
                              <div className="flex flex-wrap gap-1.5 mt-1 min-w-0">
                                {cellMats.length > 0 && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/15 text-[10.5px] font-mono font-bold tabular-nums shrink-0">
                                    <Icon name="backpack" size={12} />
                                    {cellMats.length}
                                  </span>
                                )}
                                {cellNotes.filter(n => !(isTask(n) && n.done)).map(n => (
                                  <span
                                    key={n.id}
                                    data-testid={`mobile-cell-note-badge-${n.id}`}
                                    className="inline-block px-2.5 py-1 rounded-lg text-[11px] font-medium leading-snug max-w-full min-w-0 whitespace-normal break-words"
                                    style={{
                                      background: isTask(n) ? `var(--${n.kind}-container)` : 'var(--surface-container-lowest)',
                                      color: isTask(n) ? `var(--on-${n.kind}-container)` : 'var(--on-surface)',
                                    }}
                                  >
                                    {isTask(n) ? `${TASK_KINDS[n.kind].short}: ` : ''}{n.content}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>

                        {hasCustomBell && gap >= 5 && (
                          <div className="grid grid-cols-[44px_1fr] gap-2.5 items-center">
                            <div className="flex justify-center text-on-surface-variant">
                              <Icon name="coffee" size={15} />
                            </div>
                            <div className="min-w-0 rounded-full bg-tertiary-container text-on-tertiary-container px-3.5 py-1.5 flex items-center justify-between gap-2 font-mono text-[10.5px] font-semibold tabular-nums">
                              <span className="truncate">INTERVALLO · {entry.end}–{nextEntry.start}</span>
                              <span className="shrink-0 whitespace-nowrap">{gap} min</span>
                            </div>
                          </div>
                        )}
                      </Fragment>
                    );
                  })}
                </motion.div>
              )}
              </AnimatePresence>
            </div>

            {/* DESKTOP WEEKLY VIEW (>= lg): Full Table Grid */}
            <div className="hidden lg:block overflow-x-auto pb-2">
              <div
                className="grid gap-1.5"
                style={{
                  gridTemplateColumns: `${hasCustomBell ? 92 : 68}px repeat(${days.length}, minmax(124px, 1fr))`,
                }}
              >
                <div className="rounded-xl bg-surface-container-low border border-outline-variant/70 flex items-center justify-center font-mono text-[10.5px] font-bold tracking-wider text-on-surface-variant">
                  ORA
                </div>

                {days.map(day => {
                  const vac = getVacationForDay(day);
                  const dayDate = weekDates[day];
                  const isTodayCol = dayDate === todayStr;
                  const dayTl = weekTimelines[day];
                  const hasDayChange = Boolean(dayTl?.hasChange);
                  return (
                    <div
                      key={day}
                      className={`rounded-xl py-2.5 px-2 text-center relative overflow-hidden border ${
                        vac
                          ? 'border-outline-variant'
                          : isTodayCol
                            ? 'bg-primary-container text-on-primary-container border-primary/35'
                            : 'bg-surface-container-low text-on-surface border-outline-variant/70'
                      }`}
                      style={vac ? { background: `color-mix(in srgb, ${vac.color} 16%, var(--surface-container-lowest))` } : undefined}
                    >
                      {vac && (
                        <div className="absolute top-0 inset-x-0 h-1" style={{ background: vac.color }} />
                      )}
                      <div
                        className="font-mono text-xs font-bold tracking-wider"
                        style={vac ? { color: vac.color } : undefined}
                      >
                        {day.slice(0, 3).toUpperCase()}
                      </div>
                      {dayDate && (
                        <div
                          className="font-mono text-[10px] opacity-80 mt-0.5 tabular-nums"
                          style={vac ? { color: vac.color } : undefined}
                        >
                          {fromIso(dayDate).toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit' })}
                        </div>
                      )}
                      {hasDayChange && !vac && (
                        <button
                          type="button"
                          onClick={() => setScheduleChangeModal({ dateIso: dayDate, editingChange: dayTl.changes[0] || null })}
                          className="mt-1 inline-flex items-center gap-0.5 font-mono text-[9.5px] font-bold px-1.5 py-0.5 rounded-full bg-tertiary-container text-on-tertiary-container hover:brightness-95 transition-all tabular-nums"
                          title="Modifica variazione orario"
                        >
                          <Icon name="schedule" size={11} />
                          <span>
                            {dayTl.allSkipped
                              ? 'Annullata'
                              : dayTl.exitChange
                                ? `Usc. ${dayTl.effectiveLastBellTime}`
                                : `Entr. ${dayTl.effectiveFirstBellTime}`}
                          </span>
                        </button>
                      )}
                      {vac && (
                        <div
                          className="font-mono text-[9px] font-bold mt-0.5 truncate px-1"
                          style={{ color: vac.color }}
                        >
                          🏖️ {vac.name}
                        </div>
                      )}
                    </div>
                  );
                })}

                {hours.map((hour, hIdx) => {
                  const bellEntry = hasCustomBell ? getBellEntryForHour(bellCfg, hour) : null;
                  const nextHour = hours[hIdx + 1];
                  const breakRow = hasCustomBell && nextHour ? getWeeklyBreakRow(bellCfg, days, hour, nextHour) : null;
                  const isLiveRow = currentLiveHour === hour;
                  return (
                    <Fragment key={hour}>
                      <div
                        data-live-hour={isLiveRow ? 'true' : undefined}
                        className={`rounded-2xl flex flex-col items-center justify-center gap-0.5 px-1.5 py-2 relative min-h-[76px] group border transition-colors ${
                          isLiveRow
                            ? 'bg-primary-container text-on-primary-container border-primary/50 shadow-sm'
                            : 'bg-surface-container-low border-outline-variant/70'
                        }`}
                      >
                        <span className={`font-mono text-sm font-bold tabular-nums leading-none ${isLiveRow ? 'text-on-primary-container' : 'text-on-surface'}`}>
                          {hour}ª
                        </span>
                        {bellEntry && (
                          <span className={`font-mono text-[10.5px] tabular-nums mt-0.5 ${isLiveRow ? 'text-on-primary-container font-semibold' : 'text-on-surface-variant'}`}>
                            {bellEntry.start}–{bellEntry.end}
                          </span>
                        )}
                        <button
                          type="button"
                          className="hhb absolute top-1 right-1 w-5 h-5 rounded-full bg-surface-container-highest text-on-surface-variant flex items-center justify-center opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity"
                          onClick={() => toggleHideHour(hour)}
                          title={`Nascondi ora ${hour}`}
                          aria-label={`Nascondi ora ${hour}`}
                        >
                          <Icon name="close" size={12} />
                        </button>
                      </div>

                      {days.map(day => {
                        const slot = getSlot(day, hour);
                        const cellNotes = filterCellNotesForWeek(notes, {
                          day, hour, weekStartIso: weekBounds.startIso, weekEndIso: weekBounds.endIso,
                        });
                        const cellSubs = filterCellSubsForWeek(substitutions, {
                          day, hour, weekStartIso: weekBounds.startIso, weekEndIso: weekBounds.endIso,
                        }).filter(s => !isScheduleChangeSub(s));
                        const cellMaterials = slot?.slot_type !== 'free' && slot?.subject
                          ? getMaterialsForSlot({ subject: slot.subject, day, hour, materials })
                          : [];
                        const isOver = dragOver?.day === day && dragOver?.hour === hour;
                        const isDragging = dragFrom?.day === day && dragFrom?.hour === hour;
                        const dayTl = weekTimelines[day];
                        const resolvedEntry = dayTl?.entries?.find(e => e.hour === hour);
                        const dayEntry = resolvedEntry || (hasCustomBell ? getBellEntryForHour(bellCfg, hour, day) : null);
                        const bellTimeLabel = dayEntry && (
                          resolvedEntry?.modified
                          || (bellEntry && (dayEntry.start !== bellEntry.start || dayEntry.end !== bellEntry.end))
                        )
                          ? `${dayEntry.start}–${dayEntry.end}`
                          : null;

                        const isCurrentCell = weekOffset === 0 && day === todayDayLabel && currentLiveHour === hour;

                        return (
                          <TimetableCell
                            key={`${day}-${hour}`}
                            day={day}
                            hour={hour}
                            slot={slot}
                            cellNotes={cellNotes}
                            cellSubs={cellSubs}
                            cellMaterials={cellMaterials}
                            bellTimeLabel={bellTimeLabel}
                            isLocked={isLocked}
                            isDragOver={isOver}
                            isDragging={isDragging}
                            isCurrentHour={isCurrentCell}
                            isSkipped={Boolean(resolvedEntry?.skipped)}
                            skipLabel={resolvedEntry?.skipLabel || null}
                            vacation={getVacationForDay(day)}
                            onExpand={() => setDetails({
                              day,
                              hour,
                              iso: weekDates[day] || null,
                              weekRange: { start: weekBounds.startIso, end: weekBounds.endIso },
                            })}
                            onClick={() => openCell(day, hour)}
                            onDragStart={() => setDragFrom({ day, hour })}
                            onDragOver={() => setDragOver({ day, hour })}
                            onDragLeave={() => setDragOver(null)}
                            onDrop={() => {
                              if (dragFrom) handleSwap(dragFrom, { day, hour });
                              setDragFrom(null);
                              setDragOver(null);
                            }}
                          />
                        );
                      })}

                      {breakRow && (
                        <>
                          <div
                            data-testid={`week-break-${hour}`}
                            className="rounded-lg bg-surface-container-low flex items-center justify-center min-h-[28px] text-on-surface-variant"
                          >
                            <Icon name="coffee" size={15} />
                          </div>
                          {breakRow.allUniform ? (
                            <div
                              data-testid={`week-break-uniform-${hour}`}
                              style={{ gridColumn: `2 / span ${days.length}` }}
                              className="rounded-lg bg-tertiary-container text-on-tertiary-container flex items-center justify-center px-3 py-1 min-h-[28px] font-mono text-[10.5px] font-bold tracking-[0.04em] tabular-nums"
                            >
                              INTERVALLO · {breakRow.uniformBreak.start}–{breakRow.uniformBreak.end} · {breakRow.uniformBreak.minutes} min
                            </div>
                          ) : (
                            days.map(day => {
                              const br = breakRow.byDay[day];
                              return (
                                <div
                                  key={`week-br-${day}-${hour}`}
                                  data-testid={br ? `week-break-${day}-${hour}` : undefined}
                                  className={`rounded-lg flex items-center justify-center min-h-[28px] px-2 py-1 font-mono text-[10px] font-semibold tabular-nums truncate ${
                                    br
                                      ? 'bg-tertiary-container text-on-tertiary-container'
                                      : 'bg-surface-container-low text-on-surface-variant/45'
                                  }`}
                                >
                                  {br ? `Pausa ${br.start}–${br.end}` : '·'}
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
            </DirectionalSlide>
          </motion.div>
        )}
          </AnimatePresence>
        )}
          </motion.div>
        </AnimatePresence>
      </main>

      {/* Mobile Fixed Bottom Navigation Bar (< lg, 64px) */}
      <nav
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 h-16 bg-surface-container-lowest/95 backdrop-blur-md border-t border-outline-variant grid grid-cols-5"
        aria-label="Navigazione mobile"
      >
        {navItems.map(item => (
          <button
            key={item.id}
            type="button"
            onClick={item.onClick}
            aria-pressed={item.active}
            className={`relative flex flex-col items-center justify-center gap-0.5 text-[10px] px-0.5 transition-colors whitespace-nowrap ${
              item.active ? 'text-primary font-semibold' : 'text-on-surface-variant font-medium'
            }`}
          >
            {item.active && (
              <SlidingPill
                layoutId="mobile-nav-pill"
                className="absolute top-1.5 inset-x-3 h-7 rounded-full bg-secondary-container/75"
              />
            )}
            <span className="relative z-10 inline-flex">
              <Icon name={item.icon} size={21} filled={item.active} />
              {item.badge > 0 && (
                <span
                  data-testid={`mobile-nav-badge-${item.id}`}
                  className={`absolute -top-1 -right-2 font-mono text-[9px] font-bold px-1 min-w-[15px] h-[15px] leading-none rounded-full flex items-center justify-center tabular-nums ${
                    item.badgeTone === 'error'
                      ? 'bg-error text-on-error'
                      : 'bg-primary text-on-primary'
                  }`}
                >
                  {item.badge > 9 ? '9+' : item.badge}
                </span>
              )}
            </span>
            <span className="relative z-10">{item.label}</span>
          </button>
        ))}
      </nav>

      {/* Quick Add FAB */}
      <AnimatePresence>
        {fabOpen && (
          <motion.div
            key="fab-scrim"
            className="fab-scrim"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16, ease: EASE_OUT }}
            onClick={() => setFabOpen(false)}
          />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {fabOpen && (
          <motion.div
            key="fab-menu"
            className="fab-menu"
            initial="hidden"
            animate="visible"
            exit="exit"
            variants={{
              hidden: {},
              visible: { transition: { staggerChildren: 0.03, staggerDirection: -1 } },
              exit: { transition: { staggerChildren: 0.02 } },
            }}
          >
            <motion.button
              type="button"
              variants={{
                hidden: { opacity: 0, y: 12, scale: 0.92 },
                visible: { opacity: 1, y: 0, scale: 1, transition: SPRING_SNAPPY },
                exit: { opacity: 0, y: 8, scale: 0.94, transition: { duration: 0.12 } },
              }}
              whileTap={{ scale: 0.96 }}
              className="fab-menu-item"
              onClick={() => { setFabOpen(false); openAssistantModal(); }}
            >
              <span className="icon-circle" style={{ background: 'var(--primary-container)', color: 'var(--on-primary-container)' }}>
                <Icon name="smart_toy" size={18} />
              </span>
              Assistente AI
            </motion.button>
            <motion.button
              type="button"
              variants={{
                hidden: { opacity: 0, y: 12, scale: 0.92 },
                visible: { opacity: 1, y: 0, scale: 1, transition: SPRING_SNAPPY },
                exit: { opacity: 0, y: 8, scale: 0.94, transition: { duration: 0.12 } },
              }}
              whileTap={{ scale: 0.96 }}
              className="fab-menu-item"
              onClick={() => { setFabOpen(false); setShowQuickGrade(true); }}
            >
              <span className="icon-circle" style={{ background: 'var(--success-container)', color: 'var(--on-success-container)' }}>
                <Icon name="school" size={18} />
              </span>
              Nuovo voto
            </motion.button>
            {['test', 'homework', 'note'].map(k => (
              <motion.button
                key={k}
                type="button"
                variants={{
                  hidden: { opacity: 0, y: 12, scale: 0.92 },
                  visible: { opacity: 1, y: 0, scale: 1, transition: SPRING_SNAPPY },
                  exit: { opacity: 0, y: 8, scale: 0.94, transition: { duration: 0.12 } },
                }}
                whileTap={{ scale: 0.96 }}
                className="fab-menu-item"
                onClick={() => { setFabOpen(false); setQuickAdd(k); }}
              >
                <span
                  className="icon-circle"
                  style={k === 'note' ? undefined : {
                    background: `var(--${k}-container)`, color: `var(--on-${k}-container)` }}
                >
                  <Icon name={TASK_KINDS[k].icon} size={18} />
                </span>
                {TASK_KINDS[k].label}
              </motion.button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
      <motion.button
        type="button"
        whileTap={{ scale: 0.92 }}
        className={`fab${fabOpen ? ' open' : ''}`}
        onClick={() => setFabOpen(o => !o)}
        title="Aggiungi"
        aria-label="Aggiungi"
      >
        <motion.span
          animate={{ rotate: fabOpen ? 135 : 0 }}
          transition={SPRING_SNAPPY}
          className="inline-flex items-center justify-center"
        >
          <Icon name="add" size={26} />
        </motion.span>
      </motion.button>

      <AnimatePresence>
        {details && (
          <DetailsModal
            key={`details-${details.day}-${details.hour}-${details.iso || ''}`}
            day={details.day} hour={details.hour} iso={details.iso} weekRange={details.weekRange || null}
            slots={slots} notes={notes} attachments={attachments} substitutions={substitutions} materials={materials}
            onClose={() => setDetails(null)}
            onToggleTask={handleToggleTask}
            onEditNote={n => { setDetails(null); setQuickEditTask(n); }}
            onRegisterGrade={openGradeFromTest}
            onPreviewAttachment={setPreviewAttachment}
            onEdit={() => { const { day, hour } = details; setDetails(null); openCell(day, hour, 'notes'); }}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {(quickAdd || quickEditTask) && (
          <QuickAddModal
            key={quickEditTask
              ? `edit-${quickEditTask.id}`
              : `add-${typeof quickAdd === 'string' ? quickAdd : quickAdd?.kind}-${typeof quickAdd === 'object' ? quickAdd?.subject || '' : ''}`}
            initialKind={typeof quickAdd === 'string' ? quickAdd : (quickAdd?.kind || 'homework')}
            initialSubject={typeof quickAdd === 'object' && quickAdd ? (quickAdd.subject || '') : ''}
            initialTask={quickEditTask}
            schoolDays={days}
            hours={hours}
            hiddenHours={hiddenHours}
            slots={slots}
            attachments={attachments}
            onClose={() => { setQuickAdd(null); setQuickEditTask(null); }}
            onAdd={handleAddNote}
            onAddBatch={handleAddNotesBatch}
            onEdit={handleEditNote}
            onDelete={handleDeleteNote}
            onRegisterGrade={openGradeFromTest}
            onUploadAttachments={handleUploadAttachments}
            onDeleteAttachment={handleDeleteAttachment}
            onPreviewAttachment={setPreviewAttachment}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {selectedCell && (
          <CellModal
            key={`cell-${selectedCell.day}-${selectedCell.hour}`}
            cell={selectedCell}
            hours={hours}
            schoolDays={days}
            hiddenHours={hiddenHours}
            slots={slots}
            defaultDate={weekOffset > 0 ? weekDates[selectedCell.day] : todayIso()}
            isLocked={isLocked}
            notes={notes}
            attachments={attachments}
            substitutions={substitutions}
            materials={materials}
            settings={settings}
            vacations={vacations}
            packedItems={packedItems}
            extraHours={extraHours}
            initialTab={modalInitialTab}
            initialEditNoteId={modalInitialEditNoteId}
            onClose={() => { setSelectedCell(null); setModalInitialTab(null); setModalInitialEditNoteId(null); }}
            onSave={handleSave}
            onDelete={handleDeleteSlot}
            onAddNote={handleAddNote}
            onEditNote={handleEditNote}
            onDeleteNote={handleDeleteNote}
            onToggleTask={handleToggleTask}
            onUploadAttachments={handleUploadAttachments}
            onDeleteAttachment={handleDeleteAttachment}
            onPreviewAttachment={setPreviewAttachment}
            onAddSub={handleAddSub}
            onEditSub={handleEditSub}
            onDeleteSub={handleDeleteSub}
            onAddMaterial={handleAddMaterial}
            onUpdateMaterial={handleUpdateMaterial}
            onDeleteMaterial={handleDeleteMaterial}
            onTogglePack={handleTogglePack}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {previewAttachment && (
          <FilePreviewModal
            key={`preview-${previewAttachment.id}`}
            attachment={previewAttachment}
            onClose={() => setPreviewAttachment(null)}
            onDelete={handleDeleteAttachment}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showSettings && (
          <SettingsPanel
            key="settings-panel"
            onClose={() => setShowSettings(false)}
            onReset={resetSetup}
            onExport={handleExport}
            onImport={handleImportFile}
            isLocked={isLocked}
            onToggleLock={toggleLock}
            theme={theme}
            onThemeChange={onThemeChange}
            fileRef={fileInputRef}
            hiddenHours={hiddenHours}
            onRestoreHour={toggleHideHour}
            avatarColor={avatarColor}
            onAvatarColorChange={handleAvatarColorChange}
            shareToken={shareToken}
            onCreateShare={handleCreateShare}
            onDeleteShare={handleDeleteShare}
            onLogout={onLogout}
            vacations={vacations}
            onAddVacation={handleAddVacation}
            onEditVacation={handleEditVacation}
            onDeleteVacation={handleDeleteVacation}
            storageStats={storageStats}
            initialTab={settingsTab}
            bellSchedule={settings?.bellSchedule || []}
            schoolDays={days}
            maxHour={maxHour}
            onSaveBellSchedule={handleSaveBellSchedule}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showAssistant && (
          <AssistantModal
            key="assistant-modal"
            username={user?.username}
            mode={assistantMode}
            onModeChange={setAssistantMode}
            onClose={() => {
              setShowAssistant(false);
              setAssistantMode('modal');
            }}
            onApplyBundle={handleAssistantMutated}
            onUndoSnapshot={handleUndoAiSnapshot}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showQuickGrade && (
          <GradeModal
            key={`quick-grade-${quickGradeDraft ? `${quickGradeDraft.subject}-${quickGradeDraft.grade_date}-${quickGradeDraft.note}` : 'new'}`}
            initialGrade={quickGradeDraft}
            defaultPeriod={getCurrentSchoolPeriod()}
            slots={slots}
            onClose={() => { setShowQuickGrade(false); setQuickGradeDraft(null); }}
            onSave={async (data) => {
              await handleAddGrade(data);
              setShowQuickGrade(false);
              setQuickGradeDraft(null);
            }}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showQuickSearch && (
          <QuickSearchModal
            key="quick-search-modal"
            slots={slots}
            notes={notes}
            grades={grades}
            onClose={() => setShowQuickSearch(false)}
            onSelectNote={(n) => {
              if (n.day && n.hour) {
                if (n.note_date) {
                  setWeekOffset(getWeekOffsetForIso(n.note_date));
                }
                openCell(n.day, n.hour, 'notes', n.id);
              } else {
                chooseView('tasks');
              }
            }}
            onSelectSubject={(subjectName) => {
              const match = slots.find(s => normalizeSubject(s.subject) === normalizeSubject(subjectName));
              if (match) {
                chooseView('week');
                openCell(match.day, match.hour, 'edit');
              } else {
                chooseView('week');
              }
            }}
            onQuickAction={(action) => {
              if (action === 'ai') openAssistantModal();
              else if (action === 'grade') setShowQuickGrade(true);
              else setQuickAdd(action);
            }}
            onNavigate={(targetView) => chooseView(targetView)}
          />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {scheduleChangeModal && (
          <ScheduleChangeModal
            key="schedule-change-modal"
            initialDate={scheduleChangeModal.dateIso}
            editingChange={scheduleChangeModal.editingChange}
            settings={settings}
            hours={hours}
            substitutions={substitutions}
            onClose={() => setScheduleChangeModal(null)}
            onSave={handleSaveScheduleChange}
            onDelete={async (id) => {
              await handleDeleteSub(id);
            }}
          />
        )}
      </AnimatePresence>
    </div>
  );
}