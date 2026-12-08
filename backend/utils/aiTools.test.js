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
});
