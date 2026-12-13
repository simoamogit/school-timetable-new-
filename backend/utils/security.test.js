const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const rateLimit = require('../middleware/rateLimit');
const authRoutes = require('../routes/auth');
const timetableRoutes = require('../routes/timetable');
const aiRoutes = require('../routes/ai');

function createTestServer() {
  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRoutes);
  app.use('/api/timetable', timetableRoutes);
  app.use('/api/ai', aiRoutes);
  return new Promise(resolve => {
    const srv = app.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      resolve({ srv, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

test('rateLimit throttles per custom user key without blocking different users', () => {
  const mw = rateLimit({ windowMs: 60_000, max: 2, keyGenerator: req => req.userId });
  const call = (userId) => {
    let nextCalled = false;
    let statusCode = 200;
    const headers = {};
    mw(
      { userId, ip: '1.2.3.4' },
      {
        set: (k, v) => { headers[k] = v; },
        status: (code) => ({ json: () => { statusCode = code; } }),
      },
      () => { nextCalled = true; }
    );
    return { nextCalled, statusCode, headers };
  };

  assert.equal(call('u1').nextCalled, true);
  assert.equal(call('u1').nextCalled, true);
  const blocked = call('u1');
  assert.equal(blocked.nextCalled, false);
  assert.equal(blocked.statusCode, 429);
  assert.ok(blocked.headers['Retry-After']);

  // Different user on the same school IP is unaffected
  assert.equal(call('u2').nextCalled, true);
});

test('auth validation, unauthenticated access blocking, and per-user data isolation', async () => {
  const { srv, baseUrl } = await createTestServer();
  try {
    // 1. Unauthenticated protected calls rejected with 401
    const unauthAll = await fetch(`${baseUrl}/api/timetable/all`);
    assert.equal(unauthAll.status, 401);

    const unauthAi = await fetch(`${baseUrl}/api/ai/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'ciao' }),
    });
    assert.equal(unauthAi.status, 401);

    // 2. Oversized password rejected (bcrypt DoS guard)
    const badPass = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'testu', email: 'testu@example.com', password: 'x'.repeat(200) }),
    });
    assert.equal(badPass.status, 400);

    // 3. Register User A & User B, verify case-insensitive login and strict row isolation
    const rA = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alice_sec', email: 'Alice.Sec@example.com', password: 'Password123!' }),
    }).then(r => r.json());
    assert.ok(rA.token);

    const loginA = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'alice.sec@example.com', password: 'Password123!' }),
    });
    assert.equal(loginA.status, 200);

    const rB = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'bob_sec', email: 'bob.sec@example.com', password: 'Password123!' }),
    }).then(r => r.json());
    assert.ok(rB.token);

    // Alice creates a grade
    const gA = await fetch(`${baseUrl}/api/timetable/grades`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${rA.token}` },
      body: JSON.stringify({ subject: 'Fisica', value: '8', kind: 'scritto', period: 1 }),
    }).then(r => r.json());
    assert.ok(gA.id);

    // Bob tries to modify or delete Alice's grade -> must fail (404) and never touch Alice's row
    const bobEdit = await fetch(`${baseUrl}/api/timetable/grades/${gA.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${rB.token}` },
      body: JSON.stringify({ subject: 'Fisica', value: '2', kind: 'scritto', period: 1 }),
    });
    assert.equal(bobEdit.status, 404);

    await fetch(`${baseUrl}/api/timetable/grades/${gA.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${rB.token}` },
    });

    const aliceGrades = await fetch(`${baseUrl}/api/timetable/grades`, {
      headers: { Authorization: `Bearer ${rA.token}` },
    }).then(r => r.json());
    assert.equal(aliceGrades.length, 1);
    assert.equal(aliceGrades[0].value, 8);

    // 4. Saved AI chats isolation
    const chatPutA = await fetch(`${baseUrl}/api/ai/chats/chat_alice_1`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${rA.token}` },
      body: JSON.stringify({
        title: 'Media matematica',
        messages: [{ id: 'm1', role: 'user', text: 'Quanto mi serve?' }],
      }),
    });
    assert.equal(chatPutA.status, 200);

    // Bob cannot overwrite or delete Alice's chat ID
    const chatPutB = await fetch(`${baseUrl}/api/ai/chats/chat_alice_1`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${rB.token}` },
      body: JSON.stringify({ title: 'Hijack', messages: [] }),
    });
    assert.equal(chatPutB.status, 404);

    await fetch(`${baseUrl}/api/ai/chats/chat_alice_1`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${rB.token}` },
    });

    const aliceChats = await fetch(`${baseUrl}/api/ai/chats`, {
      headers: { Authorization: `Bearer ${rA.token}` },
    }).then(r => r.json());
    assert.equal(aliceChats.chats.length, 1);
    assert.equal(aliceChats.chats[0].title, 'Media matematica');
  } finally {
    await new Promise(resolve => srv.close(resolve));
  }
});

test('POST /api/ai/chat/stream delivers full SSE events without aborting when POST body ends', async () => {
  const llmSrv = http.createServer((req, res) => {
    if (req.url === '/chat/completions' && req.method === 'POST') {
      req.resume();
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write('data: {"choices":[{"delta":{"content":"Ciao "}}]}\n\n');
        setTimeout(() => {
          res.write('data: {"choices":[{"delta":{"content":"Simone!"}}]}\n\n');
          res.write('data: [DONE]\n\n');
          res.end();
        }, 25);
      });
      return;
    }
    res.writeHead(404).end();
  });

  await new Promise(resolve => llmSrv.listen(0, '127.0.0.1', resolve));
  const { port: llmPort } = llmSrv.address();
  const prevLocalUrl = process.env.LOCAL_LLM_URL;
  process.env.LOCAL_LLM_URL = `http://127.0.0.1:${llmPort}`;

  const { srv, baseUrl } = await createTestServer();
  try {
    const uname = `sse_${Date.now()}`;
    const reg = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: uname, email: `${uname}@example.com`, password: 'Password123!' }),
    }).then(r => r.json());
    assert.ok(reg.token);

    const streamRes = await fetch(`${baseUrl}/api/ai/chat/stream`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${reg.token}`,
      },
      body: JSON.stringify({ message: 'Saluta', history: [] }),
    });
    assert.equal(streamRes.status, 200);
    assert.match(streamRes.headers.get('content-type') || '', /text\/event-stream/);
    const rawSse = await streamRes.text();
    assert.match(rawSse, /event: status/);
    assert.match(rawSse, /event: delta/);
    assert.match(rawSse, /Ciao /);
    assert.match(rawSse, /Simone!/);
    assert.match(rawSse, /event: done/);
  } finally {
    if (prevLocalUrl === undefined) delete process.env.LOCAL_LLM_URL;
    else process.env.LOCAL_LLM_URL = prevLocalUrl;
    await new Promise(resolve => srv.close(resolve));
    await new Promise(resolve => llmSrv.close(resolve));
  }
});

test('POST /api/ai/chat/stream forwards image parts, emits undoSnapshot on mutation, and POST /api/ai/undo restores state cleanly', async () => {
  let receivedImagePart = false;
  let roundCount = 0;

  const llmSrv = http.createServer((req, res) => {
    if (req.url === '/chat/completions' && req.method === 'POST') {
      let body = '';
      req.on('data', chunk => { body += chunk; });
      req.on('end', () => {
        roundCount += 1;
        const parsed = JSON.parse(body || '{}');
        const userMsg = (parsed.messages || []).find(m => m.role === 'user');
        if (Array.isArray(userMsg?.content) && userMsg.content.some(p => p.type === 'image_url' && String(p.image_url?.url || '').startsWith('data:image/png;base64,'))) {
          receivedImagePart = true;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        if (roundCount === 1) {
          res.end(JSON.stringify({
            choices: [{
              message: {
                role: 'assistant',
                content: null,
                tool_calls: [{
                  id: 'call_1',
                  type: 'function',
                  function: {
                    name: 'upsert_slot',
                    arguments: JSON.stringify({ day: 'Lunedì', hour: 2, subject: 'Fisica', room: 'Lab 1' }),
                  },
                }],
              },
            }],
          }));
          return;
        }
        res.end(JSON.stringify({
          choices: [{
            message: {
              role: 'assistant',
              content: 'Ho aggiornato Lunedì 2ª ora con Fisica.',
            },
          }],
        }));
      });
      return;
    }
    res.writeHead(404).end();
  });

  await new Promise(resolve => llmSrv.listen(0, '127.0.0.1', resolve));
  const { port: llmPort } = llmSrv.address();
  const prevLocalUrl = process.env.LOCAL_LLM_URL;
  process.env.LOCAL_LLM_URL = `http://127.0.0.1:${llmPort}`;

  const { srv, baseUrl } = await createTestServer();
  try {
    const uname = `undo_${Date.now()}`;
    const reg = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: uname, email: `${uname}@example.com`, password: 'Password123!' }),
    }).then(r => r.json());
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${reg.token}` };

    // Seed initial timetable state (settings + slot + material + packedItem + absence)
    await fetch(`${baseUrl}/api/timetable/settings`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ schoolDays: ['Lunedì', 'Martedì'], hoursPerDay: 6 }),
    });
    await fetch(`${baseUrl}/api/timetable/slots`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ day: 'Lunedì', hour: 1, subject: 'Matematica', color: '#2563eb', slot_type: 'subject', room: '1A' }),
    });
    const matRes = await fetch(`${baseUrl}/api/timetable/materials`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ subject: 'Matematica', item: 'Quaderno' }),
    }).then(r => r.json());
    await fetch(`${baseUrl}/api/timetable/materials/pack`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ materialId: matRes.id, packDate: '2026-12-14', packed: true }),
    });
    const absRes = await fetch(`${baseUrl}/api/timetable/absences`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ kind: 'late', absence_date: '2026-12-10', hours: 1, subject: 'Matematica', justified: false }),
    }).then(r => r.json());
    assert.ok(absRes.id);

    // Send image-only prompt to stream endpoint
    const tinypngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const streamRes = await fetch(`${baseUrl}/api/ai/chat/stream`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        message: '',
        images: [{ mimeType: 'image/png', data: tinypngBase64 }],
        history: [],
      }),
    });
    assert.equal(streamRes.status, 200);
    const rawSse = await streamRes.text();
    assert.equal(receivedImagePart, true);

    const doneMatch = rawSse.match(/event: done\ndata: (.+)\n\n/);
    assert.ok(doneMatch);
    const donePayload = JSON.parse(doneMatch[1]);
    assert.equal(donePayload.mutated, true);
    assert.ok(donePayload.undoSnapshot);
    assert.equal(donePayload.timetableData.slots.length, 2);

    // Undo mutation via POST /api/ai/undo
    const undoRes = await fetch(`${baseUrl}/api/ai/undo`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ snapshot: donePayload.undoSnapshot }),
    }).then(r => r.json());

    assert.equal(undoRes.ok, true);
    assert.equal(undoRes.timetableData.slots.length, 1);
    assert.equal(undoRes.timetableData.slots[0].subject, 'Matematica');
    assert.equal(undoRes.timetableData.materials.length, 1);
    assert.equal(undoRes.timetableData.packedItems.length, 1);
    assert.equal(undoRes.timetableData.packedItems[0].material_id, undoRes.timetableData.materials[0].id);
    assert.equal(undoRes.timetableData.absences.length, 1);
    assert.equal(undoRes.timetableData.absences[0].kind, 'late');
  } finally {
    if (prevLocalUrl === undefined) delete process.env.LOCAL_LLM_URL;
    else process.env.LOCAL_LLM_URL = prevLocalUrl;
    await new Promise(resolve => srv.close(resolve));
    await new Promise(resolve => llmSrv.close(resolve));
  }
});


