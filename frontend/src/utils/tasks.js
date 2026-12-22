import { addDays, dayName, fromIso, toIso } from './dates.js';
import { normalizeSubject } from './materials.js';

const WEEK_ORDER = ['Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì', 'Sabato', 'Domenica'];

/**
 * Restituisce il nome del giorno della settimana italiano ("Lunedì", "Martedì", ...)
 * a partire da una stringa ISO YYYY-MM-DD, oppure null se assente/non valida.
 */
export function getDayFromIso(iso) {
  if (!iso || typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const dt = fromIso(iso);
  if (Number.isNaN(dt.getTime())) return null;
  return dayName(dt);
}

/**
 * Prima data ISO (>= fromDate) che cade nel giorno della settimana indicato.
 */
export function nextDateForDay(targetDay, fromDate = new Date()) {
  if (!targetDay) return '';
  for (let i = 0; i < 7; i++) {
    const d = addDays(fromDate, i);
    if (dayName(d) === targetDay) return toIso(d);
  }
  return '';
}

/**
 * Giorni della settimana in cui è presente una determinata materia nell'orario.
 */
export function getSubjectDays({ subject, slots = [], hiddenHours = [], schoolDays = [] }) {
  const norm = normalizeSubject(subject);
  if (!norm) return [];
  const daysSet = new Set();
  for (const s of slots) {
    if (s.slot_type === 'free') continue;
    if (hiddenHours.includes(s.hour)) continue;
    if (schoolDays.length > 0 && !schoolDays.includes(s.day)) continue;
    if (normalizeSubject(s.subject) === norm) {
      daysSet.add(s.day);
    }
  }
  return WEEK_ORDER.filter(d => daysSet.has(d));
}

/**
 * Trova tutte le ore di una materia in un determinato giorno della settimana,
 * ordinate per numero d'ora crescente. Esclude le ore libere e, se esistono ore
 * visibili, esclude le ore nascoste.
 */
export function findSubjectSlotsOnDay({ subject, day, slots = [], hiddenHours = [] }) {
  const norm = normalizeSubject(subject);
  if (!norm || !day) return [];

  const allMatches = slots
    .filter(s => s.day === day && s.slot_type !== 'free' && normalizeSubject(s.subject) === norm)
    .sort((a, b) => a.hour - b.hour);

  const visibleMatches = allMatches.filter(s => !hiddenHours.includes(s.hour));
  return visibleMatches.length > 0 ? visibleMatches : allMatches;
}

/**
 * Determina automaticamente giorno della settimana e ora in tabella per un
 * compito/verifica/nota a partire dalla data scelta e dal nome della materia.
 */
export function resolveTaskPlacement({
  dateIso = '',
  subject = '',
  currentDay = '',
  currentHour = null,
  schoolDays = [],
  slots = [],
  hiddenHours = [],
  availableHours = [],
}) {
  const derivedDay = dateIso ? getDayFromIso(dateIso) : (currentDay || schoolDays[0] || '');
  const isSchoolDay = !derivedDay || schoolDays.length === 0 || schoolDays.includes(derivedDay);

  const matchingSlots = findSubjectSlotsOnDay({
    subject,
    day: derivedDay,
    slots,
    hiddenHours,
  });
  const matchingHours = matchingSlots.map(s => s.hour);
  const subjectFoundOnDay = matchingHours.length > 0;

  let hour;
  if (subjectFoundOnDay) {
    const keepExisting = currentHour != null
      && derivedDay === currentDay
      && matchingHours.includes(Number(currentHour));
    hour = keepExisting ? Number(currentHour) : matchingHours[0];
  } else {
    const fallbackHour = availableHours.length > 0 ? availableHours[0] : 1;
    hour = currentHour != null ? Number(currentHour) : fallbackHour;
  }

  return {
    day: derivedDay || '',
    hour,
    matchingHours,
    subjectFoundOnDay,
    isSchoolDay,
  };
}

/**
 * Restituisce la materia associata a una nota/compito/verifica:
 * preferisce lo slot attuale se la materia salvata coincide o non è presente,
 * altrimenti mantiene la materia esplicita della nota.
 */
export function getNoteSubject(note, slots = []) {
  if (!note) return '';
  if (note.subject && String(note.subject).trim()) return String(note.subject).trim();
  const slot = slots.find(s => s.day === note.day && s.hour === note.hour && s.slot_type !== 'free');
  return slot?.subject ? String(slot.subject).trim() : '';
}

/**
 * Restituisce le prossime date ISO (a partire da domani) in cui la materia
 * selezionata è effettivamente in orario (oppure i prossimi giorni scolastici se
 * la materia non ha slot assegnati).
 */
export function getUpcomingLessonDates({
  subject = '',
  slots = [],
  hiddenHours = [],
  schoolDays = [],
  fromDate = new Date(),
  limit = 4,
  minDaysAhead = 1,
  maxLookahead = 21,
}) {
  const norm = normalizeSubject(subject);
  const subjectHasSlots = norm
    ? getSubjectDays({ subject, slots, hiddenHours, schoolDays }).length > 0
    : false;
  const tomorrowIso = toIso(addDays(fromDate, 1));
  const out = [];

  for (let i = minDaysAhead; i <= maxLookahead && out.length < limit; i++) {
    const dt = addDays(fromDate, i);
    const iso = toIso(dt);
    const day = dayName(dt);
    if (schoolDays.length > 0 && !schoolDays.includes(day)) continue;

    if (subjectHasSlots) {
      const matches = findSubjectSlotsOnDay({ subject, day, slots, hiddenHours });
      if (matches.length === 0) continue;
      out.push({
        iso,
        day,
        hours: matches.map(m => m.hour),
        isTomorrow: iso === tomorrowIso,
      });
    } else {
      out.push({
        iso,
        day,
        hours: [],
        isTomorrow: iso === tomorrowIso,
      });
    }
  }
  return out;
}

/**
 * Prima data utile (da domani in poi) per fissare un compito o una verifica
 * della materia indicata.
 */
export function nextLessonDate({
  subject = '',
  slots = [],
  hiddenHours = [],
  schoolDays = [],
  fromDate = new Date(),
  minDaysAhead = 1,
}) {
  const upcoming = getUpcomingLessonDates({
    subject,
    slots,
    hiddenHours,
    schoolDays,
    fromDate,
    limit: 1,
    minDaysAhead,
  });
  if (upcoming.length > 0) return upcoming[0].iso;
  return toIso(addDays(fromDate, minDaysAhead));
}

const isTaskItem = n => !!n && (n.kind === 'homework' || n.kind === 'test');

export function sortTasksByUrgency(a, b) {
  const da = a.note_date || '9999-99-99';
  const db = b.note_date || '9999-99-99';
  if (da !== db) return da.localeCompare(db);
  const ka = a.kind === 'test' ? 0 : 1;
  const kb = b.kind === 'test' ? 0 : 1;
  if (ka !== kb) return ka - kb;
  return (a.hour || 99) - (b.hour || 99);
}

/**
 * Raggruppa i compiti e le verifiche attivi (!done) per orizzonte temporale:
 * scaduti (in ritardo), oggi, domani, questa settimana, prossimamente, senza data.
 */
export function groupTasksByHorizon(notes = [], { todayIso, tomorrowIso, weekEndIso }) {
  const buckets = {
    overdue: [],
    today: [],
    tomorrow: [],
    thisWeek: [],
    later: [],
    undated: [],
  };

  const active = notes.filter(n => isTaskItem(n) && !n.done).sort(sortTasksByUrgency);
  for (const n of active) {
    if (!n.note_date) {
      buckets.undated.push(n);
    } else if (n.note_date < todayIso) {
      buckets.overdue.push(n);
    } else if (n.note_date === todayIso) {
      buckets.today.push(n);
    } else if (n.note_date === tomorrowIso) {
      buckets.tomorrow.push(n);
    } else if (weekEndIso && n.note_date <= weekEndIso) {
      buckets.thisWeek.push(n);
    } else {
      buckets.later.push(n);
    }
  }
  return buckets;
}

/**
 * Statistiche rapide su compiti e verifiche per badge di navigazione e intestazioni.
 */
export function summarizeTasks(notes = [], { todayIso, tomorrowIso }) {
  let todoCount = 0;
  let doneCount = 0;
  let overdueCount = 0;
  let dueTodayCount = 0;
  let dueTomorrowCount = 0;
  let testsCount = 0;
  let homeworkCount = 0;

  for (const n of notes) {
    if (!isTaskItem(n)) continue;
    if (n.done) {
      doneCount++;
      continue;
    }
    todoCount++;
    if (n.kind === 'test') testsCount++;
    else homeworkCount++;
    if (n.note_date) {
      if (n.note_date < todayIso) overdueCount++;
      else if (n.note_date === todayIso) dueTodayCount++;
      else if (n.note_date === tomorrowIso) dueTomorrowCount++;
    }
  }

  return {
    todoCount,
    doneCount,
    overdueCount,
    dueTodayCount,
    dueTomorrowCount,
    urgentCount: overdueCount + dueTodayCount + dueTomorrowCount,
    testsCount,
    homeworkCount,
  };
}

function nextSchoolDayAfter({ baseIso, schoolDays = [], maxLookahead = 14 }) {
  const baseDate = baseIso ? fromIso(baseIso) : new Date();
  for (let i = 1; i <= maxLookahead; i++) {
    const dt = addDays(baseDate, i);
    const d = dayName(dt);
    if (!schoolDays.length || schoolDays.includes(d)) {
      return toIso(dt);
    }
  }
  return toIso(addDays(baseDate, 1));
}

/**
 * Calcola la nuova data (e ora/giorno in tabella) per spostare rapidamente un compito:
 * - mode = 'next_day': giorno scolastico successivo (da oggi se scaduto/senza data, altrimenti dopo note_date)
 * - mode = 'next_lesson': prossima lezione reale della materia (dopo oggi se scaduto/senza data, altrimenti dopo note_date)
 */
export function computeRescheduleTarget({
  task,
  mode = 'next_lesson',
  slots = [],
  hiddenHours = [],
  schoolDays = [],
  availableHours = [],
  todayIso: todayStr = toIso(new Date()),
}) {
  if (!task) return null;
  const subj = getNoteSubject(task, slots);
  const currentIso = task.note_date || '';
  const anchorIso = currentIso && currentIso >= todayStr ? currentIso : todayStr;
  const anchorDate = fromIso(anchorIso);

  const targetIso = mode === 'next_day'
    ? nextSchoolDayAfter({ baseIso: anchorIso, schoolDays })
    : nextLessonDate({
        subject: subj,
        slots,
        hiddenHours,
        schoolDays,
        fromDate: anchorDate,
        minDaysAhead: 1,
      });

  const placement = resolveTaskPlacement({
    dateIso: targetIso,
    subject: subj,
    currentDay: task.day,
    currentHour: task.hour,
    schoolDays,
    slots,
    hiddenHours,
    availableHours,
  });

  return {
    note_date: targetIso,
    day: placement.day || task.day,
    hour: placement.hour || task.hour,
    subject: subj || task.subject || null,
  };
}

export const RECURRENCE_OPTIONS = [
  { id: 'none', label: 'Mai' },
  { id: 'every_lesson', label: 'Ogni lezione' },
  { id: 'weekly', label: 'Ogni settimana' },
  { id: 'biweekly', label: 'Ogni 2 settimane' },
];

/**
 * Genera le date ISO (inclusa startIso) per un compito ricorrente:
 * - 'none': [startIso]
 * - 'weekly': stessa giornata ogni 7 giorni (se non è giorno scolastico, avanza al primo utile)
 * - 'biweekly': stessa giornata ogni 14 giorni
 * - 'every_lesson': successive lezioni della materia in orario
 */
export function generateRecurringDates({
  startIso,
  recurrence = 'none',
  count = 4,
  subject = '',
  slots = [],
  hiddenHours = [],
  schoolDays = [],
}) {
  if (!startIso || typeof startIso !== 'string') return [];
  const safeCount = Math.max(1, Math.min(12, Math.floor(Number(count) || 1)));
  if (!recurrence || recurrence === 'none' || safeCount === 1) return [startIso];

  if (recurrence === 'every_lesson') {
    const startDt = fromIso(startIso);
    const extras = getUpcomingLessonDates({
      subject,
      slots,
      hiddenHours,
      schoolDays,
      fromDate: startDt,
      limit: safeCount - 1,
      minDaysAhead: 1,
      maxLookahead: 90,
    });
    return [startIso, ...extras.map(x => x.iso)];
  }

  const stepDays = recurrence === 'biweekly' ? 14 : 7;
  const startDt = fromIso(startIso);
  const out = [startIso];
  for (let i = 1; i < safeCount; i++) {
    const candidate = addDays(startDt, stepDays * i);
    const candidateIso = toIso(candidate);
    if (!schoolDays.length || schoolDays.includes(dayName(candidate))) {
      out.push(candidateIso);
    } else {
      out.push(nextSchoolDayAfter({ baseIso: candidateIso, schoolDays }));
    }
  }
  return out;
}


