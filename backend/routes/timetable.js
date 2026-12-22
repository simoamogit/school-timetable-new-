const express = require('express');
const crypto = require('crypto');
const { pool } = require('../db/database');
const auth = require('../middleware/auth');
const rateLimit = require('../middleware/rateLimit');
const { parseBellSchedule, cleanupExpired, fetchTimetableBundle, fetchGlobalAttachmentStats, todayIsoRome } = require('../utils/timetableData');
const { validateAttachmentMeta, safeContentDisposition, toPublicAttachment, buildStorageStats, MAX_FILE_BYTES } = require('../utils/attachmentRules');
const { normalizeGradeValue } = require('../utils/gradeMath');

// In-memory attachment store for local dev / Express preview (production uses Cloudflare R2).
const localAttachmentBlobs = new Map();

async function readMultipartFile(req, maxBytes) {
  const contentType = req.headers['content-type'] || '';
  if (!contentType.toLowerCase().includes('multipart/form-data')) {
    return { error: 'Formato richiesta non valido (atteso multipart/form-data).' };
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes + 512 * 1024) {
      return { error: 'File troppo grande (massimo 30 MB per allegato).', status: 413 };
    }
    chunks.push(chunk);
  }
  const body = Buffer.concat(chunks);
  const webReq = new Request('http://local/upload', {
    method: 'POST',
    headers: { 'content-type': contentType },
    body,
  });
  const formData = await webReq.formData();
  const file = formData.get('file');
  if (!file || typeof file === 'string' || typeof file.arrayBuffer !== 'function') {
    return { error: 'Nessun file ricevuto.' };
  }
  return { file };
}

const NOTE_KINDS = ['note', 'homework', 'test'];
const normKind = k => (NOTE_KINDS.includes(k) ? k : 'note');
const GRADE_KINDS = ['scritto', 'orale', 'pratico'];
const normGradeKind = k => (GRADE_KINDS.includes(k) ? k : 'scritto');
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
  for (let i = 1; i < cleaned.length; i++) {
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

const router = express.Router();

// --- Helper: log ---
async function logChange(userId, action, details) {
  try {
    await pool.query(
      'INSERT INTO change_log (user_id, action, details) VALUES ($1, $2, $3)',
      [userId, action, JSON.stringify(details)]
    );
  } catch (_) {}
}

// Vista condivisa in sola lettura (usata da /share/<token> nel frontend).
// Era richiesta dal frontend ma non esisteva nel backend.
router.get('/view/:token', rateLimit({ max: 60 }), async (req, res) => {
  const { token } = req.params;
  if (!/^[a-f0-9]{16,64}$/.test(token)) return res.status(404).json({ error: 'Link non valido o scaduto' });
  try {
    const t = await pool.query(
      `SELECT u.id, u.username FROM share_tokens st JOIN users u ON u.id = st.user_id WHERE st.token=$1`,
      [token]
    );
    const owner = t.rows[0];
    if (!owner) return res.status(404).json({ error: 'Link non valido o scaduto' });
    const bundle = await fetchTimetableBundle(owner.id);
    res.json({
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
  } catch (e) { console.error(e); res.status(500).json({ error: 'Errore server' }); }
});

// =====================
// ROTTE PROTETTE
// =====================
router.use(auth);

// --- TUTTO IN UNO ---
router.get('/all', async (req, res) => {
  try {
    await cleanupExpired(req.user.id, {
      onDeleteKeys: async (keys) => {
        for (const k of keys) localAttachmentBlobs.delete(k);
      },
    });
    const bundle = await fetchTimetableBundle(req.user.id, { runCleanupInBackground: false });
    res.json(bundle);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Errore server' }); }
});

// --- SETTINGS ---
router.get('/settings', async (req, res) => {
  try {
    const r = await pool.query('SELECT * FROM user_settings WHERE user_id=$1', [req.user.id]);
    const s = r.rows[0];
    if (!s) return res.json({ setupComplete: false });
    res.json({
      setupComplete: s.setup_complete === 1,
      schoolDays: JSON.parse(s.school_days),
      hoursPerDay: s.hours_per_day,
      locked: s.locked === 1,
      theme: s.theme || 'dark',
      avatarColor: s.avatar_color || '#2563eb',
      hiddenHours: JSON.parse(s.hidden_hours || '[]'),
      bellSchedule: parseBellSchedule(s.bell_schedule),
    });
  } catch (e) { res.status(500).json({ error: 'Errore server' }); }
});

router.post('/settings', async (req, res) => {
  const { schoolDays, hoursPerDay } = req.body;
  if (!schoolDays || !hoursPerDay) return res.status(400).json({ error: 'Dati mancanti' });
  try {
    await pool.query(
      `UPDATE user_settings SET school_days=$1, hours_per_day=$2, setup_complete=1 WHERE user_id=$3`,
      [JSON.stringify(schoolDays), hoursPerDay, req.user.id]
    );
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Errore server' }); }
});

router.post('/settings/reset', async (req, res) => {
  // FIX: prima si azzeravano solo le impostazioni (giorni/ore) ma le materie
  // in `slots` restavano nel database — il frontend però promette esplicitamente
  // "cancellerà tutte le materie". Ora la cancellazione dei slot e il reset
  // delle impostazioni avvengono nella stessa transazione, così sono sempre
  // coerenti tra loro (o vanno a buon fine entrambi, o nessuno dei due).
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM slots WHERE user_id=$1', [req.user.id]);
    await client.query(
      `UPDATE user_settings SET setup_complete=0, school_days='[]', hours_per_day=6 WHERE user_id=$1`,
      [req.user.id]
    );
    await client.query('COMMIT');
    await logChange(req.user.id, 'timetable_reset', {});
    res.json({ ok: true });
  } catch (e) {
    await client.query('ROLLBACK');
    console.error(e);
    res.status(500).json({ error: 'Errore server' });
  } finally {
    client.release();
  }
});

router.post('/settings/lock', async (req, res) => {
  const { locked } = req.body;
  try {
    await pool.query(`UPDATE user_settings SET locked=$1 WHERE user_id=$2`, [locked ? 1 : 0, req.user.id]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Errore server' }); }
});

router.post('/settings/theme', async (req, res) => {
  const { theme } = req.body;
  try {
    await pool.query(`UPDATE user_settings SET theme=$1 WHERE user_id=$2`, [theme, req.user.id]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Errore server' }); }
});

router.post('/settings/hidden-hours', async (req, res) => {
  const { hiddenHours } = req.body;
  try {
    await pool.query(`UPDATE user_settings SET hidden_hours=$1 WHERE user_id=$2`, [JSON.stringify(hiddenHours), req.user.id]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Errore server' }); }
});

router.post('/settings/avatar', async (req, res) => {
  const { avatarColor } = req.body;
  try {
    await pool.query(`UPDATE user_settings SET avatar_color=$1 WHERE user_id=$2`, [avatarColor, req.user.id]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Errore server' }); }
});

router.post('/settings/bell-schedule', async (req, res) => {
  const sanitized = sanitizeBellSchedule(req.body.bellSchedule);
  if (!sanitized) return res.status(400).json({ error: 'Orari non validi o sovrapposti' });
  try {
    await pool.query(
      `UPDATE user_settings SET bell_schedule=$1 WHERE user_id=$2`,
      [JSON.stringify(sanitized), req.user.id]
    );
    await logChange(req.user.id, 'bell_schedule_updated', {
      count: sanitized.default.length,
      customDays: Object.keys(sanitized.byDay),
    });
    res.json({ ok: true, bellSchedule: sanitized });
  } catch (e) { res.status(500).json({ error: 'Errore server' }); }
});

router.post('/settings/max-absences', async (req, res) => {
  const raw = Number(req.body?.maxAbsences);
  if (!Number.isInteger(raw) || raw < 1 || raw > 250) {
    return res.status(400).json({ error: 'Soglia assenze non valida (1–250)' });
  }
  try {
    await pool.query(`UPDATE user_settings SET max_absences=$1 WHERE user_id=$2`, [raw, req.user.id]);
    res.json({ ok: true, maxAbsences: raw });
  } catch (e) { res.status(500).json({ error: 'Errore server' }); }
});

// --- SLOTS ---
router.get('/slots', async (req, res) => {
  try {
    const r = await pool.query('SELECT * FROM slots WHERE user_id=$1', [req.user.id]);
    res.json(r.rows);
  } catch (e) { res.status(500).json({ error: 'Errore server' }); }
});

router.post('/slots', async (req, res) => {
  const { day, hour, subject, color, slot_type } = req.body;
  const room = String(req.body.room || '').trim().slice(0, 60);
  try {
    const old = await pool.query('SELECT * FROM slots WHERE user_id=$1 AND day=$2 AND hour=$3', [req.user.id, day, hour]);
    await pool.query(
      `INSERT INTO slots (user_id, day, hour, subject, color, slot_type, room) VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (user_id, day, hour) DO UPDATE SET subject=EXCLUDED.subject, color=EXCLUDED.color, slot_type=EXCLUDED.slot_type, room=EXCLUDED.room`,
      [req.user.id, day, hour, subject || '', color || '#2563eb', slot_type || 'subject', slot_type === 'free' ? '' : room]
    );
    const oldRow = old.rows[0];
    const type = slot_type || 'subject';
    if (type === 'free' && oldRow?.slot_type !== 'free') {
      await logChange(req.user.id, 'slot_free', { day, hour, subject: oldRow?.subject || '' });
    } else if (oldRow?.subject !== subject) {
      await logChange(req.user.id, 'slot_changed', {
        day, hour,
        from: oldRow?.subject || '(vuoto)',
        to: subject || '(vuoto)'
      });
    }
    res.json({ ok: true });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Errore server' }); }
});

// Elimina una cella (svuota la materia)
router.delete('/slots', async (req, res) => {
  const { day, hour } = req.body;
  try {
    const r = await pool.query(
      'DELETE FROM slots WHERE user_id=$1 AND day=$2 AND hour=$3 RETURNING *',
      [req.user.id, day, hour]
    );
    if (r.rows[0]) {
      await logChange(req.user.id, 'slot_deleted', {
        day, hour, subject: r.rows[0].subject
      });
    }
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Errore server' }); }
});

// Swap celle (drag & drop)
router.post('/slots/swap', async (req, res) => {
  const { from, to } = req.body;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const fR = await client.query('SELECT * FROM slots WHERE user_id=$1 AND day=$2 AND hour=$3', [req.user.id, from.day, from.hour]);
    const tR = await client.query('SELECT * FROM slots WHERE user_id=$1 AND day=$2 AND hour=$3', [req.user.id, to.day, to.hour]);
    const f = fR.rows[0];
    const t = tR.rows[0];

    const upsert = (d, h, sub, col, st, rm) => client.query(
      `INSERT INTO slots (user_id,day,hour,subject,color,slot_type,room) VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (user_id,day,hour) DO UPDATE SET subject=EXCLUDED.subject,color=EXCLUDED.color,slot_type=EXCLUDED.slot_type,room=EXCLUDED.room`,
      [req.user.id, d, h, sub, col, st, rm || '']
    );
    const del = (d, h) => client.query('DELETE FROM slots WHERE user_id=$1 AND day=$2 AND hour=$3', [req.user.id, d, h]);

    if (t) await upsert(from.day, from.hour, t.subject, t.color, t.slot_type || 'subject', t.room || '');
    else await del(from.day, from.hour);

    if (f) await upsert(to.day, to.hour, f.subject, f.color, f.slot_type || 'subject', f.room || '');
    else await del(to.day, to.hour);

    await client.query('COMMIT');
    await logChange(req.user.id, 'slot_swapped', {
      from: { day: from.day, hour: from.hour, subject: f?.subject },
      to: { day: to.day, hour: to.hour, subject: t?.subject }
    });
    res.json({ ok: true });
  } catch (e) {
    await client.query('ROLLBACK');
    console.error(e);
    res.status(500).json({ error: 'Errore swap' });
  } finally { client.release(); }
});

// --- NOTES ---
router.get('/notes', async (req, res) => {
  try {
    const r = await pool.query('SELECT * FROM notes WHERE user_id=$1 ORDER BY created_at DESC', [req.user.id]);
    res.json(r.rows);
  } catch (e) { res.status(500).json({ error: 'Errore server' }); }
});

router.post('/notes', async (req, res) => {
  const { day, hour, content, note_date } = req.body;
  const kind = normKind(req.body.kind);
  const subject = req.body.subject ? String(req.body.subject).trim() : null;
  if (!content) return res.status(400).json({ error: 'Contenuto obbligatorio' });
  try {
    const r = await pool.query(
      'INSERT INTO notes (user_id, day, hour, content, note_date, kind, done, subject) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id',
      [req.user.id, day, hour, content, note_date || null, kind, false, subject]
    );
    await logChange(req.user.id, kind === 'note' ? 'note_added' : `${kind}_added`, { day, hour, preview: content.slice(0, 40) });
    res.json({ id: r.rows[0].id });
  } catch (e) { res.status(500).json({ error: 'Errore server' }); }
});

router.delete('/notes/:id', async (req, res) => {
  try {
    const attRows = await pool.query(
      'SELECT storage_key FROM attachments WHERE note_id=$1 AND user_id=$2',
      [req.params.id, req.user.id]
    ).catch(() => ({ rows: [] }));
    for (const a of attRows.rows || []) {
      if (a.storage_key) localAttachmentBlobs.delete(a.storage_key);
    }
    const r = await pool.query('DELETE FROM notes WHERE id=$1 AND user_id=$2 RETURNING *', [req.params.id, req.user.id]);
    if (r.rows[0]) await logChange(req.user.id, 'note_deleted', { day: r.rows[0].day, hour: r.rows[0].hour });
    const storageStats = await fetchGlobalAttachmentStats(pool);
    res.json({ ok: true, storageStats });
  } catch (e) { res.status(500).json({ error: 'Errore server' }); }
});

// --- ATTACHMENTS (Local dev in-memory mirror of Cloudflare R2 Worker routes) ---
router.post('/notes/:id/attachments', async (req, res) => {
  const noteId = Number(req.params.id);
  if (!Number.isInteger(noteId) || noteId <= 0) {
    return res.status(400).json({ error: 'Attività non valida' });
  }
  try {
    const noteRes = await pool.query('SELECT id FROM notes WHERE id=$1 AND user_id=$2', [noteId, req.user.id]);
    if (!noteRes.rows[0]) return res.status(404).json({ error: 'Attività non trovata' });

    const parsed = await readMultipartFile(req, MAX_FILE_BYTES);
    if (parsed.error) return res.status(parsed.status || 400).json({ error: parsed.error });
    const { file } = parsed;

    const [quotaRes, globalRes] = await Promise.all([
      pool.query(
        'SELECT COUNT(*) FILTER (WHERE note_id=$2)::int AS cnt, COALESCE(SUM(size_bytes), 0)::bigint AS total_bytes FROM attachments WHERE user_id=$1',
        [req.user.id, noteId]
      ),
      pool.query('SELECT COALESCE(SUM(size_bytes), 0)::bigint AS total_bytes FROM attachments').catch(() => ({ rows: [{ total_bytes: 0 }] })),
    ]);
    const existingTotalBytes = Number(globalRes.rows[0]?.total_bytes || 0);
    const check = validateAttachmentMeta({
      filename: file.name,
      mimeType: file.type,
      sizeBytes: file.size,
      existingNoteCount: Number(quotaRes.rows[0]?.cnt || 0),
      existingUserBytes: Number(quotaRes.rows[0]?.total_bytes || 0),
      existingTotalBytes,
    });
    if (!check.ok) return res.status(check.status || 400).json({ error: check.error, code: check.code });

    const buffer = Buffer.from(await file.arrayBuffer());
    if (buffer.length <= 0 || buffer.length > MAX_FILE_BYTES) {
      return res.status(400).json({ error: 'File non valido o superiore a 30 MB.' });
    }

    const storageKey = `${req.user.id}/${crypto.randomBytes(16).toString('hex')}`;
    localAttachmentBlobs.set(storageKey, { buffer, contentType: check.mimeType });
    try {
      const inserted = await pool.query(
        'INSERT INTO attachments (user_id, note_id, filename, mime_type, size_bytes, storage_key) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *',
        [req.user.id, noteId, check.filename, check.mimeType, buffer.length, storageKey]
      );
      await logChange(req.user.id, 'attachment_added', { noteId, filename: check.filename, size: buffer.length });
      res.json({
        attachment: toPublicAttachment(inserted.rows[0]),
        storageStats: buildStorageStats(existingTotalBytes + buffer.length),
      });
    } catch (dbErr) {
      localAttachmentBlobs.delete(storageKey);
      throw dbErr;
    }
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Errore nel caricamento dell\'allegato' });
  }
});

router.get('/attachments/:id', async (req, res) => {
  const attId = Number(req.params.id);
  if (!Number.isInteger(attId) || attId <= 0) {
    return res.status(400).json({ error: 'Allegato non valido' });
  }
  try {
    const r = await pool.query(
      'SELECT id, filename, mime_type, size_bytes, storage_key FROM attachments WHERE id=$1 AND user_id=$2',
      [attId, req.user.id]
    );
    const meta = r.rows[0];
    if (!meta) return res.status(404).json({ error: 'Allegato non trovato' });
    const entry = localAttachmentBlobs.get(meta.storage_key);
    if (!entry) return res.status(404).json({ error: 'File non più disponibile nello storage' });

    res.setHeader('Content-Type', meta.mime_type || 'application/octet-stream');
    res.setHeader('Content-Disposition', safeContentDisposition(meta.filename, meta.mime_type));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Length', String(entry.buffer.length));
    res.send(entry.buffer);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Errore nel recupero dell\'allegato' });
  }
});

router.delete('/attachments/:id', async (req, res) => {
  const attId = Number(req.params.id);
  if (!Number.isInteger(attId) || attId <= 0) {
    return res.status(400).json({ error: 'Allegato non valido' });
  }
  try {
    const removed = await pool.query(
      'DELETE FROM attachments WHERE id=$1 AND user_id=$2 RETURNING *',
      [attId, req.user.id]
    );
    const meta = removed.rows[0];
    if (!meta) return res.status(404).json({ error: 'Allegato non trovato' });
    if (meta.storage_key) localAttachmentBlobs.delete(meta.storage_key);
    await logChange(req.user.id, 'attachment_deleted', { noteId: meta.note_id, filename: meta.filename });
    const storageStats = await fetchGlobalAttachmentStats(pool);
    res.json({ ok: true, storageStats });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Errore nella rimozione dell\'allegato' });
  }
});

// --- SUBSTITUTIONS ---
router.get('/substitutions', async (req, res) => {
  try {
    const r = await pool.query('SELECT * FROM substitutions WHERE user_id=$1 ORDER BY sub_date DESC', [req.user.id]);
    res.json(r.rows);
  } catch (e) { res.status(500).json({ error: 'Errore server' }); }
});

router.post('/substitutions', async (req, res) => {
  const { day, hour, hour_to, substitute, sub_date, note } = req.body;
  if (!substitute || !sub_date) return res.status(400).json({ error: 'Dati mancanti' });
  try {
    const r = await pool.query(
      'INSERT INTO substitutions (user_id, day, hour, hour_to, substitute, sub_date, note) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id',
      [req.user.id, day, hour, hour_to || hour, substitute, sub_date, note || '']
    );
    await logChange(req.user.id, 'sub_added', { day, hour, substitute, sub_date });
    res.json({ id: r.rows[0].id });
  } catch (e) { res.status(500).json({ error: 'Errore server' }); }
});

router.delete('/substitutions/:id', async (req, res) => {
  try {
    await pool.query('DELETE FROM substitutions WHERE id=$1 AND user_id=$2', [req.params.id, req.user.id]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Errore server' }); }
});

// --- CHANGELOG ---
router.get('/changelog', async (req, res) => {
  try {
    const r = await pool.query(
      'SELECT * FROM change_log WHERE user_id=$1 ORDER BY created_at DESC LIMIT 60',
      [req.user.id]
    );
    res.json(r.rows);
  } catch (e) { res.status(500).json({ error: 'Errore server' }); }
});

// --- SHARE ---
router.get('/share', async (req, res) => {
  try {
    const r = await pool.query('SELECT token FROM share_tokens WHERE user_id=$1', [req.user.id]);
    res.json({ token: r.rows[0]?.token || null });
  } catch (e) { res.status(500).json({ error: 'Errore server' }); }
});

router.post('/share', async (req, res) => {
  try {
    const existing = await pool.query('SELECT token FROM share_tokens WHERE user_id=$1', [req.user.id]);
    if (existing.rows.length) return res.json({ token: existing.rows[0].token });
    const token = crypto.randomBytes(18).toString('hex');
    await pool.query('INSERT INTO share_tokens (user_id, token) VALUES ($1, $2)', [req.user.id, token]);
    res.json({ token });
  } catch (e) { res.status(500).json({ error: 'Errore server' }); }
});

router.delete('/share', async (req, res) => {
  try {
    await pool.query('DELETE FROM share_tokens WHERE user_id=$1', [req.user.id]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Errore server' }); }
});

// --- EXPORT / IMPORT ---
router.get('/export', async (req, res) => {
  try {
    const [sR, slR, nR, subR, vacR, matR, grR, absR] = await Promise.all([
      pool.query('SELECT * FROM user_settings WHERE user_id=$1', [req.user.id]),
      pool.query('SELECT day, hour, subject, color, slot_type, room FROM slots WHERE user_id=$1', [req.user.id]),
      pool.query('SELECT day, hour, content, note_date, kind, done, subject FROM notes WHERE user_id=$1', [req.user.id]),
      pool.query('SELECT day, hour, hour_to, substitute, sub_date, note FROM substitutions WHERE user_id=$1', [req.user.id]),
      pool.query('SELECT name, start_date, end_date, color FROM vacations WHERE user_id=$1 ORDER BY start_date', [req.user.id]),
      pool.query('SELECT subject, item, day, hour FROM materials WHERE user_id=$1 ORDER BY subject, id', [req.user.id]),
      pool.query('SELECT subject, value, weight, kind, grade_date, period, note FROM grades WHERE user_id=$1 ORDER BY grade_date DESC, id DESC', [req.user.id]),
      pool.query('SELECT kind, absence_date, hours, subject, justified, note FROM absences WHERE user_id=$1 ORDER BY absence_date DESC, id DESC', [req.user.id]),
    ]);
    const s = sR.rows[0];
    res.json({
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
  } catch (e) { res.status(500).json({ error: 'Errore export' }); }
});

router.post('/import', async (req, res) => {
  const { settings, slots, notes, substitutions, vacations, materials, grades, absences } = req.body;
  if (!settings || !Array.isArray(slots) || !Array.isArray(notes) || !Array.isArray(substitutions))
    return res.status(400).json({ error: 'Formato non valido' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`UPDATE user_settings SET school_days=$1, hours_per_day=$2, setup_complete=1 WHERE user_id=$3`,
      [JSON.stringify(settings.schoolDays), settings.hoursPerDay, req.user.id]);
    if (settings.bellSchedule) {
      const sanitized = sanitizeBellSchedule(settings.bellSchedule);
      if (sanitized) {
        await client.query(`UPDATE user_settings SET bell_schedule=$1 WHERE user_id=$2`,
          [JSON.stringify(sanitized), req.user.id]);
      }
    }
    if (Number.isInteger(Number(settings.maxAbsences)) && Number(settings.maxAbsences) >= 1 && Number(settings.maxAbsences) <= 250) {
      await client.query(`UPDATE user_settings SET max_absences=$1 WHERE user_id=$2`, [Number(settings.maxAbsences), req.user.id]);
    }
    await client.query('DELETE FROM slots WHERE user_id=$1', [req.user.id]);
    await client.query('DELETE FROM notes WHERE user_id=$1', [req.user.id]);
    await client.query('DELETE FROM substitutions WHERE user_id=$1', [req.user.id]);
    await client.query('DELETE FROM vacations WHERE user_id=$1', [req.user.id]);
    await client.query('DELETE FROM materials WHERE user_id=$1', [req.user.id]);
    await client.query('DELETE FROM grades WHERE user_id=$1', [req.user.id]);
    await client.query('DELETE FROM absences WHERE user_id=$1', [req.user.id]);
    for (const s of slots)
      await client.query('INSERT INTO slots (user_id,day,hour,subject,color,slot_type,room) VALUES ($1,$2,$3,$4,$5,$6,$7)',
        [req.user.id, s.day, s.hour, s.subject, s.color, s.slot_type || 'subject', s.room || '']);
    for (const n of notes)
      await client.query('INSERT INTO notes (user_id,day,hour,content,note_date,kind,done,subject) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
        [req.user.id, n.day, n.hour, n.content, n.note_date || null, normKind(n.kind), !!n.done, n.subject || null]);
    for (const s of substitutions)
      await client.query('INSERT INTO substitutions (user_id,day,hour,hour_to,substitute,sub_date,note) VALUES ($1,$2,$3,$4,$5,$6,$7)',
        [req.user.id, s.day, s.hour, s.hour_to || s.hour, s.substitute, s.sub_date, s.note || '']);
    if (Array.isArray(vacations)) {
      for (const v of vacations)
        await client.query('INSERT INTO vacations (user_id,name,start_date,end_date,color) VALUES ($1,$2,$3,$4,$5)',
          [req.user.id, v.name, v.start_date, v.end_date, v.color || '#7c3aed']);
    }
    if (Array.isArray(materials)) {
      for (const m of materials)
        await client.query('INSERT INTO materials (user_id,subject,item,day,hour) VALUES ($1,$2,$3,$4,$5)',
          [req.user.id, m.subject, m.item, m.day || null, m.hour || null]);
    }
    if (Array.isArray(grades)) {
      for (const g of grades) {
        const val = normalizeGradeValue(g.value);
        if (val === null || !g.subject) continue;
        await client.query(
          'INSERT INTO grades (user_id,subject,value,weight,kind,grade_date,period,note) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
          [req.user.id, String(g.subject).trim(), val, Number(g.weight) > 0 ? Number(g.weight) : 1, normGradeKind(g.kind), g.grade_date || todayIsoRome(), Number(g.period) === 2 ? 2 : 1, g.note || '']
        );
      }
    }
    if (Array.isArray(absences)) {
      for (const a of absences) {
        const kind = ['absence', 'late', 'early_exit'].includes(a.kind) ? a.kind : 'absence';
        await client.query(
          'INSERT INTO absences (user_id,kind,absence_date,hours,subject,justified,note) VALUES ($1,$2,$3,$4,$5,$6,$7)',
          [req.user.id, kind, a.absence_date || todayIsoRome(), Math.max(1, Math.min(10, Number(a.hours) || 1)), String(a.subject || '').trim().slice(0, 80), Boolean(a.justified), String(a.note || '').trim().slice(0, 160)]
        );
      }
    }
    await client.query('COMMIT');
    res.json({ ok: true });
  } catch (e) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: 'Errore importazione' });
  } finally { client.release(); }
});

// Modifica nota (può aggiornare anche giorno, ora e materia quando cambia la data)
router.put('/notes/:id', async (req, res) => {
  const { content, note_date, day, hour, subject } = req.body;
  if (!content) return res.status(400).json({ error: 'Contenuto obbligatorio' });
  try {
    // kind, day, hour, subject opzionali: se assenti restano quelli attuali
    const kind = req.body.kind === undefined ? null : normKind(req.body.kind);
    const nextDay = day !== undefined ? (day || null) : null;
    const nextHour = hour !== undefined && hour !== null && hour !== '' ? Number(hour) : null;
    const nextSubject = subject !== undefined ? (subject ? String(subject).trim() : null) : null;
    const r = await pool.query(
      `UPDATE notes
       SET content=$1,
           note_date=$2,
           kind=COALESCE($3, kind),
           day=COALESCE($4, day),
           hour=COALESCE($5, hour),
           subject=COALESCE($6, subject)
       WHERE id=$7 AND user_id=$8
       RETURNING *`,
      [content, note_date || null, kind, nextDay, nextHour, nextSubject, req.params.id, req.user.id]
    );
    res.json({ ok: true, note: r.rows[0] || null });
  } catch (e) { res.status(500).json({ error: 'Errore server' }); }
});

// Segna un compito/verifica come fatto (o non fatto)
router.patch('/notes/:id/done', async (req, res) => {
  try {
    const done = !!req.body.done;
    const r = await pool.query(
      'UPDATE notes SET done=$1 WHERE id=$2 AND user_id=$3 RETURNING day, hour, kind, content',
      [done, req.params.id, req.user.id]
    );
    if (r.rows[0]) await logChange(req.user.id, done ? 'task_done' : 'task_undone', {
      day: r.rows[0].day, hour: r.rows[0].hour, kind: r.rows[0].kind, preview: r.rows[0].content.slice(0, 40)
    });
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Errore server' }); }
});

// Modifica supplenza
router.put('/substitutions/:id', async (req, res) => {
  const { substitute, hour, hour_to, sub_date, note } = req.body;
  if (!substitute || !sub_date) return res.status(400).json({ error: 'Dati mancanti' });
  try {
    await pool.query(
      'UPDATE substitutions SET substitute=$1, hour=$2, hour_to=$3, sub_date=$4, note=$5 WHERE id=$6 AND user_id=$7',
      [substitute, hour, hour_to || hour, sub_date, note || '', req.params.id, req.user.id]
    );
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Errore server' }); }
});

// --- VACATIONS ---
router.get('/vacations', async (req, res) => {
  try {
    const r = await pool.query('SELECT * FROM vacations WHERE user_id=$1 ORDER BY start_date', [req.user.id]);
    res.json(r.rows);
  } catch (e) { res.status(500).json({ error: 'Errore server' }); }
});

router.post('/vacations', async (req, res) => {
  const { name, start_date, end_date, color } = req.body;
  if (!name || !start_date || !end_date) return res.status(400).json({ error: 'Dati mancanti' });
  try {
    const r = await pool.query(
      'INSERT INTO vacations (user_id, name, start_date, end_date, color) VALUES ($1,$2,$3,$4,$5) RETURNING id',
      [req.user.id, name, start_date, end_date, color || '#7c3aed']
    );
    res.json({ id: r.rows[0].id });
  } catch (e) { res.status(500).json({ error: 'Errore server' }); }
});

router.put('/vacations/:id', async (req, res) => {
  const { name, start_date, end_date, color } = req.body;
  if (!name || !start_date || !end_date) return res.status(400).json({ error: 'Dati mancanti' });
  try {
    await pool.query(
      'UPDATE vacations SET name=$1, start_date=$2, end_date=$3, color=$4 WHERE id=$5 AND user_id=$6',
      [name, start_date, end_date, color, req.params.id, req.user.id]
    );
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Errore server' }); }
});

router.delete('/vacations/:id', async (req, res) => {
  try {
    await pool.query('DELETE FROM vacations WHERE id=$1 AND user_id=$2', [req.params.id, req.user.id]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Errore server' }); }
});

// --- MATERIALS ("Materiale da portare / Zaino") ---
router.get('/materials', async (req, res) => {
  try {
    const r = await pool.query('SELECT * FROM materials WHERE user_id=$1 ORDER BY subject, id', [req.user.id]);
    res.json(r.rows);
  } catch (e) { res.status(500).json({ error: 'Errore server' }); }
});

router.post('/materials', async (req, res) => {
  const subject = String(req.body.subject || '').trim();
  const item = String(req.body.item || '').trim();
  const day = req.body.day ? String(req.body.day).trim() : null;
  const hour = req.body.hour !== null && req.body.hour !== undefined && req.body.hour !== ''
    ? Number(req.body.hour) : null;
  if (!subject || !item) return res.status(400).json({ error: 'Materia e materiale obbligatori' });
  try {
    const r = await pool.query(
      'INSERT INTO materials (user_id, subject, item, day, hour) VALUES ($1,$2,$3,$4,$5) RETURNING id',
      [req.user.id, subject, item, day, hour]
    );
    await logChange(req.user.id, 'material_added', { subject, item, day, hour });
    res.json({ id: r.rows[0].id });
  } catch (e) { res.status(500).json({ error: 'Errore server' }); }
});

router.put('/materials/:id', async (req, res) => {
  const subject = String(req.body.subject || '').trim();
  const item = String(req.body.item || '').trim();
  const day = req.body.day ? String(req.body.day).trim() : null;
  const rawHour = req.body.hour;
  const parsedHour = rawHour !== null && rawHour !== undefined && rawHour !== ''
    ? Number(rawHour) : null;
  if (!subject || !item) return res.status(400).json({ error: 'Materia e materiale obbligatori' });
  if (parsedHour !== null && (!Number.isInteger(parsedHour) || parsedHour < 1 || parsedHour > 12)) {
    return res.status(400).json({ error: 'Ora non valida' });
  }
  try {
    const r = await pool.query(
      'UPDATE materials SET subject=$1, item=$2, day=$3, hour=$4 WHERE id=$5 AND user_id=$6 RETURNING *',
      [subject, item, day, parsedHour, req.params.id, req.user.id]
    );
    if (!r.rows[0]) return res.status(404).json({ error: 'Materiale non trovato' });
    await logChange(req.user.id, 'material_updated', { subject, item, day, hour: parsedHour });
    res.json({ ok: true, material: r.rows[0] });
  } catch (e) { res.status(500).json({ error: 'Errore server' }); }
});

router.delete('/materials/:id', async (req, res) => {
  try {
    const r = await pool.query(
      'DELETE FROM materials WHERE id=$1 AND user_id=$2 RETURNING *',
      [req.params.id, req.user.id]
    );
    if (r.rows[0]) {
      await logChange(req.user.id, 'material_deleted', { subject: r.rows[0].subject, item: r.rows[0].item });
    }
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Errore server' }); }
});

router.post('/materials/pack', async (req, res) => {
  const { materialId, packDate, packed } = req.body;
  if (!materialId || !packDate) return res.status(400).json({ error: 'Dati mancanti' });
  try {
    await pool.query(
      `INSERT INTO packed_items (user_id, material_id, pack_date, packed) VALUES ($1,$2,$3,$4)
       ON CONFLICT (user_id, material_id, pack_date) DO UPDATE SET packed=EXCLUDED.packed`,
      [req.user.id, Number(materialId), String(packDate), !!packed]
    );
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Errore server' }); }
});

// --- GRADES ("Voti e Media") ---
router.get('/grades', async (req, res) => {
  try {
    const r = await pool.query('SELECT * FROM grades WHERE user_id=$1 ORDER BY grade_date DESC, id DESC', [req.user.id]);
    res.json(r.rows.map(g => ({ ...g, value: Number(g.value), weight: Number(g.weight ?? 1), period: Number(g.period ?? 1) })));
  } catch (e) { res.status(500).json({ error: 'Errore server' }); }
});

router.post('/grades', async (req, res) => {
  const subject = String(req.body.subject || '').trim();
  const value = normalizeGradeValue(req.body.value);
  const weightRaw = req.body.weight !== undefined && req.body.weight !== '' ? Number(req.body.weight) : 1;
  const weight = Number.isFinite(weightRaw) && weightRaw > 0 && weightRaw <= 10 ? weightRaw : 1;
  const kind = normGradeKind(req.body.kind);
  const gradeDate = String(req.body.grade_date || todayIsoRome()).trim();
  const period = Number(req.body.period) === 2 ? 2 : 1;
  const note = String(req.body.note || '').trim().slice(0, 120);

  if (!subject || value === null) {
    return res.status(400).json({ error: 'Materia e voto valido (0–10) obbligatori' });
  }
  try {
    const r = await pool.query(
      'INSERT INTO grades (user_id, subject, value, weight, kind, grade_date, period, note) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *',
      [req.user.id, subject, value, weight, kind, gradeDate, period, note]
    );
    const created = r.rows[0] || { id: r.rows[0]?.id, subject, value, weight, kind, grade_date: gradeDate, period, note };
    await logChange(req.user.id, 'grade_added', { subject, value, kind, period });
    res.json({
      id: created.id,
      grade: { ...created, value: Number(created.value), weight: Number(created.weight ?? 1), period: Number(created.period ?? 1) },
    });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Errore server' }); }
});

router.put('/grades/:id', async (req, res) => {
  const subject = String(req.body.subject || '').trim();
  const value = normalizeGradeValue(req.body.value);
  const weightRaw = req.body.weight !== undefined && req.body.weight !== '' ? Number(req.body.weight) : 1;
  const weight = Number.isFinite(weightRaw) && weightRaw > 0 && weightRaw <= 10 ? weightRaw : 1;
  const kind = normGradeKind(req.body.kind);
  const gradeDate = String(req.body.grade_date || todayIsoRome()).trim();
  const period = Number(req.body.period) === 2 ? 2 : 1;
  const note = String(req.body.note || '').trim().slice(0, 120);

  if (!subject || value === null) {
    return res.status(400).json({ error: 'Materia e voto valido (0–10) obbligatori' });
  }
  try {
    const r = await pool.query(
      'UPDATE grades SET subject=$1, value=$2, weight=$3, kind=$4, grade_date=$5, period=$6, note=$7 WHERE id=$8 AND user_id=$9 RETURNING *',
      [subject, value, weight, kind, gradeDate, period, note, req.params.id, req.user.id]
    );
    if (!r.rows[0]) return res.status(404).json({ error: 'Voto non trovato' });
    const updated = r.rows[0];
    await logChange(req.user.id, 'grade_updated', { subject, value, kind, period });
    res.json({
      ok: true,
      grade: { ...updated, value: Number(updated.value), weight: Number(updated.weight ?? 1), period: Number(updated.period ?? 1) },
    });
  } catch (e) { res.status(500).json({ error: 'Errore server' }); }
});

router.delete('/grades/:id', async (req, res) => {
  try {
    const r = await pool.query('DELETE FROM grades WHERE id=$1 AND user_id=$2 RETURNING *', [req.params.id, req.user.id]);
    if (r.rows[0]) {
      await logChange(req.user.id, 'grade_deleted', { subject: r.rows[0].subject, value: Number(r.rows[0].value) });
    }
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Errore server' }); }
});

// --- ABSENCES ("Assenze, Ritardi e Uscite") ---
function normAbsenceKind(raw) {
  return ['absence', 'late', 'early_exit'].includes(raw) ? raw : 'absence';
}

router.get('/absences', async (req, res) => {
  try {
    const r = await pool.query('SELECT * FROM absences WHERE user_id=$1 ORDER BY absence_date DESC, id DESC', [req.user.id]);
    res.json(r.rows.map(a => ({ ...a, hours: Number(a.hours ?? 1), justified: Boolean(a.justified) })));
  } catch (e) { res.status(500).json({ error: 'Errore server' }); }
});

router.post('/absences', async (req, res) => {
  const kind = normAbsenceKind(req.body?.kind);
  const absenceDate = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body?.absence_date || ''))
    ? String(req.body.absence_date)
    : todayIsoRome();
  const hoursRaw = Number(req.body?.hours);
  const hours = Number.isInteger(hoursRaw) && hoursRaw >= 1 && hoursRaw <= 12 ? hoursRaw : 1;
  const subject = String(req.body?.subject || '').trim().slice(0, 80);
  const justified = Boolean(req.body?.justified);
  const note = String(req.body?.note || '').trim().slice(0, 160);

  try {
    const r = await pool.query(
      'INSERT INTO absences (user_id, kind, absence_date, hours, subject, justified, note) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *',
      [req.user.id, kind, absenceDate, hours, subject, justified, note]
    );
    const created = r.rows[0];
    await logChange(req.user.id, 'absence_added', { kind, absenceDate, hours });
    res.json({
      id: created.id,
      absence: { ...created, hours: Number(created.hours ?? 1), justified: Boolean(created.justified) },
    });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Errore server' }); }
});

router.put('/absences/:id', async (req, res) => {
  const kind = normAbsenceKind(req.body?.kind);
  const absenceDate = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body?.absence_date || ''))
    ? String(req.body.absence_date)
    : todayIsoRome();
  const hoursRaw = Number(req.body?.hours);
  const hours = Number.isInteger(hoursRaw) && hoursRaw >= 1 && hoursRaw <= 12 ? hoursRaw : 1;
  const subject = String(req.body?.subject || '').trim().slice(0, 80);
  const justified = Boolean(req.body?.justified);
  const note = String(req.body?.note || '').trim().slice(0, 160);

  try {
    const r = await pool.query(
      'UPDATE absences SET kind=$1, absence_date=$2, hours=$3, subject=$4, justified=$5, note=$6 WHERE id=$7 AND user_id=$8 RETURNING *',
      [kind, absenceDate, hours, subject, justified, note, req.params.id, req.user.id]
    );
    if (!r.rows[0]) return res.status(404).json({ error: 'Voce non trovata' });
    const updated = r.rows[0];
    res.json({
      ok: true,
      absence: { ...updated, hours: Number(updated.hours ?? 1), justified: Boolean(updated.justified) },
    });
  } catch (e) { res.status(500).json({ error: 'Errore server' }); }
});

router.delete('/absences/:id', async (req, res) => {
  try {
    const r = await pool.query('DELETE FROM absences WHERE id=$1 AND user_id=$2 RETURNING *', [req.params.id, req.user.id]);
    if (r.rows[0]) {
      await logChange(req.user.id, 'absence_deleted', { kind: r.rows[0].kind, absenceDate: r.rows[0].absence_date });
    }
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Errore server' }); }
});

module.exports = router;