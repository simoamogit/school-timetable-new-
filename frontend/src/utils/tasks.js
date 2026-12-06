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
