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

test('R2 attachments support upload, safe download headers, user isolation, delete cascade, and 10-day cleanup', async () => {
  const store = new Map();
  const mockBucket = {
    async put(key, body, options) {
      const bytes = body instanceof ArrayBuffer ? new Uint8Array(body) : new Uint8Array(body);
      store.set(key, { bytes, contentType: options?.httpMetadata?.contentType || 'application/octet-stream' });
    },
    async get(key) {
      const entry = store.get(key);
      if (!entry) return null;
      return { size: entry.bytes.byteLength, body: entry.bytes };
    },
    async delete(key) {
      store.delete(key);
    },
  };

  const app = createWorkerApp();
  const env = makeEnv({ ATTACHMENTS_BUCKET: mockBucket });
  const envNoBucket = makeEnv({ __TEST_DB: env.__TEST_DB });

  const regA = await reqJson(app, env, '/api/auth/register', {
    method: 'POST',
    body: { username: 'Alice', email: 'alice@example.com', password: 'password123' },
  });
  const tokenA = regA.json.token;

  const regB = await reqJson(app, env, '/api/auth/register', {
    method: 'POST',
    body: { username: 'Bob', email: 'bob@example.com', password: 'password123' },
  });
  const tokenB = regB.json.token;

  const noteRes = await reqJson(app, env, '/api/timetable/notes', {
    method: 'POST',
    token: tokenA,
    body: { day: 'Lunedì', hour: 1, content: 'Compito con allegati', note_date: '2026-12-28', kind: 'homework' },
  });
  const noteId = noteRes.json.id;

  // Missing R2 binding returns clean 503
  const fdMissing = new FormData();
  fdMissing.append('file', new Blob(['hello'], { type: 'text/plain' }), 'nota.txt');
  const res503 = await app.fetch(
    new Request(`https://worker.test/api/timetable/notes/${noteId}/attachments`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: fdMissing,
    }),
    envNoBucket
  );
  assert.equal(res503.status, 503);

  // Upload jfif image
  const fdImg = new FormData();
  fdImg.append('file', new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])], { type: 'application/octet-stream' }), 'foto_lavagna.jfif');
  const upImg = await app.fetch(
    new Request(`https://worker.test/api/timetable/notes/${noteId}/attachments`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: fdImg,
    }),
    env
  );
  assert.equal(upImg.status, 200);
  const imgJson = await upImg.json();
  assert.equal(imgJson.attachment.mime_type, 'image/jpeg');
  assert.equal(imgJson.attachment.storage_key, undefined);
  assert.equal(store.size, 1);

  // Upload SVG — must be served as attachment (never inline) to prevent stored XSS
  const fdSvg = new FormData();
  fdSvg.append('file', new Blob(['<svg xmlns="http://www.w3.org/2000/svg"></svg>'], { type: 'image/svg+xml' }), 'schema.svg');
  const upSvg = await app.fetch(
    new Request(`https://worker.test/api/timetable/notes/${noteId}/attachments`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: fdSvg,
    }),
    env
  );
  assert.equal(upSvg.status, 200);
  const svgJson = await upSvg.json();
  assert.equal(store.size, 2);

  // Reject disallowed extension
  const fdBad = new FormData();
  fdBad.append('file', new Blob(['bad'], { type: 'application/octet-stream' }), 'script.exe');
  const upBad = await app.fetch(
    new Request(`https://worker.test/api/timetable/notes/${noteId}/attachments`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: fdBad,
    }),
    env
  );
  assert.equal(upBad.status, 400);

  // Bundle returns public attachments without storage_key
  const bundleA = await reqJson(app, env, '/api/timetable/all', { token: tokenA });
  assert.equal(bundleA.json.attachments.length, 2);
  assert.equal(bundleA.json.attachments[0].storage_key, undefined);

  // Download headers: jfif inline, svg attachment, nosniff always
  const dlImg = await app.fetch(
    new Request(`https://worker.test/api/timetable/attachments/${imgJson.attachment.id}`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    }),
    env
  );
  assert.equal(dlImg.status, 200);
  assert.match(dlImg.headers.get('content-disposition') || '', /^inline;/);
  assert.equal(dlImg.headers.get('x-content-type-options'), 'nosniff');

  const dlSvg = await app.fetch(
    new Request(`https://worker.test/api/timetable/attachments/${svgJson.attachment.id}`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    }),
    env
  );
  assert.equal(dlSvg.status, 200);
  assert.match(dlSvg.headers.get('content-disposition') || '', /^attachment;/);

  // Ownership isolation: Bob cannot read or delete Alice's attachment
  const bobRead = await app.fetch(
    new Request(`https://worker.test/api/timetable/attachments/${imgJson.attachment.id}`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    }),
    env
  );
  assert.equal(bobRead.status, 404);
  const bobDel = await reqJson(app, env, `/api/timetable/attachments/${imgJson.attachment.id}`, {
    method: 'DELETE',
    token: tokenB,
  });
  assert.equal(bobDel.status, 404);

  // Deleting single attachment removes R2 object too
  const delSvg = await reqJson(app, env, `/api/timetable/attachments/${svgJson.attachment.id}`, {
    method: 'DELETE',
    token: tokenA,
  });
  assert.equal(delSvg.status, 200);
  assert.equal(store.size, 1);

  // Old completed task (>10 days) auto-deletes both note and R2 object on GET /all
  await reqJson(app, env, `/api/timetable/notes/${noteId}`, {
    method: 'PUT',
    token: tokenA,
    body: { content: 'Compito vecchio', note_date: '2026-01-01', kind: 'homework' },
  });
  await reqJson(app, env, `/api/timetable/notes/${noteId}/done`, {
    method: 'PATCH',
    token: tokenA,
    body: { done: true },
  });
  const afterCleanup = await reqJson(app, env, '/api/timetable/all', { token: tokenA });
  assert.equal(afterCleanup.json.notes.length, 0);
  assert.equal(afterCleanup.json.attachments.length, 0);
  assert.equal(afterCleanup.json.storageStats.retentionDays, 10);
  assert.equal(afterCleanup.json.storageStats.totalBytes, 0);
  assert.equal(afterCleanup.json.storageStats.isWarning, false);
  assert.equal(store.size, 0);
});

