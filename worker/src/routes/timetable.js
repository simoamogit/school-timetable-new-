// worker/src/routes/timetable.js
import { Hono } from 'hono';
import timetableData from '../../../backend/utils/timetableData.js';
import attachmentRules from '../../../backend/utils/attachmentRules.js';
import gradeMath from '../../../backend/utils/gradeMath.js';
import { randomHex, resolveJwtSecret, verifyJwt } from '../crypto.js';
import { createAuthMiddleware, createRateLimit } from '../rateLimit.js';

const { parseBellSchedule, cleanupExpired, fetchTimetableBundle, fetchGlobalAttachmentStats, todayIsoRome } = timetableData;
const { validateAttachmentMeta, safeContentDisposition, toPublicAttachment, buildStorageStats, MAX_FILE_BYTES } = attachmentRules;
const { normalizeGradeValue } = gradeMath;

async function deleteR2Objects(bucket, keys = []) {
  if (!bucket || !Array.isArray(keys) || keys.length === 0) return;
  const unique = [...new Set(keys.filter(Boolean))];
  await Promise.all(unique.map(key => Promise.resolve(bucket.delete(key)).catch(() => {})));
}

const NOTE_KINDS = ['note', 'homework', 'test'];
const normKind = k => (NOTE_KINDS.includes(k) ? k : 'note');
const GRADE_KINDS = ['scritto', 'orale', 'pratico'];
const normGradeKind = k => (GRADE_KINDS.includes(k) ? k : 'scritto');
const normAbsenceKind = raw => (['absence', 'late', 'early_exit'].includes(raw) ? raw : 'absence');
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const VALID_DAYS = ['Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì', 'Sabato', 'Domenica'];

function sanitizeBellEntries(list) {
  if (!Array.isArray(list)) return null;
  const cleaned = [];
  for (const item of list) {
    const hour = Number(item?.hour);
    const start = typeof item?.start === 'string' ? item.start.trim() : '';
    const end = typeof item?.end === 'string' ? item.end.trim() : '';
    const ms = TIME_RE.exec(start);
    const me = TIME_RE.exec(end);
    if (!Number.isInteger(hour) || hour < 1 || hour > 12 || !ms || !me) return null;
    const sMin = Number(ms[1]) * 60 + Number(ms[2]);
    const eMin = Number(me[1]) * 60 + Number(me[2]);
    if (eMin <= sMin) return null;
    cleaned.push({ hour, start, end, sMin, eMin });
  }
  cleaned.sort((a, b) => a.hour - b.hour);
  for (let i = 1; i < cleaned.length; i += 1) {
    if (cleaned[i].hour === cleaned[i - 1].hour) return null;
    if (cleaned[i].sMin < cleaned[i - 1].eMin) return null;
  }
  return cleaned.map(({ hour, start, end }) => ({ hour, start, end }));
}

function sanitizeBellSchedule(input) {
  if (Array.isArray(input)) {
    const def = sanitizeBellEntries(input);
    return def ? { default: def, byDay: {} } : null;
  }
  if (input && typeof input === 'object') {
    const def = input.default === undefined ? [] : sanitizeBellEntries(input.default);
    if (!def) return null;
    const byDay = {};
    if (input.byDay !== undefined) {
      if (!input.byDay || typeof input.byDay !== 'object' || Array.isArray(input.byDay)) return null;
      for (const [day, entries] of Object.entries(input.byDay)) {
        if (!VALID_DAYS.includes(day)) return null;
        if (Array.isArray(entries) && entries.length === 0) continue;
        const clean = sanitizeBellEntries(entries);
        if (!clean) return null;
        byDay[day] = clean;
      }
    }
    return { default: def, byDay };
  }
  return null;
}

async function safeJson(c) {
  try {
    return await c.req.json();
  } catch {
    return {};
  }
}

async function logChange(db, userId, action, details) {
  try {
    await db.query(
      'INSERT INTO change_log (user_id, action, details) VALUES ($1, $2, $3)',
      [userId, action, JSON.stringify(details)]
    );
  } catch {
    // Non-blocking audit log
  }
}

const timetableRouter = new Hono();
const publicViewLimit = createRateLimit({ max: 60 });
const authGuard = createAuthMiddleware(resolveJwtSecret, verifyJwt);

timetableRouter.get('/view/:token', publicViewLimit, async (c) => {
  const db = c.get('db');
  const token = c.req.param('token');
  if (!/^[a-f0-9]{16,64}$/.test(token)) {
    return c.json({ error: 'Link non valido o scaduto' }, 404);
  }
  try {
    const t = await db.query(
      'SELECT u.id, u.username FROM share_tokens st JOIN users u ON u.id = st.user_id WHERE st.token=$1',
      [token]
    );
    const owner = t.rows[0];
    if (!owner) return c.json({ error: 'Link non valido o scaduto' }, 404);
    const bundle = await fetchTimetableBundle(owner.id, { runCleanupInBackground: false });
    return c.json({
      username: owner.username,
      avatarColor: bundle.settings.avatarColor,
      settings: {
        schoolDays: bundle.settings.schoolDays,
        hoursPerDay: bundle.settings.hoursPerDay,
        hiddenHours: bundle.settings.hiddenHours,
        bellSchedule: bundle.settings.bellSchedule,
      },
      slots: bundle.slots,
      notes: bundle.notes,
      substitutions: bundle.substitutions,
      vacations: bundle.vacations,
      materials: bundle.materials,
    });
  } catch (e) {
    console.error(e);
    return c.json({ error: 'Errore server' }, 500);
  }
});

timetableRouter.use('*', authGuard);

timetableRouter.get('/all', async (c) => {
  const user = c.get('user');
  const bucket = c.env?.ATTACHMENTS_BUCKET || null;
  try {
    // Cleanup expired notes (>10 days completed tasks, past plain notes) + their R2 files
    // synchronously before the per-request DB connection closes in middleware.
    await cleanupExpired(user.id, {
      onDeleteKeys: bucket ? (keys) => deleteR2Objects(bucket, keys) : undefined,
    });
    const bundle = await fetchTimetableBundle(user.id, { runCleanupInBackground: false });
    return c.json(bundle);
  } catch (e) {
    console.error(e);
    return c.json({ error: 'Errore server' }, 500);
  }
});

timetableRouter.get('/settings', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  try {
    const r = await db.query('SELECT * FROM user_settings WHERE user_id=$1', [user.id]);
    const s = r.rows[0];
    if (!s) return c.json({ setupComplete: false });
    return c.json({
      setupComplete: s.setup_complete === 1,
      schoolDays: JSON.parse(s.school_days),
      hoursPerDay: s.hours_per_day,
      locked: s.locked === 1,
      theme: s.theme || 'dark',
      avatarColor: s.avatar_color || '#2563eb',
      hiddenHours: JSON.parse(s.hidden_hours || '[]'),
      bellSchedule: parseBellSchedule(s.bell_schedule),
    });
  } catch {
    return c.json({ error: 'Errore server' }, 500);
  }
});

timetableRouter.post('/settings', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const { schoolDays, hoursPerDay } = await safeJson(c);
  if (!schoolDays || !hoursPerDay) return c.json({ error: 'Dati mancanti' }, 400);
  try {
    await db.query(
      'UPDATE user_settings SET school_days=$1, hours_per_day=$2, setup_complete=1 WHERE user_id=$3',
      [JSON.stringify(schoolDays), hoursPerDay, user.id]
    );
    return c.json({ ok: true });
  } catch {
    return c.json({ error: 'Errore server' }, 500);
  }
});

timetableRouter.post('/settings/reset', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM slots WHERE user_id=$1', [user.id]);
    await client.query(
      "UPDATE user_settings SET setup_complete=0, school_days='[]', hours_per_day=6 WHERE user_id=$1",
      [user.id]
    );
    await client.query('COMMIT');
    await logChange(db, user.id, 'timetable_reset', {});
    return c.json({ ok: true });
  } catch (e) {
    await client.query('ROLLBACK');
    console.error(e);
    return c.json({ error: 'Errore server' }, 500);
  } finally {
    client.release();
  }
});

timetableRouter.post('/settings/lock', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const { locked } = await safeJson(c);
  try {
    await db.query('UPDATE user_settings SET locked=$1 WHERE user_id=$2', [locked ? 1 : 0, user.id]);
    return c.json({ ok: true });
  } catch {
    return c.json({ error: 'Errore server' }, 500);
  }
});

timetableRouter.post('/settings/theme', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const { theme } = await safeJson(c);
  try {
    await db.query('UPDATE user_settings SET theme=$1 WHERE user_id=$2', [theme, user.id]);
    return c.json({ ok: true });
  } catch {
    return c.json({ error: 'Errore server' }, 500);
  }
});

timetableRouter.post('/settings/hidden-hours', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const { hiddenHours } = await safeJson(c);
  try {
    await db.query(
      'UPDATE user_settings SET hidden_hours=$1 WHERE user_id=$2',
      [JSON.stringify(hiddenHours), user.id]
    );
    return c.json({ ok: true });
  } catch {
    return c.json({ error: 'Errore server' }, 500);
  }
});

timetableRouter.post('/settings/avatar', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const { avatarColor } = await safeJson(c);
  try {
    await db.query('UPDATE user_settings SET avatar_color=$1 WHERE user_id=$2', [avatarColor, user.id]);
    return c.json({ ok: true });
  } catch {
    return c.json({ error: 'Errore server' }, 500);
  }
});

timetableRouter.post('/settings/bell-schedule', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const body = await safeJson(c);
  const sanitized = sanitizeBellSchedule(body.bellSchedule);
  if (!sanitized) return c.json({ error: 'Orari non validi o sovrapposti' }, 400);
  try {
    await db.query(
      'UPDATE user_settings SET bell_schedule=$1 WHERE user_id=$2',
      [JSON.stringify(sanitized), user.id]
    );
    await logChange(db, user.id, 'bell_schedule_updated', {
      count: sanitized.default.length,
      customDays: Object.keys(sanitized.byDay),
    });
    return c.json({ ok: true, bellSchedule: sanitized });
  } catch {
    return c.json({ error: 'Errore server' }, 500);
  }
});

timetableRouter.post('/settings/max-absences', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const body = await safeJson(c);
  const raw = Number(body?.maxAbsences);
  if (!Number.isInteger(raw) || raw < 1 || raw > 250) {
    return c.json({ error: 'Soglia assenze non valida (1–250)' }, 400);
  }
  try {
    await db.query('UPDATE user_settings SET max_absences=$1 WHERE user_id=$2', [raw, user.id]);
    return c.json({ ok: true, maxAbsences: raw });
  } catch {
    return c.json({ error: 'Errore server' }, 500);
  }
});

timetableRouter.get('/slots', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  try {
    const r = await db.query('SELECT * FROM slots WHERE user_id=$1', [user.id]);
    return c.json(r.rows);
  } catch {
    return c.json({ error: 'Errore server' }, 500);
  }
});

timetableRouter.post('/slots', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const body = await safeJson(c);
  const { day, hour, subject, color, slot_type } = body;
  const room = String(body.room || '').trim().slice(0, 60);
  try {
    const old = await db.query('SELECT * FROM slots WHERE user_id=$1 AND day=$2 AND hour=$3', [user.id, day, hour]);
    await db.query(
      `INSERT INTO slots (user_id, day, hour, subject, color, slot_type, room) VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (user_id, day, hour) DO UPDATE SET subject=EXCLUDED.subject, color=EXCLUDED.color, slot_type=EXCLUDED.slot_type, room=EXCLUDED.room`,
      [user.id, day, hour, subject || '', color || '#2563eb', slot_type || 'subject', slot_type === 'free' ? '' : room]
    );
    const oldRow = old.rows[0];
    const type = slot_type || 'subject';
    if (type === 'free' && oldRow?.slot_type !== 'free') {
      await logChange(db, user.id, 'slot_free', { day, hour, subject: oldRow?.subject || '' });
    } else if (oldRow?.subject !== subject) {
      await logChange(db, user.id, 'slot_changed', {
        day,
        hour,
        from: oldRow?.subject || '(vuoto)',
        to: subject || '(vuoto)',
      });
    }
    return c.json({ ok: true });
  } catch (e) {
    console.error(e);
    return c.json({ error: 'Errore server' }, 500);
  }
});

timetableRouter.delete('/slots', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const { day, hour } = await safeJson(c);
  try {
    const r = await db.query(
      'DELETE FROM slots WHERE user_id=$1 AND day=$2 AND hour=$3 RETURNING *',
      [user.id, day, hour]
    );
    if (r.rows[0]) {
      await logChange(db, user.id, 'slot_deleted', { day, hour, subject: r.rows[0].subject });
    }
    return c.json({ ok: true });
  } catch {
    return c.json({ error: 'Errore server' }, 500);
  }
});

timetableRouter.post('/slots/swap', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const { from, to } = await safeJson(c);
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const fR = await client.query('SELECT * FROM slots WHERE user_id=$1 AND day=$2 AND hour=$3', [user.id, from.day, from.hour]);
    const tR = await client.query('SELECT * FROM slots WHERE user_id=$1 AND day=$2 AND hour=$3', [user.id, to.day, to.hour]);
    const f = fR.rows[0];
    const t = tR.rows[0];

    const upsert = (d, h, sub, col, st, rm) => client.query(
      `INSERT INTO slots (user_id,day,hour,subject,color,slot_type,room) VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (user_id,day,hour) DO UPDATE SET subject=EXCLUDED.subject,color=EXCLUDED.color,slot_type=EXCLUDED.slot_type,room=EXCLUDED.room`,
      [user.id, d, h, sub, col, st, rm || '']
    );
    const del = (d, h) => client.query('DELETE FROM slots WHERE user_id=$1 AND day=$2 AND hour=$3', [user.id, d, h]);

    if (t) await upsert(from.day, from.hour, t.subject, t.color, t.slot_type || 'subject', t.room || '');
    else await del(from.day, from.hour);

    if (f) await upsert(to.day, to.hour, f.subject, f.color, f.slot_type || 'subject', f.room || '');
    else await del(to.day, to.hour);

    await client.query('COMMIT');
    await logChange(db, user.id, 'slot_swapped', {
      from: { day: from.day, hour: from.hour, subject: f?.subject },
      to: { day: to.day, hour: to.hour, subject: t?.subject },
    });
    return c.json({ ok: true });
  } catch (e) {
    await client.query('ROLLBACK');
    console.error(e);
    return c.json({ error: 'Errore swap' }, 500);
  } finally {
    client.release();
  }
});

timetableRouter.get('/notes', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  try {
    const r = await db.query('SELECT * FROM notes WHERE user_id=$1 ORDER BY created_at DESC', [user.id]);
    return c.json(r.rows);
  } catch {
    return c.json({ error: 'Errore server' }, 500);
  }
});

timetableRouter.post('/notes', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const body = await safeJson(c);
  const { day, hour, content, note_date } = body;
  const kind = normKind(body.kind);
  const subject = body.subject ? String(body.subject).trim() : null;
  if (!content) return c.json({ error: 'Contenuto obbligatorio' }, 400);
  try {
    const r = await db.query(
      'INSERT INTO notes (user_id, day, hour, content, note_date, kind, done, subject) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id',
      [user.id, day, hour, content, note_date || null, kind, false, subject]
    );
    await logChange(db, user.id, kind === 'note' ? 'note_added' : `${kind}_added`, {
      day,
      hour,
      preview: content.slice(0, 40),
    });
    return c.json({ id: r.rows[0].id });
  } catch {
    return c.json({ error: 'Errore server' }, 500);
  }
});

timetableRouter.put('/notes/:id', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const body = await safeJson(c);
  const { content, note_date, day, hour, subject } = body;
  if (!content) return c.json({ error: 'Contenuto obbligatorio' }, 400);
  try {
    const kind = body.kind === undefined ? null : normKind(body.kind);
    const nextDay = day !== undefined ? (day || null) : null;
    const nextHour = hour !== undefined && hour !== null && hour !== '' ? Number(hour) : null;
    const nextSubject = subject !== undefined ? (subject ? String(subject).trim() : null) : null;
    const r = await db.query(
      `UPDATE notes
       SET content=$1,
           note_date=$2,
           kind=COALESCE($3, kind),
           day=COALESCE($4, day),
           hour=COALESCE($5, hour),
           subject=COALESCE($6, subject)
       WHERE id=$7 AND user_id=$8
       RETURNING *`,
      [content, note_date || null, kind, nextDay, nextHour, nextSubject, c.req.param('id'), user.id]
    );
    return c.json({ ok: true, note: r.rows[0] || null });
  } catch {
    return c.json({ error: 'Errore server' }, 500);
  }
});

timetableRouter.patch('/notes/:id/done', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const body = await safeJson(c);
  try {
    const done = Boolean(body.done);
    const r = await db.query(
      'UPDATE notes SET done=$1 WHERE id=$2 AND user_id=$3 RETURNING day, hour, kind, content',
      [done, c.req.param('id'), user.id]
    );
    if (r.rows[0]) {
      await logChange(db, user.id, done ? 'task_done' : 'task_undone', {
        day: r.rows[0].day,
        hour: r.rows[0].hour,
        kind: r.rows[0].kind,
        preview: r.rows[0].content.slice(0, 40),
      });
    }
    return c.json({ ok: true });
  } catch {
    return c.json({ error: 'Errore server' }, 500);
  }
});

timetableRouter.delete('/notes/:id', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const noteId = c.req.param('id');
  const bucket = c.env?.ATTACHMENTS_BUCKET || null;
  try {
    if (bucket) {
      const attRows = await db.query(
        'SELECT storage_key FROM attachments WHERE note_id=$1 AND user_id=$2',
        [noteId, user.id]
      ).catch(() => ({ rows: [] }));
      const keys = (attRows.rows || []).map(a => a.storage_key).filter(Boolean);
      if (keys.length) await deleteR2Objects(bucket, keys);
    }
    const r = await db.query('DELETE FROM notes WHERE id=$1 AND user_id=$2 RETURNING *', [noteId, user.id]);
    if (r.rows[0]) await logChange(db, user.id, 'note_deleted', { day: r.rows[0].day, hour: r.rows[0].hour });
    const storageStats = await fetchGlobalAttachmentStats(db);
    return c.json({ ok: true, storageStats });
  } catch {
    return c.json({ error: 'Errore server' }, 500);
  }
});

// --- ATTACHMENTS (Cloudflare R2) ---
timetableRouter.post('/notes/:id/attachments', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const bucket = c.env?.ATTACHMENTS_BUCKET || null;
  if (!bucket) {
    return c.json({
      error: 'Storage allegati non ancora configurato sul Worker (collega il bucket Cloudflare R2 ATTACHMENTS_BUCKET).',
    }, 503);
  }

  const noteId = Number(c.req.param('id'));
  if (!Number.isInteger(noteId) || noteId <= 0) {
    return c.json({ error: 'Attività non valida' }, 400);
  }

  const contentLength = Number(c.req.header('content-length') || 0);
  if (contentLength > MAX_FILE_BYTES + 512 * 1024) {
    return c.json({ error: 'File troppo grande (massimo 10 MB per allegato).' }, 413);
  }

  try {
    const noteRes = await db.query('SELECT id FROM notes WHERE id=$1 AND user_id=$2', [noteId, user.id]);
    if (!noteRes.rows[0]) {
      return c.json({ error: 'Attività non trovata' }, 404);
    }

    const formData = await c.req.formData();
    const file = formData.get('file');
    if (!file || typeof file === 'string' || typeof file.arrayBuffer !== 'function') {
      return c.json({ error: 'Nessun file ricevuto' }, 400);
    }

    const [quotaRes, globalRes] = await Promise.all([
      db.query(
        'SELECT COUNT(*) FILTER (WHERE note_id=$2)::int AS cnt, COALESCE(SUM(size_bytes), 0)::bigint AS total_bytes FROM attachments WHERE user_id=$1',
        [user.id, noteId]
      ),
      db.query('SELECT COALESCE(SUM(size_bytes), 0)::bigint AS total_bytes FROM attachments').catch(() => ({ rows: [{ total_bytes: 0 }] })),
    ]);
    const existingNoteCount = Number(quotaRes.rows[0]?.cnt || 0);
    const existingUserBytes = Number(quotaRes.rows[0]?.total_bytes || 0);
    const existingTotalBytes = Number(globalRes.rows[0]?.total_bytes || 0);

    const check = validateAttachmentMeta({
      filename: file.name,
      mimeType: file.type,
      sizeBytes: file.size,
      existingNoteCount,
      existingUserBytes,
      existingTotalBytes,
    });
    if (!check.ok) {
      return c.json({ error: check.error, code: check.code }, check.status || 400);
    }

    const buffer = await file.arrayBuffer();
    if (buffer.byteLength <= 0 || buffer.byteLength > MAX_FILE_BYTES) {
      return c.json({ error: 'File non valido o superiore a 10 MB.' }, 400);
    }

    const storageKey = `${user.id}/${randomHex(16)}`;
    await bucket.put(storageKey, buffer, {
      httpMetadata: { contentType: check.mimeType },
    });

    try {
      const inserted = await db.query(
        'INSERT INTO attachments (user_id, note_id, filename, mime_type, size_bytes, storage_key) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *',
        [user.id, noteId, check.filename, check.mimeType, buffer.byteLength, storageKey]
      );
      await logChange(db, user.id, 'attachment_added', { noteId, filename: check.filename, size: buffer.byteLength });
      return c.json({
        attachment: toPublicAttachment(inserted.rows[0]),
        storageStats: buildStorageStats(existingTotalBytes + buffer.byteLength),
      });
    } catch (dbErr) {
      await deleteR2Objects(bucket, [storageKey]);
      throw dbErr;
    }
  } catch (e) {
    console.error('Upload attachment error:', e);
    return c.json({ error: 'Errore nel caricamento dell\'allegato' }, 500);
  }
});

timetableRouter.get('/attachments/:id', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const bucket = c.env?.ATTACHMENTS_BUCKET || null;
  if (!bucket) {
    return c.json({ error: 'Storage allegati non configurato sul Worker.' }, 503);
  }

  const attId = Number(c.req.param('id'));
  if (!Number.isInteger(attId) || attId <= 0) {
    return c.json({ error: 'Allegato non valido' }, 400);
  }

  try {
    const r = await db.query(
      'SELECT id, filename, mime_type, size_bytes, storage_key FROM attachments WHERE id=$1 AND user_id=$2',
      [attId, user.id]
    );
    const meta = r.rows[0];
    if (!meta) return c.json({ error: 'Allegato non trovato' }, 404);

    const obj = await bucket.get(meta.storage_key);
    if (!obj) return c.json({ error: 'File non più disponibile nello storage' }, 404);

    const headers = new Headers(c.get('corsHeaders') || {});
    headers.set('Content-Type', meta.mime_type || 'application/octet-stream');
    headers.set('Content-Disposition', safeContentDisposition(meta.filename, meta.mime_type));
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Cache-Control', 'private, no-store');
    if (obj.size !== undefined) headers.set('Content-Length', String(obj.size));

    return new Response(obj.body, { status: 200, headers });
  } catch (e) {
    console.error('Download attachment error:', e);
    return c.json({ error: 'Errore nel recupero dell\'allegato' }, 500);
  }
});

timetableRouter.delete('/attachments/:id', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const bucket = c.env?.ATTACHMENTS_BUCKET || null;
  const attId = Number(c.req.param('id'));
  if (!Number.isInteger(attId) || attId <= 0) {
    return c.json({ error: 'Allegato non valido' }, 400);
  }

  try {
    const removed = await db.query(
      'DELETE FROM attachments WHERE id=$1 AND user_id=$2 RETURNING *',
      [attId, user.id]
    );
    const meta = removed.rows[0];
    if (!meta) return c.json({ error: 'Allegato non trovato' }, 404);
    if (bucket && meta.storage_key) {
      await deleteR2Objects(bucket, [meta.storage_key]);
    }
    await logChange(db, user.id, 'attachment_deleted', { noteId: meta.note_id, filename: meta.filename });
    const storageStats = await fetchGlobalAttachmentStats(db);
    return c.json({ ok: true, storageStats });
  } catch (e) {
    console.error('Delete attachment error:', e);
    return c.json({ error: 'Errore nella rimozione dell\'allegato' }, 500);
  }
});

timetableRouter.get('/substitutions', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  try {
    const r = await db.query('SELECT * FROM substitutions WHERE user_id=$1 ORDER BY sub_date DESC', [user.id]);
    return c.json(r.rows);
  } catch {
    return c.json({ error: 'Errore server' }, 500);
  }
});

timetableRouter.post('/substitutions', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const { day, hour, hour_to, substitute, sub_date, note } = await safeJson(c);
  if (!substitute || !sub_date) return c.json({ error: 'Dati mancanti' }, 400);
  try {
    const r = await db.query(
      'INSERT INTO substitutions (user_id, day, hour, hour_to, substitute, sub_date, note) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id',
      [user.id, day, hour, hour_to || hour, substitute, sub_date, note || '']
    );
    await logChange(db, user.id, 'sub_added', { day, hour, substitute, sub_date });
    return c.json({ id: r.rows[0].id });
  } catch {
    return c.json({ error: 'Errore server' }, 500);
  }
});

timetableRouter.put('/substitutions/:id', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const { substitute, hour, hour_to, sub_date, note } = await safeJson(c);
  if (!substitute || !sub_date) return c.json({ error: 'Dati mancanti' }, 400);
  try {
    await db.query(
      'UPDATE substitutions SET substitute=$1, hour=$2, hour_to=$3, sub_date=$4, note=$5 WHERE id=$6 AND user_id=$7',
      [substitute, hour, hour_to || hour, sub_date, note || '', c.req.param('id'), user.id]
    );
    return c.json({ ok: true });
  } catch {
    return c.json({ error: 'Errore server' }, 500);
  }
});

timetableRouter.delete('/substitutions/:id', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  try {
    await db.query('DELETE FROM substitutions WHERE id=$1 AND user_id=$2', [c.req.param('id'), user.id]);
    return c.json({ ok: true });
  } catch {
    return c.json({ error: 'Errore server' }, 500);
  }
});

timetableRouter.get('/changelog', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  try {
    const r = await db.query(
      'SELECT * FROM change_log WHERE user_id=$1 ORDER BY created_at DESC LIMIT 60',
      [user.id]
    );
    return c.json(r.rows);
  } catch {
    return c.json({ error: 'Errore server' }, 500);
  }
});

timetableRouter.get('/share', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  try {
    const r = await db.query('SELECT token FROM share_tokens WHERE user_id=$1', [user.id]);
    return c.json({ token: r.rows[0]?.token || null });
  } catch {
    return c.json({ error: 'Errore server' }, 500);
  }
});

timetableRouter.post('/share', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  try {
    const existing = await db.query('SELECT token FROM share_tokens WHERE user_id=$1', [user.id]);
    if (existing.rows.length) return c.json({ token: existing.rows[0].token });
    const token = randomHex(18);
    await db.query('INSERT INTO share_tokens (user_id, token) VALUES ($1, $2)', [user.id, token]);
    return c.json({ token });
  } catch {
    return c.json({ error: 'Errore server' }, 500);
  }
});

timetableRouter.delete('/share', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  try {
    await db.query('DELETE FROM share_tokens WHERE user_id=$1', [user.id]);
    return c.json({ ok: true });
  } catch {
    return c.json({ error: 'Errore server' }, 500);
  }
});

timetableRouter.get('/export', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  try {
    const [sR, slR, nR, subR, vacR, matR, grR, absR] = await Promise.all([
      db.query('SELECT * FROM user_settings WHERE user_id=$1', [user.id]),
      db.query('SELECT day, hour, subject, color, slot_type, room FROM slots WHERE user_id=$1', [user.id]),
      db.query('SELECT day, hour, content, note_date, kind, done, subject FROM notes WHERE user_id=$1', [user.id]),
      db.query('SELECT day, hour, hour_to, substitute, sub_date, note FROM substitutions WHERE user_id=$1', [user.id]),
      db.query('SELECT name, start_date, end_date, color FROM vacations WHERE user_id=$1 ORDER BY start_date', [user.id]),
      db.query('SELECT subject, item, day, hour FROM materials WHERE user_id=$1 ORDER BY subject, id', [user.id]),
      db.query('SELECT subject, value, weight, kind, grade_date, period, note FROM grades WHERE user_id=$1 ORDER BY grade_date DESC, id DESC', [user.id]),
      db.query('SELECT kind, absence_date, hours, subject, justified, note FROM absences WHERE user_id=$1 ORDER BY absence_date DESC, id DESC', [user.id]),
    ]);
    const s = sR.rows[0];
    return c.json({
      version: 7,
      exportedAt: new Date().toISOString(),
      settings: {
        schoolDays: JSON.parse(s?.school_days || '[]'),
        hoursPerDay: s?.hours_per_day || 6,
        bellSchedule: parseBellSchedule(s?.bell_schedule),
        maxAbsences: Number(s?.max_absences || 50),
      },
      slots: slR.rows,
      notes: nR.rows,
      substitutions: subR.rows,
      vacations: vacR.rows,
      materials: matR.rows,
      grades: grR.rows.map(g => ({ ...g, value: Number(g.value), weight: Number(g.weight ?? 1), period: Number(g.period ?? 1) })),
      absences: absR.rows.map(a => ({ ...a, hours: Number(a.hours ?? 1), justified: Boolean(a.justified) })),
    });
  } catch {
    return c.json({ error: 'Errore export' }, 500);
  }
});

timetableRouter.post('/import', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const { settings, slots, notes, substitutions, vacations, materials, grades, absences } = await safeJson(c);
  if (!settings || !Array.isArray(slots) || !Array.isArray(notes) || !Array.isArray(substitutions)) {
    return c.json({ error: 'Formato non valido' }, 400);
  }
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      'UPDATE user_settings SET school_days=$1, hours_per_day=$2, setup_complete=1 WHERE user_id=$3',
      [JSON.stringify(settings.schoolDays), settings.hoursPerDay, user.id]
    );
    if (settings.bellSchedule) {
      const sanitized = sanitizeBellSchedule(settings.bellSchedule);
      if (sanitized) {
        await client.query(
          'UPDATE user_settings SET bell_schedule=$1 WHERE user_id=$2',
          [JSON.stringify(sanitized), user.id]
        );
      }
    }
    if (Number.isInteger(Number(settings.maxAbsences)) && Number(settings.maxAbsences) >= 1 && Number(settings.maxAbsences) <= 250) {
      await client.query('UPDATE user_settings SET max_absences=$1 WHERE user_id=$2', [Number(settings.maxAbsences), user.id]);
    }
    await client.query('DELETE FROM slots WHERE user_id=$1', [user.id]);
    await client.query('DELETE FROM notes WHERE user_id=$1', [user.id]);
    await client.query('DELETE FROM substitutions WHERE user_id=$1', [user.id]);
    await client.query('DELETE FROM vacations WHERE user_id=$1', [user.id]);
    await client.query('DELETE FROM materials WHERE user_id=$1', [user.id]);
    await client.query('DELETE FROM grades WHERE user_id=$1', [user.id]);
    await client.query('DELETE FROM absences WHERE user_id=$1', [user.id]);

    for (const s of slots) {
      await client.query(
        'INSERT INTO slots (user_id,day,hour,subject,color,slot_type,room) VALUES ($1,$2,$3,$4,$5,$6,$7)',
        [user.id, s.day, s.hour, s.subject, s.color, s.slot_type || 'subject', s.room || '']
      );
    }
    for (const n of notes) {
      await client.query(
        'INSERT INTO notes (user_id,day,hour,content,note_date,kind,done,subject) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
        [user.id, n.day, n.hour, n.content, n.note_date || null, normKind(n.kind), Boolean(n.done), n.subject || null]
      );
    }
    for (const s of substitutions) {
      await client.query(
        'INSERT INTO substitutions (user_id,day,hour,hour_to,substitute,sub_date,note) VALUES ($1,$2,$3,$4,$5,$6,$7)',
        [user.id, s.day, s.hour, s.hour_to || s.hour, s.substitute, s.sub_date, s.note || '']
      );
    }
    if (Array.isArray(vacations)) {
      for (const v of vacations) {
        await client.query(
          'INSERT INTO vacations (user_id,name,start_date,end_date,color) VALUES ($1,$2,$3,$4,$5)',
          [user.id, v.name, v.start_date, v.end_date, v.color || '#7c3aed']
        );
      }
    }
    if (Array.isArray(materials)) {
      for (const m of materials) {
        await client.query(
          'INSERT INTO materials (user_id,subject,item,day,hour) VALUES ($1,$2,$3,$4,$5)',
          [user.id, m.subject, m.item, m.day || null, m.hour || null]
        );
      }
    }
    if (Array.isArray(grades)) {
      for (const g of grades) {
        const val = normalizeGradeValue(g.value);
        if (val === null || !g.subject) continue;
        await client.query(
          'INSERT INTO grades (user_id,subject,value,weight,kind,grade_date,period,note) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
          [user.id, String(g.subject).trim(), val, Number(g.weight) > 0 ? Number(g.weight) : 1, normGradeKind(g.kind), g.grade_date || todayIsoRome(), Number(g.period) === 2 ? 2 : 1, g.note || '']
        );
      }
    }
    if (Array.isArray(absences)) {
      for (const a of absences) {
        await client.query(
          'INSERT INTO absences (user_id,kind,absence_date,hours,subject,justified,note) VALUES ($1,$2,$3,$4,$5,$6,$7)',
          [user.id, normAbsenceKind(a.kind), a.absence_date || todayIsoRome(), Math.max(1, Math.min(10, Number(a.hours) || 1)), String(a.subject || '').trim().slice(0, 80), Boolean(a.justified), String(a.note || '').trim().slice(0, 160)]
        );
      }
    }
    await client.query('COMMIT');
    return c.json({ ok: true });
  } catch {
    await client.query('ROLLBACK');
    return c.json({ error: 'Errore importazione' }, 500);
  } finally {
    client.release();
  }
});

timetableRouter.get('/vacations', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  try {
    const r = await db.query('SELECT * FROM vacations WHERE user_id=$1 ORDER BY start_date', [user.id]);
    return c.json(r.rows);
  } catch {
    return c.json({ error: 'Errore server' }, 500);
  }
});

timetableRouter.post('/vacations', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const { name, start_date, end_date, color } = await safeJson(c);
  if (!name || !start_date || !end_date) return c.json({ error: 'Dati mancanti' }, 400);
  try {
    const r = await db.query(
      'INSERT INTO vacations (user_id, name, start_date, end_date, color) VALUES ($1,$2,$3,$4,$5) RETURNING id',
      [user.id, name, start_date, end_date, color || '#7c3aed']
    );
    return c.json({ id: r.rows[0].id });
  } catch {
    return c.json({ error: 'Errore server' }, 500);
  }
});

timetableRouter.put('/vacations/:id', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const { name, start_date, end_date, color } = await safeJson(c);
  if (!name || !start_date || !end_date) return c.json({ error: 'Dati mancanti' }, 400);
  try {
    await db.query(
      'UPDATE vacations SET name=$1, start_date=$2, end_date=$3, color=$4 WHERE id=$5 AND user_id=$6',
      [name, start_date, end_date, color, c.req.param('id'), user.id]
    );
    return c.json({ ok: true });
  } catch {
    return c.json({ error: 'Errore server' }, 500);
  }
});

timetableRouter.delete('/vacations/:id', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  try {
    await db.query('DELETE FROM vacations WHERE id=$1 AND user_id=$2', [c.req.param('id'), user.id]);
    return c.json({ ok: true });
  } catch {
    return c.json({ error: 'Errore server' }, 500);
  }
});

timetableRouter.get('/materials', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  try {
    const r = await db.query('SELECT * FROM materials WHERE user_id=$1 ORDER BY subject, id', [user.id]);
    return c.json(r.rows);
  } catch {
    return c.json({ error: 'Errore server' }, 500);
  }
});

timetableRouter.post('/materials', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const body = await safeJson(c);
  const subject = String(body.subject || '').trim();
  const item = String(body.item || '').trim();
  const day = body.day ? String(body.day).trim() : null;
  const hour = body.hour !== null && body.hour !== undefined && body.hour !== '' ? Number(body.hour) : null;
  if (!subject || !item) return c.json({ error: 'Materia e materiale obbligatori' }, 400);
  try {
    const r = await db.query(
      'INSERT INTO materials (user_id, subject, item, day, hour) VALUES ($1,$2,$3,$4,$5) RETURNING id',
      [user.id, subject, item, day, hour]
    );
    await logChange(db, user.id, 'material_added', { subject, item, day, hour });
    return c.json({ id: r.rows[0].id });
  } catch {
    return c.json({ error: 'Errore server' }, 500);
  }
});

timetableRouter.put('/materials/:id', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const body = await safeJson(c);
  const subject = String(body.subject || '').trim();
  const item = String(body.item || '').trim();
  const day = body.day ? String(body.day).trim() : null;
  const rawHour = body.hour;
  const parsedHour = rawHour !== null && rawHour !== undefined && rawHour !== '' ? Number(rawHour) : null;
  if (!subject || !item) return c.json({ error: 'Materia e materiale obbligatori' }, 400);
  if (parsedHour !== null && (!Number.isInteger(parsedHour) || parsedHour < 1 || parsedHour > 12)) {
    return c.json({ error: 'Ora non valida' }, 400);
  }
  try {
    const r = await db.query(
      'UPDATE materials SET subject=$1, item=$2, day=$3, hour=$4 WHERE id=$5 AND user_id=$6 RETURNING *',
      [subject, item, day, parsedHour, c.req.param('id'), user.id]
    );
    if (!r.rows[0]) return c.json({ error: 'Materiale non trovato' }, 404);
    await logChange(db, user.id, 'material_updated', { subject, item, day, hour: parsedHour });
    return c.json({ ok: true, material: r.rows[0] });
  } catch {
    return c.json({ error: 'Errore server' }, 500);
  }
});

timetableRouter.delete('/materials/:id', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  try {
    const r = await db.query('DELETE FROM materials WHERE id=$1 AND user_id=$2 RETURNING *', [c.req.param('id'), user.id]);
    if (r.rows[0]) {
      await logChange(db, user.id, 'material_deleted', { subject: r.rows[0].subject, item: r.rows[0].item });
    }
    return c.json({ ok: true });
  } catch {
    return c.json({ error: 'Errore server' }, 500);
  }
});

timetableRouter.post('/materials/pack', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const { materialId, packDate, packed } = await safeJson(c);
  if (!materialId || !packDate) return c.json({ error: 'Dati mancanti' }, 400);
  try {
    await db.query(
      `INSERT INTO packed_items (user_id, material_id, pack_date, packed) VALUES ($1,$2,$3,$4)
       ON CONFLICT (user_id, material_id, pack_date) DO UPDATE SET packed=EXCLUDED.packed`,
      [user.id, Number(materialId), String(packDate), Boolean(packed)]
    );
    return c.json({ ok: true });
  } catch {
    return c.json({ error: 'Errore server' }, 500);
  }
});

timetableRouter.get('/grades', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  try {
    const r = await db.query('SELECT * FROM grades WHERE user_id=$1 ORDER BY grade_date DESC, id DESC', [user.id]);
    return c.json(r.rows.map(g => ({ ...g, value: Number(g.value), weight: Number(g.weight ?? 1), period: Number(g.period ?? 1) })));
  } catch {
    return c.json({ error: 'Errore server' }, 500);
  }
});

timetableRouter.post('/grades', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const body = await safeJson(c);
  const subject = String(body.subject || '').trim();
  const value = normalizeGradeValue(body.value);
  const weightRaw = body.weight !== undefined && body.weight !== '' ? Number(body.weight) : 1;
  const weight = Number.isFinite(weightRaw) && weightRaw > 0 && weightRaw <= 10 ? weightRaw : 1;
  const kind = normGradeKind(body.kind);
  const gradeDate = String(body.grade_date || todayIsoRome()).trim();
  const period = Number(body.period) === 2 ? 2 : 1;
  const note = String(body.note || '').trim().slice(0, 120);

  if (!subject || value === null) {
    return c.json({ error: 'Materia e voto valido (0–10) obbligatori' }, 400);
  }
  try {
    const r = await db.query(
      'INSERT INTO grades (user_id, subject, value, weight, kind, grade_date, period, note) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *',
      [user.id, subject, value, weight, kind, gradeDate, period, note]
    );
    const created = r.rows[0] || { id: r.rows[0]?.id, subject, value, weight, kind, grade_date: gradeDate, period, note };
    await logChange(db, user.id, 'grade_added', { subject, value, kind, period });
    return c.json({
      id: created.id,
      grade: { ...created, value: Number(created.value), weight: Number(created.weight ?? 1), period: Number(created.period ?? 1) },
    });
  } catch (e) {
    console.error(e);
    return c.json({ error: 'Errore server' }, 500);
  }
});

timetableRouter.put('/grades/:id', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const body = await safeJson(c);
  const subject = String(body.subject || '').trim();
  const value = normalizeGradeValue(body.value);
  const weightRaw = body.weight !== undefined && body.weight !== '' ? Number(body.weight) : 1;
  const weight = Number.isFinite(weightRaw) && weightRaw > 0 && weightRaw <= 10 ? weightRaw : 1;
  const kind = normGradeKind(body.kind);
  const gradeDate = String(body.grade_date || todayIsoRome()).trim();
  const period = Number(body.period) === 2 ? 2 : 1;
  const note = String(body.note || '').trim().slice(0, 120);

  if (!subject || value === null) {
    return c.json({ error: 'Materia e voto valido (0–10) obbligatori' }, 400);
  }
  try {
    const r = await db.query(
      'UPDATE grades SET subject=$1, value=$2, weight=$3, kind=$4, grade_date=$5, period=$6, note=$7 WHERE id=$8 AND user_id=$9 RETURNING *',
      [subject, value, weight, kind, gradeDate, period, note, c.req.param('id'), user.id]
    );
    if (!r.rows[0]) return c.json({ error: 'Voto non trovato' }, 404);
    const updated = r.rows[0];
    await logChange(db, user.id, 'grade_updated', { subject, value, kind, period });
    return c.json({
      ok: true,
      grade: { ...updated, value: Number(updated.value), weight: Number(updated.weight ?? 1), period: Number(updated.period ?? 1) },
    });
  } catch {
    return c.json({ error: 'Errore server' }, 500);
  }
});

timetableRouter.delete('/grades/:id', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  try {
    const r = await db.query('DELETE FROM grades WHERE id=$1 AND user_id=$2 RETURNING *', [c.req.param('id'), user.id]);
    if (r.rows[0]) {
      await logChange(db, user.id, 'grade_deleted', { subject: r.rows[0].subject, value: Number(r.rows[0].value) });
    }
    return c.json({ ok: true });
  } catch {
    return c.json({ error: 'Errore server' }, 500);
  }
});

timetableRouter.get('/absences', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  try {
    const r = await db.query('SELECT * FROM absences WHERE user_id=$1 ORDER BY absence_date DESC, id DESC', [user.id]);
    return c.json(r.rows.map(a => ({ ...a, hours: Number(a.hours ?? 1), justified: Boolean(a.justified) })));
  } catch {
    return c.json({ error: 'Errore server' }, 500);
  }
});

timetableRouter.post('/absences', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const body = await safeJson(c);
  const kind = normAbsenceKind(body?.kind);
  const absenceDate = /^\d{4}-\d{2}-\d{2}$/.test(String(body?.absence_date || ''))
    ? String(body.absence_date)
    : todayIsoRome();
  const hoursRaw = Number(body?.hours);
  const hours = Number.isInteger(hoursRaw) && hoursRaw >= 1 && hoursRaw <= 12 ? hoursRaw : 1;
  const subject = String(body?.subject || '').trim().slice(0, 80);
  const justified = Boolean(body?.justified);
  const note = String(body?.note || '').trim().slice(0, 160);

  try {
    const r = await db.query(
      'INSERT INTO absences (user_id, kind, absence_date, hours, subject, justified, note) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *',
      [user.id, kind, absenceDate, hours, subject, justified, note]
    );
    const created = r.rows[0];
    await logChange(db, user.id, 'absence_added', { kind, absenceDate, hours });
    return c.json({
      id: created.id,
      absence: { ...created, hours: Number(created.hours ?? 1), justified: Boolean(created.justified) },
    });
  } catch (e) {
    console.error(e);
    return c.json({ error: 'Errore server' }, 500);
  }
});

timetableRouter.put('/absences/:id', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const body = await safeJson(c);
  const kind = normAbsenceKind(body?.kind);
  const absenceDate = /^\d{4}-\d{2}-\d{2}$/.test(String(body?.absence_date || ''))
    ? String(body.absence_date)
    : todayIsoRome();
  const hoursRaw = Number(body?.hours);
  const hours = Number.isInteger(hoursRaw) && hoursRaw >= 1 && hoursRaw <= 12 ? hoursRaw : 1;
  const subject = String(body?.subject || '').trim().slice(0, 80);
  const justified = Boolean(body?.justified);
  const note = String(body?.note || '').trim().slice(0, 160);

  try {
    const r = await db.query(
      'UPDATE absences SET kind=$1, absence_date=$2, hours=$3, subject=$4, justified=$5, note=$6 WHERE id=$7 AND user_id=$8 RETURNING *',
      [kind, absenceDate, hours, subject, justified, note, c.req.param('id'), user.id]
    );
    if (!r.rows[0]) return c.json({ error: 'Voce non trovata' }, 404);
    const updated = r.rows[0];
    return c.json({
      ok: true,
      absence: { ...updated, hours: Number(updated.hours ?? 1), justified: Boolean(updated.justified) },
    });
  } catch {
    return c.json({ error: 'Errore server' }, 500);
  }
});

timetableRouter.delete('/absences/:id', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  try {
    const r = await db.query('DELETE FROM absences WHERE id=$1 AND user_id=$2 RETURNING *', [c.req.param('id'), user.id]);
    if (r.rows[0]) {
      await logChange(db, user.id, 'absence_deleted', { kind: r.rows[0].kind, absenceDate: r.rows[0].absence_date });
    }
    return c.json({ ok: true });
  } catch {
    return c.json({ error: 'Errore server' }, 500);
  }
});

export default timetableRouter;
