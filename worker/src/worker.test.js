import test from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import dbMod from '../../backend/db/database.js';
import { createWorkerApp } from './index.js';
import {
  hashPasswordPbkdf2,
  signJwt,
  verifyJwt,
  verifyPassword,
} from './crypto.js';

const { createMockDb } = dbMod;

function makeEnv(overrides = {}) {
  return {
    JWT_SECRET: 'test-worker-secret-very-long-1234567890',
    ALLOWED_ORIGINS: 'https://mio-orario.netlify.app',
    GOOGLE_CLIENT_ID: '12345.apps.googleusercontent.com',
    GEMINI_API_KEY: '',
    __TEST_DB: createMockDb(),
    ...overrides,
  };
}

async function reqJson(app, env, path, { method = 'GET', body, token, origin, headers = {} } = {}) {
  const reqHeaders = { ...headers };
  if (token) reqHeaders.Authorization = `Bearer ${token}`;
  if (origin) reqHeaders.Origin = origin;
  if (body !== undefined) reqHeaders['Content-Type'] = 'application/json';
  const res = await app.fetch(
    new Request(`https://worker.test${path}`, {
      method,
      headers: reqHeaders,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    }),
    env
  );
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* non-json */ }
  return { status: res.status, headers: res.headers, json, text };
}

test('health endpoint and CORS preflight behave identically to Express backend', async () => {
  const app = createWorkerApp();
  const env = makeEnv();

  const health = await reqJson(app, env, '/api/health', { origin: 'https://mio-orario.netlify.app' });
  assert.equal(health.status, 200);
  assert.equal(health.json.ok, true);
  assert.equal(health.headers.get('access-control-allow-origin'), 'https://mio-orario.netlify.app');
  assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
  assert.match(health.headers.get('cache-control') || '', /no-store/);

  const preflight = await reqJson(app, env, '/api/timetable/all', {
    method: 'OPTIONS',
    origin: 'https://mio-orario.netlify.app',
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), 'https://mio-orario.netlify.app');

  const blocked = await reqJson(app, env, '/api/health', { origin: 'https://evil.example' });
  assert.equal(blocked.headers.get('access-control-allow-origin'), null);
});

test('Web Crypto HS256 JWT and PBKDF2 password hashing work and verify legacy bcrypt hashes', async () => {
  const secret = 'jwt-edge-test-secret-0123456789';
  const token = await signJwt({ id: 42, username: 'Marco' }, secret, 60);
  const decoded = await verifyJwt(token, secret);
  assert.equal(decoded.id, 42);
  assert.equal(decoded.username, 'Marco');
  await assert.rejects(() => verifyJwt(token, 'wrong-secret'));

  const pbkdf2Hash = await hashPasswordPbkdf2('segreto123');
  assert.match(pbkdf2Hash, /^pbkdf2\$100000\$/);
  const okPbkdf2 = await verifyPassword('segreto123', pbkdf2Hash);
  assert.deepEqual(okPbkdf2, { valid: true, needsUpgrade: false });
  const badPbkdf2 = await verifyPassword('sbagliata', pbkdf2Hash);
  assert.deepEqual(badPbkdf2, { valid: false, needsUpgrade: false });

  const bcryptHash = await bcrypt.hash('vecchiapass', 4);
  const okLegacy = await verifyPassword('vecchiapass', bcryptHash);
  assert.deepEqual(okLegacy, { valid: true, needsUpgrade: true });
});

test('auth register/login upgrades legacy bcrypt hash, isolates users, and runs full timetable CRUD', async () => {
  const app = createWorkerApp();
  const env = makeEnv();

  // Register via Worker (uses PBKDF2)
  const reg = await reqJson(app, env, '/api/auth/register', {
    method: 'POST',
    body: { username: 'Luca', email: 'luca@example.com', password: 'password123' },
  });
  assert.equal(reg.status, 200);
  assert.ok(reg.json.token);
  const token = reg.json.token;

  const me = await reqJson(app, env, '/api/auth/me', { token });
  assert.equal(me.status, 200);
  assert.equal(me.json.username, 'Luca');
  assert.equal(me.json.hasPassword, true);

  // Settings + slot + grade + absence + share + public schedule
  const setRes = await reqJson(app, env, '/api/timetable/settings', {
    method: 'POST',
    token,
    body: { schoolDays: ['Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì'], hoursPerDay: 6 },
  });
  assert.equal(setRes.status, 200);

  await reqJson(app, env, '/api/timetable/slots', {
    method: 'POST',
    token,
    body: { day: 'Lunedì', hour: 1, subject: 'Matematica', color: '#2563eb', room: '2A' },
  });
  const gradeRes = await reqJson(app, env, '/api/timetable/grades', {
    method: 'POST',
    token,
    body: { subject: 'Matematica', value: '7½', weight: 1, kind: 'scritto', period: 1 },
  });
  assert.equal(gradeRes.status, 200);
  assert.equal(gradeRes.json.grade.value, 7.5);

  const absRes = await reqJson(app, env, '/api/timetable/absences', {
    method: 'POST',
    token,
    body: { kind: 'late', absence_date: '2026-12-18', hours: 1, subject: 'Matematica', justified: true },
  });
  assert.equal(absRes.status, 200);

  const all = await reqJson(app, env, '/api/timetable/all', { token });
  assert.equal(all.status, 200);
  assert.equal(all.json.settings.setupComplete, true);
  assert.equal(all.json.slots.length, 1);
  assert.equal(all.json.grades.length, 1);
  assert.equal(all.json.absences.length, 1);

  // Share token + public view + schedule/today
  const shareRes = await reqJson(app, env, '/api/timetable/share', { method: 'POST', token });
  assert.equal(shareRes.status, 200);
  const shareToken = shareRes.json.token;
  assert.match(shareToken, /^[a-f0-9]{36}$/);

  const pubView = await reqJson(app, env, `/api/timetable/view/${shareToken}`);
  assert.equal(pubView.status, 200);
  assert.equal(pubView.json.username, 'Luca');

  const todaySched = await reqJson(app, env, `/api/schedule/today?token=${shareToken}`);
  assert.equal(todaySched.status, 200);
  assert.equal(typeof todaySched.json.day_name, 'string');

  // Saved AI chat CRUD + undo snapshot restore
  const saveChat = await reqJson(app, env, '/api/ai/chats/chat_test_01', {
    method: 'PUT',
    token,
    body: {
      title: 'Test chat',
      messages: [
        { id: 'u1', role: 'user', text: 'Che media ho?' },
        { id: 'a1', role: 'assistant', text: 'Hai 7.5 in Matematica.' },
      ],
    },
  });
  assert.equal(saveChat.status, 200);

  const listChats = await reqJson(app, env, '/api/ai/chats', { token });
  assert.equal(listChats.status, 200);
  assert.equal(listChats.json.chats.length, 1);

  // Mutate then restore via /api/ai/undo
  const snapshot = all.json;
  await reqJson(app, env, `/api/timetable/grades/${gradeRes.json.id}`, { method: 'DELETE', token });
  const afterDel = await reqJson(app, env, '/api/timetable/grades', { token });
  assert.equal(afterDel.json.length, 0);

  const undoRes = await reqJson(app, env, '/api/ai/undo', {
    method: 'POST',
    token,
    body: { snapshot },
  });
  assert.equal(undoRes.status, 200);
  assert.equal(undoRes.json.timetableData.grades.length, 1);

  // Legacy bcrypt user auto-upgrades to PBKDF2 on login
  const legacyHash = await bcrypt.hash('oldsecret', 4);
  const insertedLegacy = await env.__TEST_DB.query(
    'INSERT INTO users (username, email, password) VALUES ($1, $2, $3) RETURNING id',
    ['Legacy', 'legacy@example.com', legacyHash]
  );
  const legacyId = insertedLegacy.rows[0].id;
  await env.__TEST_DB.query('INSERT INTO user_settings (user_id) VALUES ($1)', [legacyId]);

  const legacyLogin = await reqJson(app, env, '/api/auth/login', {
    method: 'POST',
    body: { email: 'legacy@example.com', password: 'oldsecret' },
  });
  assert.equal(legacyLogin.status, 200);
  const upgradedRow = await env.__TEST_DB.query('SELECT * FROM users WHERE id = $1', [legacyId]);
  assert.match(upgradedRow.rows[0].password, /^pbkdf2\$100000\$/);

  // Unauthenticated access rejected
  const unauth = await reqJson(app, env, '/api/timetable/all');
  assert.equal(unauth.status, 401);
});

test('AI endpoints return clean 503 when GEMINI_API_KEY is missing', async () => {
  const app = createWorkerApp();
  const env = makeEnv({ GEMINI_API_KEY: '' });
  const reg = await reqJson(app, env, '/api/auth/register', {
    method: 'POST',
    body: { username: 'Sara', email: 'sara@example.com', password: 'password123' },
  });
  const token = reg.json.token;
  const chatRes = await reqJson(app, env, '/api/ai/chat/stream', {
    method: 'POST',
    token,
    body: { message: 'Che media ho?' },
  });
  assert.equal(chatRes.status, 503);
  assert.match(chatRes.json.error, /GEMINI_API_KEY/);
});
