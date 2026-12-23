import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeGradeValue,
  formatGradeDisplay,
  computeWeightedAverage,
  neededGradeForTarget,
  summarizeGradesBySubject,
} from './grades.js';

test('normalizeGradeValue parses Italian notation (+, -, ½, slash, comma)', () => {
  assert.equal(normalizeGradeValue('7,5'), 7.5);
  assert.equal(normalizeGradeValue('6+'), 6.25);
  assert.equal(normalizeGradeValue('7-'), 6.75);
  assert.equal(normalizeGradeValue('6/7'), 6.5);
  assert.equal(normalizeGradeValue('8½'), 8.5);
  assert.equal(normalizeGradeValue('10'), 10);
  assert.equal(normalizeGradeValue('14'), null);
  assert.equal(normalizeGradeValue('abc'), null);

  assert.equal(formatGradeDisplay(6.25), '6+');
  assert.equal(formatGradeDisplay(6.75), '7-');
  assert.equal(formatGradeDisplay(6.5), '6½');
  assert.equal(formatGradeDisplay(8), '8');
});

test('computeWeightedAverage and neededGradeForTarget calculate exact target grades', () => {
  const grades = [
    { subject: 'Matematica', value: 5, weight: 1 },
    { subject: 'Matematica', value: 5.5, weight: 1 },
  ];
  const avg = computeWeightedAverage(grades);
  assert.equal(avg.average, 5.25);
  assert.equal(avg.count, 2);

  // Average is 5.25 with total weight 2. Next weight 1 -> need 6*3 - 10.5 = 7.5
  const req6 = neededGradeForTarget({ grades, target: 6, nextWeight: 1 });
  assert.equal(req6.currentAverage, 5.25);
  assert.equal(req6.neededGrade, 7.5);
  assert.equal(req6.achievableWithOne, true);
  assert.equal(req6.alreadyReached, false);

  // Weighted check: weight 2 test (4) + weight 1 oral (7) -> sum=15, w=3, avg=5.0 -> need 6*4-15 = 9.0
  const weighted = neededGradeForTarget({
    grades: [
      { subject: 'Fisica', value: 4, weight: 2 },
      { subject: 'Fisica', value: 7, weight: 1 },
    ],
    target: 6,
    nextWeight: 1,
  });
  assert.equal(weighted.currentAverage, 5);
  assert.equal(weighted.neededGrade, 9);

  // Unachievable in single grade check
  const impossible = neededGradeForTarget({
    grades: [{ subject: 'Latino', value: 3, weight: 2 }],
    target: 6,
    nextWeight: 1,
  });
  assert.equal(impossible.neededGrade, 12);
  assert.equal(impossible.achievableWithOne, false);
});

test('summarizeGradesBySubject merges slot colors, filters periods, and sorts subjects with grades first', () => {
  const slots = [
    { day: 'Lunedì', hour: 1, subject: 'Matematica', color: '#2563eb', slot_type: 'subject' },
    { day: 'Lunedì', hour: 2, subject: 'Storia', color: '#d97706', slot_type: 'subject' },
    { day: 'Lunedì', hour: 3, subject: '', color: '#000', slot_type: 'free' },
  ];
  const grades = [
    { id: 1, subject: 'storia', value: 7, weight: 1, period: 1, grade_date: '2026-10-10' },
    { id: 2, subject: 'Matematica', value: 8, weight: 1, period: 2, grade_date: '2026-12-01' },
  ];

  const p1 = summarizeGradesBySubject(grades, slots, { period: 1 });
  assert.equal(p1.length, 2);
  assert.equal(p1[0].subject, 'Storia');
  assert.equal(p1[0].average, 7);
  assert.equal(p1[0].color, '#d97706');
  assert.equal(p1[1].subject, 'Matematica');
  assert.equal(p1[1].count, 0);

  const all = summarizeGradesBySubject(grades, slots, { period: 0 });
  assert.equal(all.every(s => s.count === 1), true);
});

import { simulateNextGrade, summarizeAbsences } from './grades.js';

test('simulateNextGrade computes simulated average and signed delta accurately', () => {
  const grades = [
    { subject: 'Matematica', value: 5, weight: 1 },
    { subject: 'Matematica', value: 6, weight: 1 },
  ];
  const simUp = simulateNextGrade({ grades, nextValue: 8.5, nextWeight: 1 });
  assert.equal(simUp.currentAverage, 5.5);
  assert.equal(simUp.simulatedAverage, 6.5);
  assert.equal(simUp.delta, 1);

  const simWeighted = simulateNextGrade({ grades, nextValue: 8, nextWeight: 2 });
  // (5 + 6 + 8*2) / 4 = 27 / 4 = 6.75
  assert.equal(simWeighted.simulatedAverage, 6.75);
  assert.equal(simWeighted.delta, 1.25);

  const simEmpty = simulateNextGrade({ grades: [], nextValue: 7.5, nextWeight: 1 });
  assert.equal(simEmpty.currentAverage, null);
  assert.equal(simEmpty.simulatedAverage, 7.5);
  assert.equal(simEmpty.delta, 0);
});

test('summarizeAbsences aggregates days, hours, delays, early exits, and annual threshold', () => {
  const list = [
    { id: 1, kind: 'absence', absence_date: '2026-10-05', hours: 5, justified: true },
    { id: 2, kind: 'absence', absence_date: '2026-10-12', hours: 6, justified: false },
    { id: 3, kind: 'late', absence_date: '2026-10-15', hours: 1, justified: false },
    { id: 4, kind: 'early_exit', absence_date: '2026-10-18', hours: 2, justified: true },
  ];
  const summary = summarizeAbsences(list, { maxAbsences: 2 });
  assert.equal(summary.totalAbsenceDays, 2);
  assert.equal(summary.totalAbsenceHours, 11);
  assert.equal(summary.lateCount, 1);
  assert.equal(summary.earlyExitCount, 1);
  assert.equal(summary.unjustifiedCount, 2);
  assert.equal(summary.remainingDays, 0);
  assert.equal(summary.overLimit, true);
  assert.equal(summary.percentUsed, 100);
});

import { buildGradePrefillFromTest } from './grades.js';

test('buildGradePrefillFromTest infers kind, resolves subject from slot, and keeps date/note', () => {
  const slots = [
    { day: 'Martedì', hour: 2, subject: 'Storia', slot_type: 'subject' },
    { day: 'Mercoledì', hour: 4, subject: 'Chimica', slot_type: 'subject' },
  ];

  const oral = buildGradePrefillFromTest(
    { day: 'Martedì', hour: 2, note_date: '2026-12-15', content: 'Interrogazione sul Risorgimento' },
    slots,
    '2026-12-22'
  );
  assert.deepEqual(oral, {
    subject: 'Storia',
    grade_date: '2026-12-15',
    kind: 'orale',
    weight: 1,
    note: 'Interrogazione sul Risorgimento',
    value_raw: '',
  });

  const lab = buildGradePrefillFromTest(
    { day: 'Mercoledì', hour: 4, subject: 'Chimica', note_date: null, content: 'Prova pratica in laboratorio' },
    slots,
    '2026-12-22'
  );
  assert.equal(lab.kind, 'pratico');
  assert.equal(lab.grade_date, '2026-12-22');

  const written = buildGradePrefillFromTest(
    { subject: 'Matematica', note_date: '2026-12-18', content: 'Verifica sulle derivate' },
    slots,
    '2026-12-22'
  );
  assert.equal(written.kind, 'scritto');
  assert.equal(written.subject, 'Matematica');
});

import { getCurrentSchoolPeriod } from './grades.js';

test('getCurrentSchoolPeriod returns 1 for Sep-Jan and 2 for Feb-Aug', () => {
  // 1° periodo (Settembre -> Gennaio)
  assert.equal(getCurrentSchoolPeriod(new Date(2026, 8, 1)), 1);   // 1 Set
  assert.equal(getCurrentSchoolPeriod(new Date(2026, 9, 15)), 1);  // 15 Ott
  assert.equal(getCurrentSchoolPeriod(new Date(2026, 11, 22)), 1); // 22 Dic
  assert.equal(getCurrentSchoolPeriod(new Date(2027, 0, 31)), 1);  // 31 Gen

  // 2° periodo (Febbraio -> Agosto)
  assert.equal(getCurrentSchoolPeriod(new Date(2027, 1, 1)), 2);   // 1 Feb
  assert.equal(getCurrentSchoolPeriod(new Date(2027, 3, 10)), 2);  // 10 Apr
  assert.equal(getCurrentSchoolPeriod(new Date(2027, 5, 12)), 2);  // 12 Giu
  assert.equal(getCurrentSchoolPeriod(new Date(2027, 7, 25)), 2);  // 25 Ago
});



