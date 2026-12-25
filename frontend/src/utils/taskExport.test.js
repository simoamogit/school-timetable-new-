import test from 'node:test';
import assert from 'node:assert/strict';
import { formatTasksForLlm } from './taskExport.js';

const SLOTS = [
  { day: 'Mercoledì', hour: 1, subject: 'Italiano', slot_type: 'lesson' },
  { day: 'Giovedì', hour: 2, subject: 'Matematica', slot_type: 'lesson' },
];

const SAMPLE_TASKS = [
  {
    id: 10,
    kind: 'homework',
    done: false,
    content: 'Esercizi pagina 42 n. 1-5',
    note_date: '2026-12-26',
    day: 'Giovedì',
    hour: 2,
    subject: '',
  },
  {
    id: 11,
    kind: 'test',
    done: false,
    content: 'Verifica sui promessi sposi',
    note_date: '2026-12-25',
    day: 'Mercoledì',
    hour: 1,
    subject: 'Italiano',
  },
  {
    id: 12,
    kind: 'homework',
    done: true,
    content: 'Riassunto capitolo 3',
    note_date: '2026-12-24',
    day: 'Martedì',
    hour: 3,
    subject: 'Storia',
  },
  {
    id: 13,
    kind: 'homework',
    done: false,
    content: 'Rivedere appunti',
    note_date: null,
    day: 'Lunedì',
    hour: 1,
    subject: 'Inglese',
  },
  {
    id: 99,
    kind: 'note',
    done: false,
    content: 'Nota non compito da ignorare',
    note_date: '2026-12-25',
  },
];

test('formatTasksForLlm returns empty string for empty or non-task input', () => {
  assert.equal(formatTasksForLlm([]), '');
  assert.equal(formatTasksForLlm([{ id: 1, kind: 'note', content: 'solo nota' }]), '');
});

test('formatTasksForLlm groups by date with relative headings, attachments, and ignores notes', () => {
  const attachments = new Map([
    [11, [{ filename: 'schema.pdf' }, { filename: 'appunti.docx' }]],
  ]);
  const out = formatTasksForLlm(SAMPLE_TASKS, {
    slots: SLOTS,
    attachmentsByNote: attachments,
    groupBy: 'date',
    includeHeader: true,
    includeAttachments: true,
    todayIso: '2026-12-25',
    tomorrowIso: '2026-12-26',
  });

  assert.match(out, /^# Compiti e verifiche \(aggiornato al 25\/12\/2026\)/);
  assert.match(out, /Totale: 3 compiti, 1 verifica/);
  assert.match(out, /## In ritardo —/);
  assert.match(out, /## Oggi —/);
  assert.match(out, /## Domani —/);
  assert.match(out, /## Senza data/);
  assert.match(out, /\[FATTO\] \*\*COMPITO · Storia/);
  assert.match(out, /\[ \] \*\*VERIFICA · Italiano · 1ª ora\*\*: Verifica sui promessi sposi \*\(Allegati: schema\.pdf, appunti\.docx\)\*/);
  assert.match(out, /Matematica/); // resolved from slot
  assert.doesNotMatch(out, /Nota non compito da ignorare/);
});

test('formatTasksForLlm groups by subject and respects includeHeader/includeAttachments flags', () => {
  const attachments = new Map([[11, [{ filename: 'schema.pdf' }]]]);
  const out = formatTasksForLlm(SAMPLE_TASKS, {
    slots: SLOTS,
    attachmentsByNote: attachments,
    groupBy: 'subject',
    includeHeader: false,
    includeAttachments: false,
    todayIso: '2026-12-25',
    tomorrowIso: '2026-12-26',
  });

  assert.doesNotMatch(out, /^# Compiti/);
  assert.doesNotMatch(out, /schema\.pdf/);
  assert.match(out, /^## Inglese/m);
  assert.match(out, /## Italiano/m);
  assert.match(out, /## Matematica/m);
  assert.match(out, /## Storia/m);
});
