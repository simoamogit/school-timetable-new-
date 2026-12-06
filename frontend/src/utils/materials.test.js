import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getMaterialsForSlot,
  buildPackingListForDay,
  getUniqueSubjects,
  findMatchingSubject,
  filterSubjectSuggestions,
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
