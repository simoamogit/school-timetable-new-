import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getMaterialsForSlot,
  buildPackingListForDay,
  getUniqueSubjects,
  findMatchingSubject,
  filterSubjectSuggestions,
  formatMaterialScope,
  buildMaterialPayload,
  applyMaterialUpdate,
  groupMaterialsBySubject,
  findSchoolDayNear,
  buildBackpackDiff,
  getDiffSubjects,
  filterBackpackDiffBySubject,
  groupBackpackDiffBySubject,
  getSubjectDiffSummary,
  getDaySubjectsSummary,
  buildSubjectDiff,
  getSubjectDayStatus,
  getSubjectConsecutiveRepeats,
} from './materials.js';

const baseSettings = {
  schoolDays: ['Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì'],
  hoursPerDay: 6,
};

test('getUniqueSubjects extracts and sorts unique non-free subjects', () => {
  const slots = [
    { day: 'Lunedì', hour: 1, subject: 'Motoria', color: '#10b981', slot_type: 'subject' },
    { day: 'Lunedì', hour: 2, subject: '', slot_type: 'free' },
    { day: 'Martedì', hour: 1, subject: 'Chimica', color: '#435CC8', slot_type: 'subject' },
    { day: 'Giovedì', hour: 3, subject: 'motoria', color: '#ef4444', slot_type: 'subject' },
  ];
  const res = getUniqueSubjects(slots);
  assert.equal(res.length, 2);
  assert.equal(res[0].subject, 'Chimica');
  assert.equal(res[1].subject, 'Motoria');
  assert.equal(res[1].color, '#10b981');

  assert.deepEqual(findMatchingSubject(res, ' chimica '), { subject: 'Chimica', color: '#435CC8' });
  assert.equal(findMatchingSubject(res, 'Storia'), null);

  assert.equal(filterSubjectSuggestions(res, '').length, 2);
  assert.deepEqual(filterSubjectSuggestions(res, 'mot').map(s => s.subject), ['Motoria']);
  // Exact match keeps all suggestions visible so user can still switch easily
  assert.equal(filterSubjectSuggestions(res, 'Chimica').length, 2);
});

test('getMaterialsForSlot matches subject-wide and slot-specific materials case-insensitively', () => {
  const materials = [
    { id: 1, subject: 'Motoria', item: 'Scarpe di cambio', day: null, hour: null },
    { id: 2, subject: 'Chimica', item: 'Camice', day: 'Mercoledì', hour: 3 },
  ];

  const monGym = getMaterialsForSlot({ subject: ' motoria ', day: 'Lunedì', hour: 2, materials });
  assert.deepEqual(monGym.map(m => m.item), ['Scarpe di cambio']);

  const monChem = getMaterialsForSlot({ subject: 'Chimica', day: 'Lunedì', hour: 1, materials });
  assert.equal(monChem.length, 0);

  const wedChem = getMaterialsForSlot({ subject: 'Chimica', day: 'Mercoledì', hour: 3, materials });
  assert.deepEqual(wedChem.map(m => m.item), ['Camice']);
});

test('buildPackingListForDay deduplicates consecutive hours and tracks date-scoped packed state', () => {
  const slots = [
    { day: 'Mercoledì', hour: 1, subject: 'Motoria', color: '#10b981', slot_type: 'subject' },
    { day: 'Mercoledì', hour: 2, subject: 'Motoria', color: '#10b981', slot_type: 'subject' },
    { day: 'Mercoledì', hour: 3, subject: 'Laboratorio di chimica', color: '#435CC8', slot_type: 'subject' },
  ];
  const materials = [
    { id: 10, subject: 'Motoria', item: 'Scarpe di cambio', day: null, hour: null },
    { id: 11, subject: 'Laboratorio di chimica', item: 'Camice', day: null, hour: null },
  ];
  const packedItems = [
    { material_id: 10, pack_date: '2026-11-25', packed: true },
    { material_id: 11, pack_date: '2026-11-24', packed: true }, // different date
  ];

  const list = buildPackingListForDay({
    dateIso: '2026-11-25',
    dayName: 'Mercoledì',
    settings: baseSettings,
    slots,
    materials,
    packedItems,
  });

  assert.equal(list.total, 2);
  assert.equal(list.packedCount, 1);
  assert.equal(list.allPacked, false);
  assert.deepEqual(list.items[0].hours, [1, 2]);
  assert.equal(list.items[0].item, 'Scarpe di cambio');
  assert.equal(list.items[0].packed, true);
  assert.equal(list.items[1].item, 'Camice');
  assert.equal(list.items[1].packed, false);
});

test('buildPackingListForDay skips substituted hours, hidden hours, and vacations', () => {
  const slots = [
    { day: 'Lunedì', hour: 1, subject: 'Motoria', color: '#10b981', slot_type: 'subject' },
    { day: 'Lunedì', hour: 2, subject: 'Chimica', color: '#435CC8', slot_type: 'subject' },
  ];
  const materials = [
    { id: 1, subject: 'Motoria', item: 'Scarpe di cambio', day: null, hour: null },
    { id: 2, subject: 'Chimica', item: 'Camice', day: null, hour: null },
  ];
  const substitutions = [
    { day: 'Lunedì', hour: 1, hour_to: 1, substitute: 'Prof. Bianchi (Supplenza)', sub_date: '2026-11-23' },
  ];

  const withSub = buildPackingListForDay({
    dateIso: '2026-11-23',
    dayName: 'Lunedì',
    settings: baseSettings,
    slots,
    substitutions,
    materials,
  });
  assert.deepEqual(withSub.items.map(i => i.item), ['Camice']);

  const withVacation = buildPackingListForDay({
    dateIso: '2026-11-23',
    dayName: 'Lunedì',
    settings: baseSettings,
    slots,
    materials,
    vacations: [{ name: 'Ponte', start_date: '2026-11-23', end_date: '2026-11-24' }],
  });
  assert.equal(withVacation.total, 0);
  assert.equal(withVacation.vacation.name, 'Ponte');

  const withHidden = buildPackingListForDay({
    dateIso: '2026-11-23',
    dayName: 'Lunedì',
    settings: baseSettings,
    slots,
    materials,
    hiddenHours: [1, 2],
  });
  assert.equal(withHidden.total, 0);
});

test('material editing helpers normalize payload, format scope, update immutably, and regroup', () => {
  assert.deepEqual(
    buildMaterialPayload({ subject: ' Chimica ', item: ' Camice ', scope: 'all', day: 'Lunedì', hour: 2 }),
    { subject: 'Chimica', item: 'Camice', day: null, hour: null }
  );
  assert.deepEqual(
    buildMaterialPayload({ subject: 'Motoria', item: 'Scarpe', scope: 'slot', day: 'Martedì', hour: '' }),
    { subject: 'Motoria', item: 'Scarpe', day: 'Martedì', hour: null }
  );
  assert.deepEqual(
    buildMaterialPayload({ subject: 'Motoria', item: 'Scarpe', scope: 'slot', day: 'Martedì', hour: '3' }),
    { subject: 'Motoria', item: 'Scarpe', day: 'Martedì', hour: 3 }
  );

  assert.equal(formatMaterialScope({ day: null, hour: null }), 'Ogni lezione');
  assert.equal(formatMaterialScope({ day: 'Mercoledì', hour: null }), 'Mercoledì · tutte le ore');
  assert.equal(formatMaterialScope({ day: 'Mercoledì', hour: 3 }), 'Mercoledì · 3ª ora');

  const initial = [
    { id: 1, subject: 'Chimica', item: 'Camice', day: null, hour: null },
    { id: 2, subject: 'Motoria', item: 'Scarpe', day: 'Martedì', hour: 2 },
  ];
  const updated = applyMaterialUpdate(initial, {
    id: 2,
    subject: 'Chimica',
    item: 'Occhialini',
    day: 'Mercoledì',
    hour: 3,
  });
  assert.equal(updated.length, 2);
  assert.equal(updated[1].subject, 'Chimica');
  assert.equal(updated[1].item, 'Occhialini');
  assert.equal(updated[1].day, 'Mercoledì');
  assert.equal(updated[1].hour, 3);

  const grouped = groupMaterialsBySubject(updated, [
    { subject: 'Chimica', color: '#FCE5A8' },
    { subject: 'Motoria', color: '#C4EFC4' },
  ]);
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].subject, 'Chimica');
  assert.equal(grouped[0].color, '#FCE5A8');
  assert.equal(grouped[0].items.length, 2);
});

test('buildBackpackDiff computes toRemove, toAdd, and keep between today and tomorrow', () => {
  const slots = [
    // Lunedì
    { day: 'Lunedì', hour: 1, subject: 'Storia', color: '#B45309', slot_type: 'lesson' },
    { day: 'Lunedì', hour: 2, subject: 'Matematica', color: '#2563EB', slot_type: 'lesson' },
    // Martedì
    { day: 'Martedì', hour: 1, subject: 'Matematica', color: '#2563EB', slot_type: 'lesson' },
    { day: 'Martedì', hour: 2, subject: 'Chimica', color: '#059669', slot_type: 'lesson' },
  ];
  const materials = [
    { id: 1, subject: 'Storia', item: 'Libro di Storia', day: null, hour: null },
    { id: 2, subject: 'Matematica', item: 'Calcolatrice', day: null, hour: null },
    { id: 3, subject: 'Chimica', item: 'Camice', day: null, hour: null },
  ];
  // 2026-11-23 is Monday, 2026-11-24 is Tuesday
  const diff = buildBackpackDiff({
    now: new Date(2026, 10, 23, 18, 0),
    settings: baseSettings,
    slots,
    materials,
    packedItems: [{ material_id: 3, pack_date: '2026-11-24', packed: true }],
  });

  assert.equal(diff.from.dayName, 'Lunedì');
  assert.equal(diff.from.isToday, true);
  assert.equal(diff.to.dayName, 'Martedì');
  assert.equal(diff.to.isTomorrow, true);

  assert.deepEqual(diff.toRemove.map(x => x.item), ['Libro di Storia']);
  assert.deepEqual(diff.toAdd.map(x => x.item), ['Camice']);
  assert.equal(diff.toAdd[0].packed, true);
  assert.deepEqual(diff.keep.map(x => x.item), ['Calcolatrice']);
  assert.deepEqual(diff.keep[0].fromHours, [2]);
  assert.deepEqual(diff.keep[0].hours, [1]);
  assert.equal(diff.noChanges, false);
});

test('buildBackpackDiff bridges weekends/vacations and respects substitutions', () => {
  const slots = [
    { day: 'Venerdì', hour: 1, subject: 'Motoria', color: '#10b981', slot_type: 'lesson' },
    { day: 'Venerdì', hour: 2, subject: 'Italiano', color: '#6200A9', slot_type: 'lesson' },
    { day: 'Lunedì', hour: 1, subject: 'Italiano', color: '#6200A9', slot_type: 'lesson' },
    { day: 'Lunedì', hour: 2, subject: 'Arte', color: '#D97706', slot_type: 'lesson' },
  ];
  const materials = [
    { id: 1, subject: 'Motoria', item: 'Scarpe da ginnastica', day: null, hour: null },
    { id: 2, subject: 'Italiano', item: 'Antologia', day: null, hour: null },
    { id: 3, subject: 'Arte', item: 'Album da disegno', day: null, hour: null },
  ];

  // Sunday 2026-11-22: today has no school, so `from` is Friday 2026-11-20 and `to` is Monday 2026-11-23
  // Plus substitution on Monday hour 2 skips Arte!
  const diff = buildBackpackDiff({
    now: new Date(2026, 10, 22, 19, 0),
    settings: baseSettings,
    slots,
    materials,
    substitutions: [
      { day: 'Lunedì', hour: 2, hour_to: 2, substitute: 'Prof. Rossi', sub_date: '2026-11-23' },
    ],
  });

  assert.equal(diff.from.dateIso, '2026-11-20');
  assert.equal(diff.from.isToday, false);
  assert.equal(diff.to.dateIso, '2026-11-23');
  assert.equal(diff.to.isTomorrow, true);
  assert.deepEqual(diff.toRemove.map(x => x.item), ['Scarpe da ginnastica']);
  assert.deepEqual(diff.keep.map(x => x.item), ['Antologia']);
  assert.equal(diff.toAdd.length, 0);

  const near = findSchoolDayNear({
    startDate: new Date(2026, 10, 21), // Saturday
    direction: 1,
    settings: baseSettings,
    vacations: [{ name: 'Ponte', start_date: '2026-11-23', end_date: '2026-11-23' }],
  });
  assert.equal(near.dateIso, '2026-11-24'); // Tuesday
});

test('getDiffSubjects, filterBackpackDiffBySubject, groupBackpackDiffBySubject, and getSubjectDiffSummary work cleanly', () => {
  const slots = [
    { day: 'Lunedì', hour: 1, subject: 'Storia', color: '#B45309', slot_type: 'lesson' },
    { day: 'Lunedì', hour: 2, subject: 'Matematica', color: '#2563EB', slot_type: 'lesson' },
    { day: 'Martedì', hour: 1, subject: 'Matematica', color: '#2563EB', slot_type: 'lesson' },
    { day: 'Martedì', hour: 2, subject: 'Chimica', color: '#059669', slot_type: 'lesson' },
  ];
  const materials = [
    { id: 1, subject: 'Storia', item: 'Libro di Storia', day: null, hour: null },
    { id: 2, subject: 'Matematica', item: 'Calcolatrice', day: null, hour: null },
    { id: 3, subject: 'Matematica', item: 'Righello', day: 'Martedì', hour: 1 },
    { id: 4, subject: 'Chimica', item: 'Camice', day: null, hour: null },
  ];

  const diff = buildBackpackDiff({
    now: new Date(2026, 10, 23, 18, 0),
    settings: baseSettings,
    slots,
    materials,
  });

  const subjects = getDiffSubjects(diff);
  assert.deepEqual(subjects.map(s => s.subject), ['Chimica', 'Matematica', 'Storia']);
  assert.equal(subjects[1].addCount, 1);
  assert.equal(subjects[1].keepCount, 1);

  const mathFiltered = filterBackpackDiffBySubject(diff, 'matematica');
  assert.equal(mathFiltered.toRemove.length, 0);
  assert.deepEqual(mathFiltered.toAdd.map(x => x.item), ['Righello']);
  assert.deepEqual(mathFiltered.keep.map(x => x.item), ['Calcolatrice']);

  const grouped = groupBackpackDiffBySubject(diff);
  assert.equal(grouped.length, 3);
  assert.equal(grouped[0].subject, 'Chimica');
  assert.equal(grouped[0].toAdd.length, 1);
  assert.equal(grouped[2].subject, 'Storia');
  assert.equal(grouped[2].toRemove.length, 1);

  assert.equal(getSubjectDiffSummary(diff, 'Chimica').status, 'add');
  assert.equal(getSubjectDiffSummary(diff, 'Storia').status, 'remove');
  assert.equal(getSubjectDiffSummary(diff, 'Matematica').status, 'mixed');
  assert.equal(getSubjectDiffSummary(diff, 'Fisica').status, 'none');
});

test('buildSubjectDiff identifies subjects to remove, add, and repeated across days even without materials', () => {
  const slots = [
    { day: 'Venerdì', hour: 1, subject: 'Motoria', color: '#EA580C', slot_type: 'lesson' },
    { day: 'Venerdì', hour: 2, subject: 'Matematica', color: '#2563EB', slot_type: 'lesson' },
    { day: 'Lunedì', hour: 1, subject: 'Matematica', color: '#2563EB', slot_type: 'lesson' },
    { day: 'Lunedì', hour: 2, subject: 'Chimica', color: '#059669', slot_type: 'lesson' },
    { day: 'Lunedì', hour: 3, subject: 'Matematica', color: '#2563EB', slot_type: 'lesson' },
    { day: 'Lunedì', hour: 4, subject: '', slot_type: 'free' },
    { day: 'Martedì', hour: 1, subject: 'Chimica', color: '#059669', slot_type: 'lesson' },
  ];

  // Sunday Dec 13, 2026 -> from: Friday Dec 11, to: Monday Dec 14
  const subjectDiff = buildSubjectDiff({
    now: new Date(2026, 11, 13, 12, 0),
    settings: baseSettings,
    slots,
    materials: [],
  });

  assert.equal(subjectDiff.from.dayName, 'Venerdì');
  assert.equal(subjectDiff.to.dayName, 'Lunedì');
  assert.deepEqual(subjectDiff.toRemove.map(s => s.subject), ['Motoria']);
  assert.deepEqual(subjectDiff.toAdd.map(s => s.subject), ['Chimica']);
  assert.deepEqual(subjectDiff.repeated.map(s => s.subject), ['Matematica']);
  assert.deepEqual(subjectDiff.repeated[0].fromHours, [2]);
  assert.deepEqual(subjectDiff.repeated[0].toHours, [1, 3]);

  assert.equal(getSubjectDayStatus(subjectDiff, 'Matematica').status, 'repeated');
  assert.equal(getSubjectDayStatus(subjectDiff, 'Chimica').status, 'add');
  assert.equal(getSubjectDayStatus(subjectDiff, 'Motoria').status, 'remove');
  assert.equal(getSubjectDayStatus(subjectDiff, 'Storia').status, 'none');

  const daySummary = getDaySubjectsSummary({
    dateIso: '2026-12-14',
    dayName: 'Lunedì',
    settings: baseSettings,
    slots,
    substitutions: [{ day: 'Lunedì', sub_date: '2026-12-14', hour: 2, hour_to: 2, substitute: 'Supplente' }],
  });
  assert.deepEqual(daySummary.subjects.map(s => s.subject), ['Matematica']);

  const chimicaRepeats = getSubjectConsecutiveRepeats({
    subject: 'Chimica',
    settings: baseSettings,
    slots,
  });
  assert.deepEqual(chimicaRepeats, [
    { fromDay: 'Lunedì', toDay: 'Martedì', fromHours: [2], toHours: [1] },
  ]);
});




