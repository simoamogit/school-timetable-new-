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
