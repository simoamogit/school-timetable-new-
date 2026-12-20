import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateBellSchedule,
  normalizeBellSchedule,
  normalizeBellScheduleConfig,
  validateBellSchedule,
  validateBellScheduleConfig,
  getBreaksFromSchedule,
  getWeeklyBreakRow,
  getLiveBellStatus,
  getBellEntryForHour,
  hasCustomBellSchedule,
  formatCountdown,
  isScheduleChangeSub,
  parseScheduleChange,
  buildScheduleChangePayload,
  resolveDayTimeline,
} from './bellSchedule.js';

test('generateBellSchedule creates 50-minute modules with a 15-minute break after 2nd hour', () => {
  const sched = generateBellSchedule({
    firstStart: '08:10',
    lessonMinutes: 50,
    hoursCount: 5,
    breakAfterHour: 2,
    breakMinutes: 15,
  });

  assert.deepEqual(sched, [
    { hour: 1, start: '08:10', end: '09:00' },
    { hour: 2, start: '09:00', end: '09:50' },
    { hour: 3, start: '10:05', end: '10:55' },
    { hour: 4, start: '10:55', end: '11:45' },
    { hour: 5, start: '11:45', end: '12:35' },
  ]);

  assert.deepEqual(getBreaksFromSchedule(sched), [
    { afterHour: 2, beforeHour: 3, start: '09:50', end: '10:05', minutes: 15 },
  ]);
});

test('normalizeBellSchedule fills defaults for missing hours while keeping custom slots', () => {
  const normalized = normalizeBellSchedule([
    { hour: 1, start: '08:15', end: '09:05' },
    { hour: 2, start: '09:05', end: '09:55' },
  ], 4);

  assert.deepEqual(normalized, [
    { hour: 1, start: '08:15', end: '09:05' },
    { hour: 2, start: '09:05', end: '09:55' },
    { hour: 3, start: '10:00', end: '11:00' },
    { hour: 4, start: '11:00', end: '12:00' },
  ]);
});

test('validateBellSchedule rejects inverted and overlapping hours', () => {
  assert.equal(validateBellSchedule([
    { hour: 1, start: '08:00', end: '08:50' },
    { hour: 2, start: '08:50', end: '09:40' },
  ]).valid, true);

  const inverted = validateBellSchedule([
    { hour: 1, start: '09:00', end: '08:50' },
  ]);
  assert.equal(inverted.valid, false);

  const overlapping = validateBellSchedule([
    { hour: 1, start: '08:00', end: '09:00' },
    { hour: 2, start: '08:55', end: '09:45' },
  ]);
  assert.equal(overlapping.valid, false);
});

test('getLiveBellStatus detects before_school, in_lesson, in_break, and after_school accurately', () => {
  const schedule = generateBellSchedule({
    firstStart: '08:10',
    lessonMinutes: 50,
    hoursCount: 3,
    breakAfterHour: 2,
    breakMinutes: 15,
  });
  const hours = [1, 2, 3];

  const before = getLiveBellStatus({
    bellSchedule: schedule,
    hours,
    now: new Date(2026, 11, 7, 7, 45, 0),
  });
  assert.equal(before.kind, 'before_school');
  assert.equal(before.nextHour, 1);
  assert.equal(before.remainingSec, 25 * 60);
  assert.equal(formatCountdown(before.remainingSec), '25:00');

  const inLesson = getLiveBellStatus({
    bellSchedule: schedule,
    hours,
    now: new Date(2026, 11, 7, 8, 35, 30),
  });
  assert.equal(inLesson.kind, 'in_lesson');
  assert.equal(inLesson.currentHour, 1);
  assert.equal(inLesson.nextBellTime, '09:00');
  assert.equal(inLesson.remainingSec, 24 * 60 + 30);
  assert.equal(formatCountdown(inLesson.remainingSec), '24:30');

  const inBreak = getLiveBellStatus({
    bellSchedule: schedule,
    hours,
    now: new Date(2026, 11, 7, 9, 55, 0),
  });
  assert.equal(inBreak.kind, 'in_break');
  assert.equal(inBreak.afterHour, 2);
  assert.equal(inBreak.nextHour, 3);
  assert.equal(inBreak.isLongBreak, true);
  assert.equal(inBreak.remainingSec, 10 * 60);
  assert.equal(formatCountdown(inBreak.remainingSec), '10:00');

  const after = getLiveBellStatus({
    bellSchedule: schedule,
    hours,
    now: new Date(2026, 11, 7, 11, 5, 0),
  });
  assert.equal(after.kind, 'after_school');
  assert.equal(after.lastBellTime, '10:55');

  const vacation = getLiveBellStatus({
    bellSchedule: schedule,
    hours,
    now: new Date(2026, 11, 7, 8, 35, 0),
    isVacation: true,
  });
  assert.equal(vacation, null);
});

test('per-day bell overrides resolve cleanly per day and compute weekly break rows', () => {
  const defaultSched = generateBellSchedule({
    firstStart: '08:10',
    lessonMinutes: 50,
    hoursCount: 4,
    breakAfterHour: 2,
    breakMinutes: 15,
  });
  const wedSched = generateBellSchedule({
    firstStart: '08:10',
    lessonMinutes: 50,
    hoursCount: 4,
    breakAfterHour: 3,
    breakMinutes: 10,
  });
  const cfg = { default: defaultSched, byDay: { Mercoledì: wedSched } };

  assert.equal(hasCustomBellSchedule(cfg), true);
  assert.equal(validateBellScheduleConfig(cfg).valid, true);
  assert.deepEqual(normalizeBellScheduleConfig([]), { default: [], byDay: {} });

  // Monday uses default (break after 2nd hour -> 3rd starts at 10:05)
  assert.equal(getBellEntryForHour(cfg, 3, 'Lunedì').start, '10:05');
  // Wednesday uses override (break after 3rd hour -> 3rd starts at 09:50, 4th at 10:50)
  assert.equal(getBellEntryForHour(cfg, 3, 'Mercoledì').start, '09:50');
  assert.equal(getBellEntryForHour(cfg, 4, 'Mercoledì').start, '10:50');

  const monLive = getLiveBellStatus({
    bellSchedule: cfg,
    day: 'Lunedì',
    hours: [1, 2, 3, 4],
    now: new Date(2026, 11, 7, 9, 55, 0),
  });
  assert.equal(monLive.kind, 'in_break');

  const wedLive = getLiveBellStatus({
    bellSchedule: cfg,
    day: 'Mercoledì',
    hours: [1, 2, 3, 4],
    now: new Date(2026, 11, 9, 9, 55, 0),
  });
  assert.equal(wedLive.kind, 'in_lesson');
  assert.equal(wedLive.currentHour, 3);

  const days = ['Lunedì', 'Martedì', 'Mercoledì'];
  const rowAfter2 = getWeeklyBreakRow(cfg, days, 2, 3);
  assert.equal(rowAfter2.allUniform, false);
  assert.deepEqual(rowAfter2.byDay['Lunedì'], { start: '09:50', end: '10:05', minutes: 15 });
  assert.equal(rowAfter2.byDay['Mercoledì'], null);

  const rowAfter3 = getWeeklyBreakRow(cfg, days, 3, 4);
  assert.equal(rowAfter3.allUniform, false);
  assert.equal(rowAfter3.byDay['Lunedì'], null);
  assert.deepEqual(rowAfter3.byDay['Mercoledì'], { start: '10:40', end: '10:50', minutes: 10 });

  const uniformRow = getWeeklyBreakRow({ default: defaultSched, byDay: {} }, days, 2, 3);
  assert.equal(uniformRow.allUniform, true);
  assert.deepEqual(uniformRow.uniformBreak, { start: '09:50', end: '10:05', minutes: 15 });
});

test('daily schedule changes adapt timeline, skipped hours, and live lastBellTime/nextBellTime', () => {
  const schedule = generateBellSchedule({
    firstStart: '08:00',
    lessonMinutes: 60,
    hoursCount: 6,
  });
  const hours = [1, 2, 3, 4, 5, 6];
  const dateIso = '2026-12-21';

  const regularSub = { id: 1, day: 'Lunedì', hour: 2, hour_to: 2, substitute: 'Prof. Bianchi', sub_date: dateIso, note: '' };
  assert.equal(isScheduleChangeSub(regularSub), false);

  // Early exit at 12:00 skips hours 5 and 6 completely
  const earlyExitPayload = buildScheduleChangePayload({
    kind: 'early_exit',
    dateIso,
    day: 'Lunedì',
    time: '12:00',
    reason: 'Manca prof. Rossi',
    bellSchedule: schedule,
    hours,
  });
  assert.deepEqual(earlyExitPayload, {
    day: 'Lunedì',
    hour: 5,
    hour_to: 6,
    substitute: 'Uscita anticipata',
    sub_date: dateIso,
    note: '⏰ 12:00 · Manca prof. Rossi',
  });
  const earlyExitSub = { ...earlyExitPayload, id: 10 };
  assert.equal(isScheduleChangeSub(earlyExitSub), true);
  assert.equal(parseScheduleChange(earlyExitSub).time, '12:00');
  assert.equal(parseScheduleChange(earlyExitSub).reason, 'Manca prof. Rossi');

  const afterEarly = getLiveBellStatus({
    bellSchedule: schedule,
    day: 'Lunedì',
    hours,
    dateIso,
    substitutions: [regularSub, earlyExitSub],
    now: new Date(2026, 11, 21, 12, 10, 0),
  });
  assert.equal(afterEarly.kind, 'after_school');
  assert.equal(afterEarly.lastBellTime, '12:00');
  assert.equal(afterEarly.normalLastBellTime, '14:00');
  assert.equal(afterEarly.hasScheduleChange, true);

  // Combined late entry at 09:30 (skips 1st hour, trims 2nd) + early exit at 12:30 (trims 5th, skips 6th)
  const latePayload = buildScheduleChangePayload({
    kind: 'late_entry',
    dateIso,
    day: 'Lunedì',
    time: '09:30',
    reason: 'Assemblea',
    bellSchedule: schedule,
    hours,
  });
  assert.equal(latePayload.hour, 1);
  assert.equal(latePayload.hour_to, 1);

  const midExitPayload = buildScheduleChangePayload({
    kind: 'early_exit',
    dateIso,
    day: 'Lunedì',
    time: '12:30',
    bellSchedule: schedule,
    hours,
  });
  assert.equal(midExitPayload.hour, 6);
  assert.equal(midExitPayload.hour_to, 6);

  const combined = resolveDayTimeline({
    bellSchedule: schedule,
    day: 'Lunedì',
    hours,
    dateIso,
    substitutions: [
      { ...latePayload, id: 20 },
      { ...midExitPayload, id: 21 },
    ],
  });
  assert.deepEqual(combined.skippedHours, [1, 6]);
  assert.equal(combined.effectiveFirstBellTime, '09:30');
  assert.equal(combined.effectiveLastBellTime, '12:30');
  assert.equal(combined.entries.find(e => e.hour === 2).start, '09:30');
  assert.equal(combined.entries.find(e => e.hour === 2).modified, true);
  assert.equal(combined.entries.find(e => e.hour === 5).end, '12:30');
  assert.equal(combined.entries.find(e => e.hour === 5).modified, true);

  const beforeLate = getLiveBellStatus({
    bellSchedule: schedule,
    day: 'Lunedì',
    hours,
    dateIso,
    substitutions: [
      { ...latePayload, id: 20 },
      { ...midExitPayload, id: 21 },
    ],
    now: new Date(2026, 11, 21, 9, 0, 0),
  });
  assert.equal(beforeLate.kind, 'before_school');
  assert.equal(beforeLate.nextHour, 2);
  assert.equal(beforeLate.nextBellTime, '09:30');
  assert.equal(beforeLate.lastBellTime, '12:30');

  // Late exit at 15:00 extends last hour without skipping anything
  const lateExitPayload = buildScheduleChangePayload({
    kind: 'late_exit',
    dateIso,
    day: 'Lunedì',
    time: '15:00',
    reason: 'Recupero',
    bellSchedule: schedule,
    hours,
  });
  assert.equal(lateExitPayload.hour, 0);
  assert.equal(lateExitPayload.hour_to, 0);
  const lateExitStatus = getLiveBellStatus({
    bellSchedule: schedule,
    day: 'Lunedì',
    hours,
    dateIso,
    substitutions: [{ ...lateExitPayload, id: 30 }],
    now: new Date(2026, 11, 21, 14, 30, 0),
  });
  assert.equal(lateExitStatus.kind, 'in_lesson');
  assert.equal(lateExitStatus.currentHour, 6);
  assert.equal(lateExitStatus.nextBellTime, '15:00');
  assert.equal(lateExitStatus.lastBellTime, '15:00');
  assert.equal(lateExitStatus.normalLastBellTime, '14:00');

  // Early entry at 07:30 shifts start of 1st hour
  const earlyEntryPayload = buildScheduleChangePayload({
    kind: 'early_entry',
    dateIso,
    day: 'Lunedì',
    time: '07:30',
    bellSchedule: schedule,
    hours,
  });
  assert.equal(earlyEntryPayload.hour, 0);
  const earlyEntryStatus = getLiveBellStatus({
    bellSchedule: schedule,
    day: 'Lunedì',
    hours,
    dateIso,
    substitutions: [{ ...earlyEntryPayload, id: 31 }],
    now: new Date(2026, 11, 21, 7, 15, 0),
  });
  assert.equal(earlyEntryStatus.kind, 'before_school');
  assert.equal(earlyEntryStatus.nextBellTime, '07:30');
  assert.equal(earlyEntryStatus.normalFirstBellTime, '08:00');

  // Mid-hour exit on last hour does not skip any full hour
  const lastHourMidExit = buildScheduleChangePayload({
    kind: 'early_exit',
    dateIso,
    day: 'Lunedì',
    time: '13:30',
    bellSchedule: schedule,
    hours,
  });
  assert.equal(lastHourMidExit.hour, 0);
  assert.equal(lastHourMidExit.hour_to, 0);

  // Full-day cancellation (exit at 08:00) yields no_lessons
  const fullCancel = buildScheduleChangePayload({
    kind: 'early_exit',
    dateIso,
    day: 'Lunedì',
    time: '08:00',
    bellSchedule: schedule,
    hours,
  });
  const noLessons = getLiveBellStatus({
    bellSchedule: schedule,
    day: 'Lunedì',
    hours,
    dateIso,
    substitutions: [{ ...fullCancel, id: 40 }],
    now: new Date(2026, 11, 21, 10, 0, 0),
  });
  assert.equal(noLessons.kind, 'no_lessons');
});
