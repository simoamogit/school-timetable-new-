import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getDayFromIso,
  getSubjectDays,
  findSubjectSlotsOnDay,
  resolveTaskPlacement,
  getNoteSubject,
} from './tasks.js';

const schoolDays = ['Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì'];
const slots = [
  { day: 'Lunedì', hour: 1, subject: 'Italiano', slot_type: 'subject' },
  { day: 'Lunedì', hour: 2, subject: 'Matematica', slot_type: 'subject' },
  { day: 'Martedì', hour: 3, subject: 'Storia', slot_type: 'subject' },
  { day: 'Mercoledì', hour: 1, subject: 'Matematica', slot_type: 'subject' },
  { day: 'Mercoledì', hour: 2, subject: 'Matematica', slot_type: 'subject' },
  { day: 'Venerdì', hour: 4, subject: 'Matematica', slot_type: 'subject' },
  { day: 'Venerdì', hour: 5, subject: 'Chimica', slot_type: 'free' },
];

test('getDayFromIso extracts Italian weekday locally without timezone shift', () => {
  assert.equal(getDayFromIso('2026-12-14'), 'Lunedì');
  assert.equal(getDayFromIso('2026-12-18'), 'Venerdì');
  assert.equal(getDayFromIso('2026-12-20'), 'Domenica');
  assert.equal(getDayFromIso(''), null);
});

test('resolveTaskPlacement automatically finds day from date and hour from subject', () => {
  const placed = resolveTaskPlacement({
    dateIso: '2026-12-14',
    subject: 'matematica',
    schoolDays,
    slots,
    availableHours: [1, 2, 3, 4, 5, 6],
  });
  assert.equal(placed.day, 'Lunedì');
  assert.equal(placed.hour, 2);
  assert.equal(placed.subjectFoundOnDay, true);
  assert.equal(placed.isSchoolDay, true);
  assert.deepEqual(placed.matchingHours, [2]);
});

test('resolveTaskPlacement moves test from Monday 14/12 to Friday 18/12 onto Friday subject hour', () => {
  const moved = resolveTaskPlacement({
    dateIso: '2026-12-18',
    subject: 'Matematica',
    currentDay: 'Lunedì',
    currentHour: 2,
    schoolDays,
    slots,
    availableHours: [1, 2, 3, 4, 5, 6],
  });
  assert.equal(moved.day, 'Venerdì');
  assert.equal(moved.hour, 4);
  assert.equal(moved.subjectFoundOnDay, true);
  assert.equal(moved.isSchoolDay, true);
});

test('resolveTaskPlacement handles multiple hours on same day and preserves selection when day unchanged', () => {
  const wedFirst = resolveTaskPlacement({
    dateIso: '2026-12-16',
    subject: 'Matematica',
    currentDay: 'Lunedì',
    currentHour: 2,
    schoolDays,
    slots,
  });
  assert.equal(wedFirst.day, 'Mercoledì');
  assert.equal(wedFirst.hour, 1);
  assert.deepEqual(wedFirst.matchingHours, [1, 2]);

  const wedSecondKept = resolveTaskPlacement({
    dateIso: '2026-12-16',
    subject: 'Matematica',
    currentDay: 'Mercoledì',
    currentHour: 2,
    schoolDays,
    slots,
  });
  assert.equal(wedSecondKept.hour, 2);
});

test('resolveTaskPlacement flags non-school days and missing subject on target day', () => {
  const sunday = resolveTaskPlacement({
    dateIso: '2026-12-20',
    subject: 'Matematica',
    schoolDays,
    slots,
    availableHours: [1, 2, 3],
  });
  assert.equal(sunday.day, 'Domenica');
  assert.equal(sunday.isSchoolDay, false);
  assert.equal(sunday.subjectFoundOnDay, false);

  const tueMath = resolveTaskPlacement({
    dateIso: '2026-12-15',
    subject: 'Matematica',
    currentDay: 'Lunedì',
    currentHour: 2,
    schoolDays,
    slots,
    availableHours: [1, 2, 3],
  });
  assert.equal(tueMath.day, 'Martedì');
  assert.equal(tueMath.isSchoolDay, true);
  assert.equal(tueMath.subjectFoundOnDay, false);
  assert.equal(tueMath.hour, 2);
});

test('getSubjectDays, findSubjectSlotsOnDay, and getNoteSubject ignore free/hidden slots and fall back cleanly', () => {
  assert.deepEqual(getSubjectDays({ subject: 'Matematica', slots, schoolDays }), ['Lunedì', 'Mercoledì', 'Venerdì']);
  assert.deepEqual(findSubjectSlotsOnDay({ subject: 'Chimica', day: 'Venerdì', slots }), []);
  assert.equal(getNoteSubject({ day: 'Lunedì', hour: 2, subject: '' }, slots), 'Matematica');
  assert.equal(getNoteSubject({ day: 'Martedì', hour: 3, subject: 'Matematica' }, slots), 'Matematica');
});
