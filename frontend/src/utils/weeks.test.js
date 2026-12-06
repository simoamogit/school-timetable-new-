import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getWeekBounds,
  getWeekOffsetForIso,
  formatWeekRange,
  getWeekRelativeLabel,
  filterCellNotesForWeek,
  filterCellSubsForWeek,
} from './weeks.js';

const BASE_SUNDAY = new Date(2026, 11, 6); // Domenica 06/12/2026 (settimana lun 30/11 – dom 06/12)

test('getWeekBounds computes Monday-Sunday dates for offset 0, +1, +2, -1', () => {
  const w0 = getWeekBounds(0, BASE_SUNDAY);
  assert.equal(w0.startIso, '2026-11-30');
  assert.equal(w0.endIso, '2026-12-06');
  assert.equal(w0.datesByDay['Venerdì'], '2026-12-04');

  const w2 = getWeekBounds(2, BASE_SUNDAY);
  assert.equal(w2.startIso, '2026-12-14');
  assert.equal(w2.endIso, '2026-12-20');
  assert.equal(w2.datesByDay['Lunedì'], '2026-12-14');
  assert.equal(w2.datesByDay['Venerdì'], '2026-12-18');

  const wm1 = getWeekBounds(-1, BASE_SUNDAY);
  assert.equal(wm1.startIso, '2026-11-23');
  assert.equal(wm1.endIso, '2026-11-29');
});

test('getWeekOffsetForIso computes signed week offsets from an ISO date', () => {
  assert.equal(getWeekOffsetForIso('2026-12-04', BASE_SUNDAY), 0);
  assert.equal(getWeekOffsetForIso('2026-12-07', BASE_SUNDAY), 1);
  assert.equal(getWeekOffsetForIso('2026-12-18', BASE_SUNDAY), 2);
  assert.equal(getWeekOffsetForIso('2026-11-25', BASE_SUNDAY), -1);
  assert.equal(getWeekOffsetForIso('', BASE_SUNDAY), null);
});

test('filterCellNotesForWeek isolates dated tasks to their actual week while keeping undated notes', () => {
  const notes = [
    { id: 1, day: 'Venerdì', hour: 4, kind: 'test', content: 'Verifica sulle derivate', note_date: '2026-12-18' },
    { id: 2, day: 'Venerdì', hour: 4, kind: 'homework', content: 'Esercizi settimana corrente', note_date: '2026-12-04' },
    { id: 3, day: 'Venerdì', hour: 4, kind: 'note', content: 'Nota ricorrente senza data', note_date: null },
  ];

  const w0 = getWeekBounds(0, BASE_SUNDAY);
  const resW0 = filterCellNotesForWeek(notes, {
    day: 'Venerdì', hour: 4, weekStartIso: w0.startIso, weekEndIso: w0.endIso,
  });
  assert.deepEqual(resW0.map(n => n.id), [2, 3]);

  const w2 = getWeekBounds(2, BASE_SUNDAY);
  const resW2 = filterCellNotesForWeek(notes, {
    day: 'Venerdì', hour: 4, weekStartIso: w2.startIso, weekEndIso: w2.endIso,
  });
  assert.deepEqual(resW2.map(n => n.id), [1, 3]);
});

test('filterCellSubsForWeek isolates substitutions by sub_date within viewed week', () => {
  const subs = [
    { id: 10, day: 'Lunedì', hour: 1, hour_to: 2, substitute: 'Prof. Rossi', sub_date: '2026-11-30' },
    { id: 11, day: 'Lunedì', hour: 2, hour_to: 2, substitute: 'Prof. Bianchi', sub_date: '2026-12-14' },
  ];

  const w0 = getWeekBounds(0, BASE_SUNDAY);
  assert.deepEqual(
    filterCellSubsForWeek(subs, { day: 'Lunedì', hour: 2, weekStartIso: w0.startIso, weekEndIso: w0.endIso }).map(s => s.id),
    [10],
  );

  const w2 = getWeekBounds(2, BASE_SUNDAY);
  assert.deepEqual(
    filterCellSubsForWeek(subs, { day: 'Lunedì', hour: 2, weekStartIso: w2.startIso, weekEndIso: w2.endIso }).map(s => s.id),
    [11],
  );
});

test('formatWeekRange and getWeekRelativeLabel format Italian labels cleanly', () => {
  const schoolDays = ['Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì'];
  const w0 = getWeekBounds(0, BASE_SUNDAY);
  assert.equal(formatWeekRange(w0.datesByDay, schoolDays, BASE_SUNDAY), '30 nov – 04 dic');

  const w2 = getWeekBounds(2, BASE_SUNDAY);
  assert.equal(formatWeekRange(w2.datesByDay, schoolDays, BASE_SUNDAY), '14 – 18 dic');

  assert.equal(getWeekRelativeLabel(0), 'Questa settimana');
  assert.equal(getWeekRelativeLabel(1), 'Settimana prossima');
  assert.equal(getWeekRelativeLabel(2), 'Tra 2 settimane');
  assert.equal(getWeekRelativeLabel(-1), 'Settimana scorsa');
});
