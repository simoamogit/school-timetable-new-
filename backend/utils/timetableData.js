const { pool } = require('../db/database');
const { toPublicAttachment, RETENTION_DAYS, buildStorageStats } = require('./attachmentRules');

function parseBellSchedule(raw) {
  try {
    const parsed = JSON.parse(raw || '[]');
    if (Array.isArray(parsed)) return { default: parsed, byDay: {} };
    if (parsed && typeof parsed === 'object') {
      return {
        default: Array.isArray(parsed.default) ? parsed.default : [],
        byDay: parsed.byDay && typeof parsed.byDay === 'object' && !Array.isArray(parsed.byDay)
          ? parsed.byDay
          : {},
      };
    }
    return { default: [], byDay: {} };
  } catch {
    return { default: [], byDay: {} };
  }
}

function todayIsoRome() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(new Date());
}

function isoDaysAgo(n) {
  const [y, m, d] = todayIsoRome().split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d - n));
  return dt.toISOString().slice(0, 10);
}

async function fetchGlobalAttachmentStats(db = pool) {
  try {
    const r = await db.query(
      'SELECT COALESCE(SUM(size_bytes), 0)::bigint AS total_bytes FROM attachments'
    );
    return buildStorageStats(Number(r.rows[0]?.total_bytes || 0));
  } catch {
    return buildStorageStats(0);
  }
}

async function cleanupExpired(userId, { onDeleteKeys } = {}) {
  const today = todayIsoRome();
  const retentionDate = isoDaysAgo(RETENTION_DAYS);
  const fourteenDaysAgo = isoDaysAgo(14);

  if (typeof onDeleteKeys === 'function') {
    try {
      const expNoteAtt = await pool.query(
        `SELECT a.id, a.storage_key FROM attachments a JOIN notes n ON n.id = a.note_id
         WHERE a.user_id=$1 AND n.note_date IS NOT NULL
         AND ((COALESCE(n.kind,'note')='note' AND n.note_date < $2) OR (COALESCE(n.kind,'note')<>'note' AND n.done=TRUE AND n.note_date < $3))`,
        [userId, today, retentionDate]
      );
      const keys = [...new Set(
        (expNoteAtt.rows || [])
          .map(r => r.storage_key)
          .filter(Boolean)
      )];
      if (keys.length) {
        await onDeleteKeys(keys);
      }
    } catch {
      // Best-effort object cleanup — DB cascade still cleans metadata rows
    }
  }

  await Promise.all([
    pool.query(
      `DELETE FROM notes WHERE user_id=$1 AND note_date IS NOT NULL AND note_date < $2 AND COALESCE(kind,'note')='note'`,
      [userId, today]
    ),
    pool.query(
      `DELETE FROM notes WHERE user_id=$1 AND note_date IS NOT NULL AND note_date < $2 AND COALESCE(kind,'note')<>'note' AND done=TRUE`,
      [userId, retentionDate]
    ),
    pool.query(`DELETE FROM substitutions WHERE user_id=$1 AND sub_date < $2`, [userId, today]),
    pool.query(`DELETE FROM packed_items WHERE user_id=$1 AND pack_date < $2`, [userId, fourteenDaysAgo]),
  ]);
}

async function fetchTimetableBundle(userId, { runCleanupInBackground = true } = {}) {
  const today = todayIsoRome();
  const retentionDate = isoDaysAgo(RETENTION_DAYS);
  const fourteenDaysAgo = isoDaysAgo(14);

  const [sR, slR, nR, subR, vacR, matR, packR, shareR, grR, absR, attR, storageStats] = await Promise.all([
    pool.query('SELECT * FROM user_settings WHERE user_id=$1', [userId]),
    pool.query('SELECT * FROM slots WHERE user_id=$1', [userId]),
    pool.query('SELECT * FROM notes WHERE user_id=$1 ORDER BY created_at DESC', [userId]),
    pool.query('SELECT * FROM substitutions WHERE user_id=$1 ORDER BY sub_date DESC', [userId]),
    pool.query('SELECT * FROM vacations WHERE user_id=$1 ORDER BY start_date', [userId]),
    pool.query('SELECT * FROM materials WHERE user_id=$1 ORDER BY subject, id', [userId]),
    pool.query('SELECT material_id, pack_date, packed FROM packed_items WHERE user_id=$1', [userId]),
    pool.query('SELECT token FROM share_tokens WHERE user_id=$1', [userId]),
    pool.query('SELECT * FROM grades WHERE user_id=$1 ORDER BY grade_date DESC, id DESC', [userId]),
    pool.query('SELECT * FROM absences WHERE user_id=$1 ORDER BY absence_date DESC, id DESC', [userId]),
    pool.query(
      'SELECT id, note_id, filename, mime_type, size_bytes, created_at FROM attachments WHERE user_id=$1 ORDER BY created_at ASC, id ASC',
      [userId]
    ).catch(() => ({ rows: [] })),
    fetchGlobalAttachmentStats(pool),
  ]);

  if (runCleanupInBackground) {
    cleanupExpired(userId).catch(() => {});
  }

  const notes = nR.rows.filter(n => {
    if (!n.note_date) return true;
    const kind = n.kind || 'note';
    if (kind === 'note') return n.note_date >= today;
    if (n.done) return n.note_date >= retentionDate;
    return true;
  });
  const activeNoteIds = new Set(notes.map(n => Number(n.id)));
  const attachments = (attR.rows || [])
    .filter(a => activeNoteIds.has(Number(a.note_id)))
    .map(toPublicAttachment);

  const substitutions = subR.rows.filter(s => !s.sub_date || s.sub_date >= today);
  const packedItems = packR.rows.filter(p => !p.pack_date || p.pack_date >= fourteenDaysAgo);
  const slots = slR.rows.map(r => ({ ...r, room: r.room || '' }));
  const grades = grR.rows.map(g => ({
    ...g,
    value: Number(g.value),
    weight: Number(g.weight ?? 1),
    period: Number(g.period ?? 1),
  }));
  const absences = absR.rows.map(a => ({
    ...a,
    hours: Number(a.hours ?? 1),
    justified: Boolean(a.justified),
  }));

  const s = sR.rows[0];
  return {
    settings: {
      setupComplete: s?.setup_complete === 1,
      schoolDays: JSON.parse(s?.school_days || '[]'),
      hoursPerDay: s?.hours_per_day || 6,
      locked: s?.locked === 1,
      theme: s?.theme || 'dark',
      avatarColor: s?.avatar_color || '#2563eb',
      hiddenHours: JSON.parse(s?.hidden_hours || '[]'),
      bellSchedule: parseBellSchedule(s?.bell_schedule),
      maxAbsences: Number(s?.max_absences || 50),
    },
    slots,
    notes,
    attachments,
    storageStats,
    substitutions,
    vacations: vacR.rows,
    materials: matR.rows,
    packedItems,
    grades,
    absences,
    shareToken: shareR.rows[0]?.token || null,
  };
}

module.exports = {
  parseBellSchedule,
  todayIsoRome,
  isoDaysAgo,
  fetchGlobalAttachmentStats,
  cleanupExpired,
  fetchTimetableBundle,
};
