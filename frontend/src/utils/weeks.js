import { addDays, fromIso, mondayOf, toIso } from './dates.js';

const WEEK_ORDER = ['Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì', 'Sabato', 'Domenica'];

/**
 * Calcola le date ISO (YYYY-MM-DD) della settimana con offset rispetto a baseDate
 * (0 = settimana corrente, +1 = prossima, -1 = scorsa).
 */
export function getWeekBounds(weekOffset = 0, baseDate = new Date()) {
  const baseMonday = mondayOf(baseDate);
  const monday = addDays(baseMonday, weekOffset * 7);
  const datesByDay = {};
  WEEK_ORDER.forEach((day, idx) => {
    datesByDay[day] = toIso(addDays(monday, idx));
  });
  return {
    startIso: datesByDay['Lunedì'],
    endIso: datesByDay['Domenica'],
    datesByDay,
  };
}

/**
 * Restituisce l'offset settimanale intero di una data ISO rispetto alla settimana di baseDate.
 */
export function getWeekOffsetForIso(iso, baseDate = new Date()) {
  if (!iso || typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const targetMonday = mondayOf(fromIso(iso));
  const currentMonday = mondayOf(baseDate);
  if (Number.isNaN(targetMonday.getTime())) return null;
  const diffDays = Math.round((targetMonday - currentMonday) / 86400000);
  return Math.round(diffDays / 7);
}

/**
 * Formatta l'intervallo di date visibile nella settimana (es. "14 – 18 dic" o "30 nov – 04 dic").
 */
export function formatWeekRange(datesByDay, schoolDays = [], baseDate = new Date()) {
  const ordered = schoolDays.length > 0
    ? WEEK_ORDER.filter(d => schoolDays.includes(d))
    : WEEK_ORDER.slice(0, 5);
  const firstDay = ordered[0] || 'Lunedì';
  const lastDay = ordered[ordered.length - 1] || 'Venerdì';
  const startIso = datesByDay[firstDay] || datesByDay['Lunedì'];
  const endIso = datesByDay[lastDay] || datesByDay['Domenica'];
  if (!startIso || !endIso) return '';

  const s = fromIso(startIso);
  const e = fromIso(endIso);
  const sameYear = s.getFullYear() === e.getFullYear();
  const sameMonth = sameYear && s.getMonth() === e.getMonth();
  const showYear = s.getFullYear() !== baseDate.getFullYear() || e.getFullYear() !== baseDate.getFullYear();

  const dStart = String(s.getDate()).padStart(2, '0');
  const dEnd = String(e.getDate()).padStart(2, '0');
  const mStart = s.toLocaleDateString('it-IT', { month: 'short' }).replace('.', '');
  const mEnd = e.toLocaleDateString('it-IT', { month: 'short' }).replace('.', '');

  if (sameMonth) {
    return `${dStart} – ${dEnd} ${mEnd}${showYear ? ` ${e.getFullYear()}` : ''}`;
  }
  if (sameYear) {
    return `${dStart} ${mStart} – ${dEnd} ${mEnd}${showYear ? ` ${e.getFullYear()}` : ''}`;
  }
  return `${dStart} ${mStart} ${s.getFullYear()} – ${dEnd} ${mEnd} ${e.getFullYear()}`;
}

/**
 * Etichetta leggibile relativa all'offset della settimana visualizzata.
 */
export function getWeekRelativeLabel(weekOffset = 0) {
  if (weekOffset === 0) return 'Questa settimana';
  if (weekOffset === 1) return 'Settimana prossima';
  if (weekOffset === -1) return 'Settimana scorsa';
  if (weekOffset > 1) return `Tra ${weekOffset} settimane`;
  return `${Math.abs(weekOffset)} settimane fa`;
}

/**
 * Filtra le note/compiti/verifiche di una cella per una specifica settimana:
 * - le note senza data (ricorrenti) restano visibili in ogni settimana;
 * - le note/compiti/verifiche con data appaiono solo nella settimana che contiene note_date.
 */
export function filterCellNotesForWeek(notes = [], { day, hour, weekStartIso, weekEndIso }) {
  return notes.filter(n =>
    n.day === day
    && n.hour === hour
    && (!n.note_date || (n.note_date >= weekStartIso && n.note_date <= weekEndIso))
  );
}

/**
 * Filtra le supplenze di una cella per una specifica settimana.
 */
export function filterCellSubsForWeek(substitutions = [], { day, hour, weekStartIso, weekEndIso }) {
  return substitutions.filter(s =>
    s.day === day
    && s.hour <= hour
    && (s.hour_to || s.hour) >= hour
    && (!s.sub_date || (s.sub_date >= weekStartIso && s.sub_date <= weekEndIso))
  );
}
