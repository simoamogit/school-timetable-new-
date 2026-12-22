import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getDayFromIso,
  getSubjectDays,
  findSubjectSlotsOnDay,
  resolveTaskPlacement,
  getNoteSubject,
  getUpcomingLessonDates,
  nextLessonDate,
  sortTasksByUrgency,
  groupTasksByHorizon,
  summarizeTasks,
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

test('nextLessonDate and getUpcomingLessonDates skip today and return next real lesson dates', () => {
  // Monday 2026-12-14: Matematica is on Mon, Wed, Fri -> next lesson must be Wed 2026-12-16 (not today Mon 14)
  const mon = new Date(2026, 11, 14);
  assert.equal(nextLessonDate({ subject: 'Matematica', slots, schoolDays, fromDate: mon }), '2026-12-16');

  const upcomingMath = getUpcomingLessonDates({
    subject: 'Matematica',
    slots,
    schoolDays,
    fromDate: mon,
    limit: 3,
  });
  assert.deepEqual(upcomingMath.map(u => u.iso), ['2026-12-16', '2026-12-18', '2026-12-21']);
  assert.deepEqual(upcomingMath[0].hours, [1, 2]);
  assert.equal(upcomingMath[0].isTomorrow, false);

  // Storia is on Tuesday -> from Monday 14, next lesson is tomorrow Tue 15
  const upcomingHistory = getUpcomingLessonDates({
    subject: 'Storia',
    slots,
    schoolDays,
    fromDate: mon,
    limit: 2,
  });
  assert.equal(upcomingHistory[0].iso, '2026-12-15');
  assert.equal(upcomingHistory[0].isTomorrow, true);
});

test('groupTasksByHorizon buckets overdue, today, tomorrow, thisWeek, later, undated and prioritizes tests', () => {
  const sampleNotes = [
    { id: 1, kind: 'homework', done: false, note_date: '2026-12-13', hour: 1, content: 'Late hw' },
    { id: 2, kind: 'homework', done: false, note_date: '2026-12-14', hour: 2, content: 'Today hw' },
    { id: 3, kind: 'test', done: false, note_date: '2026-12-14', hour: 3, content: 'Today test' },
    { id: 4, kind: 'homework', done: false, note_date: '2026-12-15', hour: 1, content: 'Tomorrow hw' },
    { id: 5, kind: 'test', done: false, note_date: '2026-12-18', hour: 4, content: 'Week test' },
    { id: 6, kind: 'homework', done: false, note_date: '2026-12-23', hour: 2, content: 'Later hw' },
    { id: 7, kind: 'homework', done: false, note_date: null, hour: 1, content: 'Undated hw' },
    { id: 8, kind: 'homework', done: true, note_date: '2026-12-14', hour: 1, content: 'Done hw' },
    { id: 9, kind: 'note', done: false, note_date: '2026-12-14', hour: 1, content: 'Plain note' },
  ];

  const grouped = groupTasksByHorizon(sampleNotes, {
    todayIso: '2026-12-14',
    tomorrowIso: '2026-12-15',
    weekEndIso: '2026-12-20',
  });

  assert.deepEqual(grouped.overdue.map(x => x.id), [1]);
  // On same day, test comes before homework
  assert.deepEqual(grouped.today.map(x => x.id), [3, 2]);
  assert.deepEqual(grouped.tomorrow.map(x => x.id), [4]);
  assert.deepEqual(grouped.thisWeek.map(x => x.id), [5]);
  assert.deepEqual(grouped.later.map(x => x.id), [6]);
  assert.deepEqual(grouped.undated.map(x => x.id), [7]);
  assert.equal(sortTasksByUrgency(sampleNotes[1], sampleNotes[2]) > 0, true);

  const summary = summarizeTasks(sampleNotes, {
    todayIso: '2026-12-14',
    tomorrowIso: '2026-12-15',
  });
  assert.deepEqual(summary, {
    todoCount: 7,
    doneCount: 1,
    overdueCount: 1,
    dueTodayCount: 2,
    dueTomorrowCount: 1,
    urgentCount: 4,
    testsCount: 2,
    homeworkCount: 5,
  });
});

import { computeRescheduleTarget, generateRecurringDates } from './tasks.js';

test('computeRescheduleTarget postpones overdue, today, and future tasks accurately', () => {
  // Friday 2026-12-18: next_day skips Sat/Sun -> Monday 2026-12-21
  const friTask = { id: 10, day: 'Venerdì', hour: 4, subject: 'Matematica', note_date: '2026-12-18' };
  const nextSchool = computeRescheduleTarget({
    task: friTask,
    mode: 'next_day',
    slots,
    schoolDays,
    availableHours: [1, 2, 3, 4, 5],
    todayIso: '2026-12-18',
  });
  assert.equal(nextSchool.note_date, '2026-12-21');
  assert.equal(nextSchool.day, 'Lunedì');
  assert.equal(nextSchool.hour, 2);

  // Overdue task from Dec 10 while today is Mon Dec 14 -> next_lesson for Matematica is Wed Dec 16
  const overdueMath = { id: 11, day: 'Giovedì', hour: 1, subject: 'Matematica', note_date: '2026-12-10' };
  const movedOverdue = computeRescheduleTarget({
    task: overdueMath,
    mode: 'next_lesson',
    slots,
    schoolDays,
    availableHours: [1, 2, 3, 4, 5],
    todayIso: '2026-12-14',
  });
  assert.equal(movedOverdue.note_date, '2026-12-16');
  assert.equal(movedOverdue.day, 'Mercoledì');
  assert.equal(movedOverdue.hour, 1);

  // Future task already scheduled for Wed Dec 16 -> next_lesson advances past Dec 16 to Fri Dec 18
  const futureMath = { id: 12, day: 'Mercoledì', hour: 1, subject: 'Matematica', note_date: '2026-12-16' };
  const movedFuture = computeRescheduleTarget({
    task: futureMath,
    mode: 'next_lesson',
    slots,
    schoolDays,
    availableHours: [1, 2, 3, 4, 5],
    todayIso: '2026-12-14',
  });
  assert.equal(movedFuture.note_date, '2026-12-18');
  assert.equal(movedFuture.day, 'Venerdì');
  assert.equal(movedFuture.hour, 4);
});

test('generateRecurringDates handles weekly, biweekly, every_lesson, and count caps', () => {
  // Weekly starting Mon Dec 14 (3 times)
  assert.deepEqual(
    generateRecurringDates({
      startIso: '2026-12-14',
      recurrence: 'weekly',
      count: 3,
      schoolDays,
    }),
    ['2026-12-14', '2026-12-21', '2026-12-28']
  );

  // Biweekly starting Tue Dec 15 (3 times)
  assert.deepEqual(
    generateRecurringDates({
      startIso: '2026-12-15',
      recurrence: 'biweekly',
      count: 3,
      schoolDays,
    }),
    ['2026-12-15', '2026-12-29', '2027-01-12']
  );

  // Every lesson for Matematica (Mon, Wed, Fri) starting Mon Dec 14 (4 times)
  assert.deepEqual(
    generateRecurringDates({
      startIso: '2026-12-14',
      recurrence: 'every_lesson',
      count: 4,
      subject: 'Matematica',
      slots,
      schoolDays,
    }),
    ['2026-12-14', '2026-12-16', '2026-12-18', '2026-12-21']
  );

  // 'none' always returns single start date
  assert.deepEqual(
    generateRecurringDates({
      startIso: '2026-12-14',
      recurrence: 'none',
      count: 5,
      schoolDays,
    }),
    ['2026-12-14']
  );
});


