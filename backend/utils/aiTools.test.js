const test = require('node:test');
const assert = require('node:assert/strict');
const { pool, initDB } = require('../db/database');
const { executeToolCall, buildStudentContextSummary } = require('./aiTools');
const { fetchTimetableBundle } = require('./timetableData');

test('AI assistant tools execute real DB mutations (slots+room, tasks, grades, substitutions, materials, math)', async () => {
  await initDB();
  const username = 'ai_tool_test_' + Date.now();
  const uRes = await pool.query(
    'INSERT INTO users (username, email, password) VALUES ($1, $2, $3) RETURNING id',
    [username, `${username}@test.it`, 'hashed']
  );
  const userId = uRes.rows[0].id;
  await pool.query('INSERT INTO user_settings (user_id) VALUES ($1)', [userId]);
  await pool.query(
    'UPDATE user_settings SET school_days=$1, hours_per_day=$2, setup_complete=1 WHERE user_id=$3',
    [JSON.stringify(['Lunedì', 'Martedì', 'Venerdì']), 6, userId]
  );

  // 1. Add slot with room
  const slotRes = await executeToolCall(userId, 'upsert_slot', {
    day: 'Venerdì',
    hour: 2,
    subject: 'Matematica',
    room: 'Aula 2B',
  });
  assert.equal(slotRes.ok, true);
  assert.equal(slotRes.mutated, true);

  // 2. Add test without explicit hour -> resolves to Venerdì 2ª ora!
  const taskRes = await executeToolCall(userId, 'add_task', {
    kind: 'test',
    content: 'Verifica sulle equazioni',
    subject: 'Matematica',
  });
  assert.equal(taskRes.ok, true);
  assert.equal(taskRes.mutated, true);

  // 3. Add two grades and calculate exact needed grade for 6
  await executeToolCall(userId, 'add_grade', {
    subject: 'Matematica',
    value: 5,
    kind: 'scritto',
  });
  await executeToolCall(userId, 'add_grade', {
    subject: 'Matematica',
    value: 5.5,
    kind: 'orale',
  });

  const calcRes = await executeToolCall(userId, 'calculate_needed_grade', {
    subject: 'Matematica',
    target_average: 6,
    next_weight: 1,
  });
  assert.equal(calcRes.ok, true);
  assert.equal(calcRes.mutated, false);
  assert.equal(calcRes.currentAverage, 5.25);
  assert.equal(calcRes.neededGrade, 7.5);
  assert.equal(calcRes.achievableWithOne, true);

  // 4. Add substitution & material
  const subRes = await executeToolCall(userId, 'add_substitution', {
    substitute: 'Prof. Bianchi',
    sub_date: '2099-05-15',
    hour: 2,
  });
  assert.equal(subRes.ok, true);

  const matRes = await executeToolCall(userId, 'add_material', {
    subject: 'Matematica',
    item: 'Calcolatrice scientifica',
  });
  assert.equal(matRes.ok, true);

  // Verify bundle reflects all mutations including room and grades
  const bundle = await fetchTimetableBundle(userId, { runCleanupInBackground: false });
  assert.equal(bundle.slots.length, 1);
  assert.equal(bundle.slots[0].room, 'Aula 2B');
  assert.equal(bundle.grades.length, 2);
  assert.equal(bundle.notes.length, 1);
  assert.equal(bundle.notes[0].hour, 2);
  assert.equal(bundle.materials.length, 1);

  const ctx = buildStudentContextSummary(bundle);
  assert.equal(ctx.overallGradeAverage, 5.25);
  assert.equal(ctx.gradesBySubject[0].neededFor6, 7.5);
  assert.ok(ctx.gradesBySubject[0].grades[0].id);
  assert.ok(ctx.materials[0].id);
});

test('AI assistant tools edit, toggle, swap, and delete every platform entity cleanly', async () => {
  await initDB();
  const username = 'ai_edit_del_' + Date.now();
  const uRes = await pool.query(
    'INSERT INTO users (username, email, password) VALUES ($1, $2, $3) RETURNING id',
    [username, `${username}@test.it`, 'hashed']
  );
  const userId = uRes.rows[0].id;
  await pool.query('INSERT INTO user_settings (user_id) VALUES ($1)', [userId]);
  await pool.query(
    'UPDATE user_settings SET school_days=$1, hours_per_day=$2, setup_complete=1 WHERE user_id=$3',
    [JSON.stringify(['Lunedì', 'Martedì']), 6, userId]
  );

  // Slots: upsert, swap, delete
  await executeToolCall(userId, 'upsert_slot', { day: 'Lunedì', hour: 1, subject: 'Italiano', room: '1A' });
  await executeToolCall(userId, 'upsert_slot', { day: 'Martedì', hour: 2, subject: 'Storia', room: '2B' });
  const swapRes = await executeToolCall(userId, 'swap_slots', {
    from_day: 'Lunedì', from_hour: 1, to_day: 'Martedì', to_hour: 2,
  });
  assert.equal(swapRes.ok, true);
  let bundle = await fetchTimetableBundle(userId, { runCleanupInBackground: false });
  assert.equal(bundle.slots.find(s => s.day === 'Lunedì' && s.hour === 1).subject, 'Storia');
  assert.equal(bundle.slots.find(s => s.day === 'Martedì' && s.hour === 2).subject, 'Italiano');

  const delSlotRes = await executeToolCall(userId, 'delete_slot', { day: 'Martedì', hour: 2 });
  assert.equal(delSlotRes.ok, true);

  // Tasks: add, update, toggle done, delete
  const tAdd = await executeToolCall(userId, 'add_task', {
    kind: 'homework', content: 'Esercizi pag 10', subject: 'Storia', note_date: '2099-06-01',
  });
  const tUpd = await executeToolCall(userId, 'update_task', {
    task_id: tAdd.id, content: 'Esercizi pag 10-12', kind: 'test',
  });
  assert.equal(tUpd.ok, true);
  const tToggle = await executeToolCall(userId, 'toggle_task_done', { task_id: tAdd.id, done: true });
  assert.equal(tToggle.ok, true);
  bundle = await fetchTimetableBundle(userId, { runCleanupInBackground: false });
  assert.equal(bundle.notes[0].content, 'Esercizi pag 10-12');
  assert.equal(bundle.notes[0].kind, 'test');
  assert.equal(bundle.notes[0].done, true);
  const tDel = await executeToolCall(userId, 'delete_task', { task_id: tAdd.id });
  assert.equal(tDel.ok, true);

  // Grades: add, update, delete
  const gAdd = await executeToolCall(userId, 'add_grade', { subject: 'Storia', value: 6, kind: 'orale' });
  const gUpd = await executeToolCall(userId, 'update_grade', { grade_id: gAdd.id, value: 8, note: 'Ottimo' });
  assert.equal(gUpd.ok, true);
  bundle = await fetchTimetableBundle(userId, { runCleanupInBackground: false });
  assert.equal(bundle.grades[0].value, 8);
  assert.equal(bundle.grades[0].note, 'Ottimo');
  const gDel = await executeToolCall(userId, 'delete_grade', { grade_id: gAdd.id });
  assert.equal(gDel.ok, true);

  // Substitutions: add, update, delete
  const sAdd = await executeToolCall(userId, 'add_substitution', { substitute: 'Prof. Neri', sub_date: '2099-06-02', hour: 1 });
  const sUpd = await executeToolCall(userId, 'update_substitution', { substitution_id: sAdd.id, substitute: 'Prof. Verdi', hour_to: 2 });
  assert.equal(sUpd.ok, true);
  bundle = await fetchTimetableBundle(userId, { runCleanupInBackground: false });
  assert.equal(bundle.substitutions[0].substitute, 'Prof. Verdi');
  assert.equal(bundle.substitutions[0].hour_to, 2);
  const sDel = await executeToolCall(userId, 'delete_substitution', { substitution_id: sAdd.id });
  assert.equal(sDel.ok, true);

  // Materials + pack: add, update, pack, delete
  const mAdd = await executeToolCall(userId, 'add_material', { subject: 'Storia', item: 'Libro antico' });
  const mUpd = await executeToolCall(userId, 'update_material', { material_id: mAdd.id, item: 'Libro moderno' });
  assert.equal(mUpd.ok, true);
  const mPack = await executeToolCall(userId, 'set_material_packed', { material_id: mAdd.id, packed: true, pack_date: '2099-06-01' });
  assert.equal(mPack.ok, true);
  bundle = await fetchTimetableBundle(userId, { runCleanupInBackground: false });
  assert.equal(bundle.materials[0].item, 'Libro moderno');
  assert.equal(bundle.packedItems[0].packed, true);
  const mDel = await executeToolCall(userId, 'delete_material', { material_id: mAdd.id });
  assert.equal(mDel.ok, true);

  // Vacations: add, update, delete
  const vAdd = await executeToolCall(userId, 'add_vacation', { name: 'Pasqua', start_date: '2099-04-10', end_date: '2099-04-15' });
  const vUpd = await executeToolCall(userId, 'update_vacation', { vacation_id: vAdd.id, name: 'Vacanze Pasquali', end_date: '2099-04-16' });
  assert.equal(vUpd.ok, true);
  bundle = await fetchTimetableBundle(userId, { runCleanupInBackground: false });
  assert.equal(bundle.vacations[0].name, 'Vacanze Pasquali');
  const vDel = await executeToolCall(userId, 'delete_vacation', { vacation_id: vAdd.id });
  assert.equal(vDel.ok, true);

  // Bell schedule, settings & share link
  const bellRes = await executeToolCall(userId, 'update_bell_schedule', {
    entries: [{ hour: 1, start: '08:00', end: '08:55' }, { hour: 2, start: '08:55', end: '09:50' }],
  });
  assert.equal(bellRes.ok, true);
  const setRes = await executeToolCall(userId, 'update_school_settings', {
    theme: 'light', locked: true, hidden_hours: [6],
  });
  assert.equal(setRes.ok, true);
  const shareCreate = await executeToolCall(userId, 'manage_share_link', { action: 'create' });
  assert.equal(shareCreate.ok, true);
  assert.ok(shareCreate.shareToken);

  bundle = await fetchTimetableBundle(userId, { runCleanupInBackground: false });
  assert.equal(bundle.settings.theme, 'light');
  assert.equal(bundle.settings.locked, true);
  assert.deepEqual(bundle.settings.hiddenHours, [6]);
  assert.equal(bundle.settings.bellSchedule.default.length, 2);
  assert.equal(bundle.shareToken, shareCreate.shareToken);

  const shareRevoke = await executeToolCall(userId, 'manage_share_link', { action: 'revoke' });
  assert.equal(shareRevoke.ok, true);
  bundle = await fetchTimetableBundle(userId, { runCleanupInBackground: false });
  assert.equal(bundle.shareToken, null);

  // Absences: add, update, context summary, delete
  const aAdd = await executeToolCall(userId, 'add_absence', {
    kind: 'absence',
    absence_date: '2099-05-10',
    hours: 5,
    justified: false,
    note: 'Influenza',
  });
  assert.equal(aAdd.ok, true);
  const aLate = await executeToolCall(userId, 'add_absence', {
    kind: 'late',
    absence_date: '2099-05-12',
    hours: 1,
    subject: 'Italiano',
    justified: false,
  });
  assert.equal(aLate.ok, true);
  const aUpd = await executeToolCall(userId, 'update_absence', {
    absence_id: aAdd.id,
    justified: true,
  });
  assert.equal(aUpd.ok, true);

  bundle = await fetchTimetableBundle(userId, { runCleanupInBackground: false });
  assert.equal(bundle.absences.length, 2);
  const ctxAfterAbs = buildStudentContextSummary(bundle);
  assert.equal(ctxAfterAbs.absencesSummary.totalAbsenceDays, 1);
  assert.equal(ctxAfterAbs.absencesSummary.totalAbsenceHours, 5);
  assert.equal(ctxAfterAbs.absencesSummary.lateCount, 1);
  assert.equal(ctxAfterAbs.absencesSummary.unjustifiedCount, 1);

  const aDel1 = await executeToolCall(userId, 'delete_absence', { absence_id: aAdd.id });
  const aDel2 = await executeToolCall(userId, 'delete_absence', { absence_id: aLate.id });
  assert.equal(aDel1.ok, true);
  assert.equal(aDel2.ok, true);
});

