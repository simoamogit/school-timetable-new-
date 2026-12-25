// Pure formatter turning selected school tasks/tests into clean, structured text
// ready to paste into an LLM or messaging app.
import { fromIso, isTask } from './dates.js';
import { getNoteSubject, sortTasksByUrgency } from './tasks.js';

function formatReadableDate(iso) {
  if (!iso || typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
  const dt = fromIso(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  const wd = dt.toLocaleDateString('it-IT', { weekday: 'short' }).replace('.', '');
  const d = dt.toLocaleDateString('it-IT', { day: 'numeric', month: 'short' }).replace('.', '');
  return `${wd.charAt(0).toUpperCase() + wd.slice(1)} ${d}`;
}

function formatFullDateIt(iso) {
  if (!iso || typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
  const dt = fromIso(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  const dd = String(dt.getDate()).padStart(2, '0');
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const yyyy = dt.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function formatSingleTaskLine(task, { slots = [], attachmentsByNote = null, includeAttachments = true, groupBy = 'date' }) {
  const kindLabel = task.kind === 'test' ? 'VERIFICA' : 'COMPITO';
  const statusPrefix = task.done ? '[FATTO]' : '[ ]';
  const subject = getNoteSubject(task, slots);
  const dateText = formatReadableDate(task.note_date);
  const hourText = task.hour ? `${task.hour}ª ora` : '';

  const tags = [kindLabel];
  if (groupBy !== 'subject' && subject) tags.push(subject);
  if (groupBy !== 'date' && dateText) tags.push(dateText);
  if (hourText) tags.push(hourText);

  const body = String(task.content || '').trim().replace(/\s+/g, ' ');
  let line = `- ${statusPrefix} **${tags.join(' · ')}**: ${body}`;

  if (includeAttachments && attachmentsByNote) {
    const atts = attachmentsByNote instanceof Map
      ? attachmentsByNote.get(Number(task.id))
      : attachmentsByNote[Number(task.id)];
    if (Array.isArray(atts) && atts.length > 0) {
      const names = atts.map(a => a.filename).filter(Boolean).join(', ');
      if (names) line += ` *(Allegati: ${names})*`;
    }
  }

  return line;
}

/**
 * Formats an array of selected tasks into clean ordered Markdown text ready for LLMs.
 *
 * @param {Array} tasks - Selected note/task objects
 * @param {Object} options
 * @param {Array} options.slots - Timetable slots (used to resolve subject names)
 * @param {Map|Object|null} options.attachmentsByNote - Attachments grouped by note_id
 * @param {'date'|'subject'} options.groupBy - Grouping strategy
 * @param {boolean} options.includeHeader - Prepend summary header with date & counts
 * @param {boolean} options.includeAttachments - Append attached filenames when present
 * @param {string} options.todayIso - Current date in YYYY-MM-DD format
 * @param {string} options.tomorrowIso - Tomorrow date in YYYY-MM-DD format
 */
export function formatTasksForLlm(tasks = [], {
  slots = [],
  attachmentsByNote = null,
  groupBy = 'date',
  includeHeader = true,
  includeAttachments = true,
  todayIso = '',
  tomorrowIso = '',
} = {}) {
  const valid = (Array.isArray(tasks) ? tasks : []).filter(isTask);
  if (valid.length === 0) return '';

  const sorted = [...valid].sort(sortTasksByUrgency);
  const parts = [];

  if (includeHeader) {
    const hwCount = sorted.filter(t => t.kind === 'homework').length;
    const testCount = sorted.filter(t => t.kind === 'test').length;
    const summaryBits = [];
    if (hwCount > 0) summaryBits.push(`${hwCount} ${hwCount === 1 ? 'compito' : 'compiti'}`);
    if (testCount > 0) summaryBits.push(`${testCount} ${testCount === 1 ? 'verifica' : 'verifiche'}`);
    const dateSuffix = todayIso ? ` (aggiornato al ${formatFullDateIt(todayIso)})` : '';
    parts.push(`# Compiti e verifiche${dateSuffix}`);
    if (summaryBits.length > 0) {
      parts.push(`Totale: ${summaryBits.join(', ')}`);
    }
    parts.push('');
  }

  if (groupBy === 'subject') {
    const groups = new Map();
    for (const t of sorted) {
      const subj = getNoteSubject(t, slots) || 'Altro';
      if (!groups.has(subj)) groups.set(subj, []);
      groups.get(subj).push(t);
    }
    const keys = [...groups.keys()].sort((a, b) => {
      if (a === 'Altro') return 1;
      if (b === 'Altro') return -1;
      return a.localeCompare(b, 'it');
    });

    for (const subj of keys) {
      parts.push(`## ${subj}`);
      for (const t of groups.get(subj)) {
        parts.push(formatSingleTaskLine(t, { slots, attachmentsByNote, includeAttachments, groupBy: 'subject' }));
      }
      parts.push('');
    }
  } else {
    const groups = new Map();
    for (const t of sorted) {
      const dateKey = t.note_date || '__undated__';
      if (!groups.has(dateKey)) groups.set(dateKey, []);
      groups.get(dateKey).push(t);
    }
    const keys = [...groups.keys()].sort((a, b) => {
      if (a === '__undated__') return 1;
      if (b === '__undated__') return -1;
      return a.localeCompare(b);
    });

    for (const key of keys) {
      let heading;
      if (key === '__undated__') {
        heading = 'Senza data';
      } else {
        const readable = formatReadableDate(key);
        if (todayIso && key < todayIso) heading = `In ritardo — ${readable}`;
        else if (todayIso && key === todayIso) heading = `Oggi — ${readable}`;
        else if (tomorrowIso && key === tomorrowIso) heading = `Domani — ${readable}`;
        else heading = readable;
      }
      parts.push(`## ${heading}`);
      for (const t of groups.get(key)) {
        parts.push(formatSingleTaskLine(t, { slots, attachmentsByNote, includeAttachments, groupBy: 'date' }));
      }
      parts.push('');
    }
  }

  return parts.join('\n').trim();
}
