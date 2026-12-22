const { Pool } = require('pg');
let AsyncLocalStorage = null;
try {
  ({ AsyncLocalStorage } = require('async_hooks'));
} catch {
  AsyncLocalStorage = null;
}
const requestPoolStore = AsyncLocalStorage ? new AsyncLocalStorage() : null;

// ============================================================================
// In-memory mock fallback when DATABASE_URL is not configured or unreachable
// (e.g., AI Studio container without Cloud SQL provisioned).
// ============================================================================
function createMockDb() {
  const tables = {
    users: [],
    user_settings: [],
    slots: [],
    notes: [],
    substitutions: [],
    change_log: [],
    share_tokens: [],
    vacations: [],
    materials: [],
    packed_items: [],
    grades: [],
    absences: [],
    ai_chats: [],
    attachments: [],
  };
  const seq = {
    users: 1,
    user_settings: 1,
    slots: 1,
    notes: 1,
    substitutions: 1,
    change_log: 1,
    share_tokens: 1,
    vacations: 1,
    materials: 1,
    packed_items: 1,
    grades: 1,
    absences: 1,
    attachments: 1,
  };

  async function query(rawSql, params = []) {
    const sql = rawSql.replace(/\s+/g, ' ').trim();
    const upper = sql.toUpperCase();

    if (upper === 'BEGIN' || upper === 'COMMIT' || upper === 'ROLLBACK') {
      return { rows: [] };
    }

    // --- USERS ---
    if (upper.startsWith('INSERT INTO USERS')) {
      const [username, email, password, google_sub = null] = params;
      const lowerEmail = String(email || '').toLowerCase();
      const lowerUser = String(username || '').toLowerCase();
      if (tables.users.some(u =>
        u.username.toLowerCase() === lowerUser
        || u.email.toLowerCase() === lowerEmail
        || (google_sub && u.google_sub && u.google_sub === google_sub)
      )) {
        const err = new Error('duplicate key value violates unique constraint');
        err.code = '23505';
        throw err;
      }
      const id = seq.users++;
      tables.users.push({
        id,
        username,
        email,
        password,
        google_sub: google_sub || null,
        created_at: new Date().toISOString(),
      });
      return { rows: [{ id }] };
    }
    if (upper.startsWith('SELECT * FROM USERS WHERE EMAIL') || upper.startsWith('SELECT * FROM USERS WHERE LOWER(EMAIL)')) {
      const target = String(params[0] || '').toLowerCase();
      return { rows: tables.users.filter(u => String(u.email || '').toLowerCase() === target).map(r => ({ ...r })) };
    }
    if (upper.startsWith('SELECT * FROM USERS WHERE GOOGLE_SUB')) {
      const target = params[0];
      if (!target) return { rows: [] };
      return { rows: tables.users.filter(u => u.google_sub === target).map(r => ({ ...r })) };
    }
    if (upper.startsWith('SELECT ID FROM USERS WHERE LOWER(USERNAME)')) {
      const target = String(params[0] || '').toLowerCase();
      return { rows: tables.users.filter(u => String(u.username || '').toLowerCase() === target).map(r => ({ id: r.id })) };
    }
    if (upper.includes('FROM USERS WHERE ID')) {
      const id = params[0];
      return { rows: tables.users.filter(u => u.id == id).map(r => ({ ...r })) };
    }
    if (upper.startsWith('UPDATE USERS SET GOOGLE_SUB=$1 WHERE ID=$2')) {
      const [google_sub, id] = params;
      if (google_sub && tables.users.some(u => u.google_sub === google_sub && u.id != id)) {
        const err = new Error('duplicate key value violates unique constraint');
        err.code = '23505';
        throw err;
      }
      const updated = [];
      tables.users.forEach(u => {
        if (u.id == id) {
          u.google_sub = google_sub || null;
          updated.push({ ...u });
        }
      });
      return { rows: updated };
    }
    if (upper.startsWith('UPDATE USERS SET PASSWORD = $1 WHERE ID = $2') || upper.startsWith('UPDATE USERS SET PASSWORD=$1 WHERE ID=$2')) {
      const [password, id] = params;
      tables.users.forEach(u => {
        if (u.id == id) u.password = password;
      });
      return { rows: [] };
    }

    // --- USER_SETTINGS ---
    if (upper.startsWith('INSERT INTO USER_SETTINGS')) {
      const [user_id] = params;
      const id = seq.user_settings++;
      tables.user_settings.push({
        id,
        user_id: Number(user_id),
        school_days: '[]',
        hours_per_day: 6,
        setup_complete: 0,
        locked: 0,
        theme: 'dark',
        avatar_color: '#2563eb',
        hidden_hours: '[]',
        bell_schedule: '[]',
        max_absences: 50,
      });
      return { rows: [{ id }] };
    }
    if (upper.includes('FROM USER_SETTINGS WHERE USER_ID')) {
      return { rows: tables.user_settings.filter(s => s.user_id == params[0]).map(r => ({ ...r })) };
    }
    if (upper.startsWith('UPDATE USER_SETTINGS SET SCHOOL_DAYS=$1, HOURS_PER_DAY=$2, SETUP_COMPLETE=1')) {
      const [school_days, hours_per_day, user_id] = params;
      tables.user_settings.forEach(s => {
        if (s.user_id == user_id) {
          s.school_days = school_days;
          s.hours_per_day = Number(hours_per_day);
          s.setup_complete = 1;
        }
      });
      return { rows: [] };
    }
    if (upper.startsWith("UPDATE USER_SETTINGS SET SETUP_COMPLETE=0, SCHOOL_DAYS='[]', HOURS_PER_DAY=6")) {
      const [user_id] = params;
      tables.user_settings.forEach(s => {
        if (s.user_id == user_id) {
          s.setup_complete = 0;
          s.school_days = '[]';
          s.hours_per_day = 6;
        }
      });
      return { rows: [] };
    }
    if (upper.startsWith('UPDATE USER_SETTINGS SET LOCKED=')) {
      const [locked, user_id] = params;
      tables.user_settings.forEach(s => { if (s.user_id == user_id) s.locked = Number(locked); });
      return { rows: [] };
    }
    if (upper.startsWith('UPDATE USER_SETTINGS SET THEME=')) {
      const [theme, user_id] = params;
      tables.user_settings.forEach(s => { if (s.user_id == user_id) s.theme = theme; });
      return { rows: [] };
    }
    if (upper.startsWith('UPDATE USER_SETTINGS SET HIDDEN_HOURS=')) {
      const [hidden_hours, user_id] = params;
      tables.user_settings.forEach(s => { if (s.user_id == user_id) s.hidden_hours = hidden_hours; });
      return { rows: [] };
    }
    if (upper.startsWith('UPDATE USER_SETTINGS SET AVATAR_COLOR=')) {
      const [avatar_color, user_id] = params;
      tables.user_settings.forEach(s => { if (s.user_id == user_id) s.avatar_color = avatar_color; });
      return { rows: [] };
    }
    if (upper.startsWith('UPDATE USER_SETTINGS SET BELL_SCHEDULE=')) {
      const [bell_schedule, user_id] = params;
      tables.user_settings.forEach(s => { if (s.user_id == user_id) s.bell_schedule = bell_schedule; });
      return { rows: [] };
    }
    if (upper.startsWith('UPDATE USER_SETTINGS SET MAX_ABSENCES=')) {
      const [max_absences, user_id] = params;
      tables.user_settings.forEach(s => { if (s.user_id == user_id) s.max_absences = Number(max_absences); });
      return { rows: [] };
    }

    // --- SLOTS ---
    if (upper.startsWith('SELECT') && upper.includes('FROM SLOTS WHERE USER_ID=$1 AND DAY=$2 AND HOUR=$3')) {
      const [user_id, day, hour] = params;
      return {
        rows: tables.slots
          .filter(s => s.user_id == user_id && s.day === day && s.hour == hour)
          .map(r => ({ ...r })),
      };
    }
    if (upper.startsWith('SELECT') && upper.includes('FROM SLOTS WHERE USER_ID=$1')) {
      return { rows: tables.slots.filter(s => s.user_id == params[0]).map(r => ({ ...r })) };
    }
    if (upper.startsWith('INSERT INTO SLOTS')) {
      const [user_id, day, hour, subject, color, slot_type, room = ''] = params;
      const existing = tables.slots.find(s => s.user_id == user_id && s.day === day && s.hour == hour);
      if (existing) {
        existing.subject = subject;
        existing.color = color;
        existing.slot_type = slot_type;
        existing.room = room || '';
      } else {
        tables.slots.push({
          id: seq.slots++,
          user_id: Number(user_id),
          day,
          hour: Number(hour),
          subject,
          color,
          slot_type,
          room: room || '',
        });
      }
      return { rows: [] };
    }
    if (upper.startsWith('DELETE FROM SLOTS WHERE USER_ID=$1 AND DAY=$2 AND HOUR=$3')) {
      const [user_id, day, hour] = params;
      const removed = [];
      tables.slots = tables.slots.filter(s => {
        const match = s.user_id == user_id && s.day === day && s.hour == hour;
        if (match) removed.push({ ...s });
        return !match;
      });
      return { rows: removed };
    }
    if (upper.startsWith('DELETE FROM SLOTS WHERE USER_ID=$1')) {
      tables.slots = tables.slots.filter(s => s.user_id != params[0]);
      return { rows: [] };
    }

    // --- NOTES ---
    if (upper.startsWith('SELECT') && upper.includes('FROM NOTES WHERE USER_ID=$1')) {
      let rows = tables.notes.filter(n => n.user_id == params[0]).map(r => ({ ...r }));
      if (upper.includes('ORDER BY CREATED_AT DESC')) {
        rows.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
      }
      return { rows };
    }
    if (upper.startsWith('INSERT INTO NOTES')) {
      const [user_id, day, hour, content, note_date, kind, done, subject] = params;
      const id = seq.notes++;
      tables.notes.push({
        id,
        user_id: Number(user_id),
        day,
        hour: Number(hour),
        content,
        note_date: note_date || null,
        kind: kind || 'note',
        done: done === undefined ? false : !!done,
        subject: subject || null,
        created_at: new Date().toISOString(),
      });
      return { rows: [{ id }] };
    }
    if (upper.startsWith('UPDATE NOTES SET CONTENT=$1')) {
      const [content, note_date, kind, day, hour, subject, id, user_id] = params;
      const updated = [];
      tables.notes.forEach(n => {
        if (n.id == id && n.user_id == user_id) {
          n.content = content;
          n.note_date = note_date || null;
          if (kind !== null && kind !== undefined) n.kind = kind;
          if (day !== null && day !== undefined) n.day = day;
          if (hour !== null && hour !== undefined) n.hour = Number(hour);
          if (subject !== null && subject !== undefined) n.subject = subject;
          updated.push({ ...n });
        }
      });
      return { rows: updated };
    }
    if (upper.startsWith('UPDATE NOTES SET DONE=$1')) {
      const [done, id, user_id] = params;
      const updated = [];
      tables.notes.forEach(n => {
        if (n.id == id && n.user_id == user_id) {
          n.done = !!done;
          updated.push({ day: n.day, hour: n.hour, kind: n.kind, content: n.content });
        }
      });
      return { rows: updated };
    }
    if (upper.startsWith('SELECT ID FROM NOTES WHERE ID=$1 AND USER_ID=$2')) {
      const [id, user_id] = params;
      return {
        rows: tables.notes
          .filter(n => n.id == id && n.user_id == user_id)
          .map(n => ({ id: n.id })),
      };
    }
    if (upper.startsWith('DELETE FROM NOTES WHERE ID=$1 AND USER_ID=$2')) {
      const [id, user_id] = params;
      const removed = [];
      tables.notes = tables.notes.filter(n => {
        const match = n.id == id && n.user_id == user_id;
        if (match) removed.push({ ...n });
        return !match;
      });
      if (removed.length) {
        const removedIds = new Set(removed.map(n => n.id));
        tables.attachments = tables.attachments.filter(a => !removedIds.has(a.note_id));
      }
      return { rows: removed };
    }
    if (upper.includes("COALESCE(KIND,'NOTE')='NOTE'")) {
      const [user_id, beforeDate] = params;
      const removedIds = new Set();
      tables.notes = tables.notes.filter(n => {
        const drop = n.user_id == user_id && n.note_date != null && n.note_date < beforeDate && (n.kind || 'note') === 'note';
        if (drop) removedIds.add(n.id);
        return !drop;
      });
      if (removedIds.size) {
        tables.attachments = tables.attachments.filter(a => !removedIds.has(a.note_id));
      }
      return { rows: [] };
    }
    if (upper.includes("COALESCE(KIND,'NOTE')<>'NOTE'")) {
      const [user_id, beforeDate] = params;
      const removedIds = new Set();
      tables.notes = tables.notes.filter(n => {
        const drop = n.user_id == user_id && n.note_date != null && n.note_date < beforeDate && (n.kind || 'note') !== 'note' && !!n.done;
        if (drop) removedIds.add(n.id);
        return !drop;
      });
      if (removedIds.size) {
        tables.attachments = tables.attachments.filter(a => !removedIds.has(a.note_id));
      }
      return { rows: [] };
    }
    if (upper.startsWith('DELETE FROM NOTES WHERE USER_ID=$1')) {
      const userId = params[0];
      tables.notes = tables.notes.filter(n => n.user_id != userId);
      tables.attachments = tables.attachments.filter(a => a.user_id != userId);
      return { rows: [] };
    }

    // --- ATTACHMENTS ---
    if (upper.includes('FROM ATTACHMENTS A JOIN NOTES N ON N.ID = A.NOTE_ID')) {
      const [user_id, today, retentionCutoffDate] = params;
      const rows = tables.attachments
        .filter(a => {
          if (a.user_id != user_id) return false;
          const n = tables.notes.find(x => x.id == a.note_id && x.user_id == user_id);
          if (!n || !n.note_date) return false;
          const kind = n.kind || 'note';
          if (kind === 'note') return n.note_date < today;
          return !!n.done && n.note_date < retentionCutoffDate;
        })
        .map(a => ({ id: a.id, storage_key: a.storage_key }));
      return { rows };
    }
    if (upper.startsWith('SELECT COALESCE(SUM(SIZE_BYTES), 0)::BIGINT AS TOTAL_BYTES FROM ATTACHMENTS')) {
      const total = tables.attachments.reduce((acc, a) => acc + Number(a.size_bytes || 0), 0);
      return { rows: [{ total_bytes: String(total) }] };
    }
    if (upper.startsWith('SELECT COUNT(*) FILTER (WHERE NOTE_ID=$2)::INT AS CNT, COALESCE(SUM(SIZE_BYTES), 0)::BIGINT AS TOTAL_BYTES FROM ATTACHMENTS WHERE USER_ID=$1')) {
      const [user_id, note_id] = params;
      const userRows = tables.attachments.filter(a => a.user_id == user_id);
      const total = userRows.reduce((acc, a) => acc + Number(a.size_bytes || 0), 0);
      const noteCount = userRows.filter(a => a.note_id == note_id).length;
      return { rows: [{ cnt: noteCount, total_bytes: String(total) }] };
    }
    if (upper.startsWith('SELECT STORAGE_KEY FROM ATTACHMENTS WHERE NOTE_ID=$1 AND USER_ID=$2')) {
      const [note_id, user_id] = params;
      return {
        rows: tables.attachments
          .filter(a => a.note_id == note_id && a.user_id == user_id)
          .map(a => ({ storage_key: a.storage_key })),
      };
    }
    if (upper.startsWith('SELECT') && upper.includes('FROM ATTACHMENTS WHERE ID=$1 AND USER_ID=$2')) {
      const [id, user_id] = params;
      return {
        rows: tables.attachments
          .filter(a => a.id == id && a.user_id == user_id)
          .map(a => ({ ...a })),
      };
    }
    if (upper.startsWith('SELECT') && upper.includes('FROM ATTACHMENTS WHERE USER_ID=$1')) {
      const rows = tables.attachments
        .filter(a => a.user_id == params[0])
        .map(a => ({ ...a }))
        .sort((a, b) => new Date(a.created_at) - new Date(b.created_at) || a.id - b.id);
      return { rows };
    }
    if (upper.startsWith('INSERT INTO ATTACHMENTS')) {
      const [user_id, note_id, filename, mime_type, size_bytes, storage_key] = params;
      const row = {
        id: seq.attachments++,
        user_id: Number(user_id),
        note_id: Number(note_id),
        filename: String(filename),
        mime_type: String(mime_type),
        size_bytes: Number(size_bytes),
        storage_key: String(storage_key),
        created_at: new Date().toISOString(),
      };
      tables.attachments.push(row);
      return { rows: [{ ...row }] };
    }
    if (upper.startsWith('DELETE FROM ATTACHMENTS WHERE ID=$1 AND USER_ID=$2')) {
      const [id, user_id] = params;
      const removed = [];
      tables.attachments = tables.attachments.filter(a => {
        const match = a.id == id && a.user_id == user_id;
        if (match) removed.push({ ...a });
        return !match;
      });
      return { rows: removed };
    }

    // --- SUBSTITUTIONS ---
    if (upper.startsWith('SELECT') && upper.includes('FROM SUBSTITUTIONS WHERE USER_ID=$1')) {
      let rows = tables.substitutions.filter(s => s.user_id == params[0]).map(r => ({ ...r }));
      if (upper.includes('ORDER BY SUB_DATE DESC')) {
        rows.sort((a, b) => String(b.sub_date).localeCompare(String(a.sub_date)));
      }
      return { rows };
    }
    if (upper.startsWith('INSERT INTO SUBSTITUTIONS')) {
      const [user_id, day, hour, hour_to, substitute, sub_date, note] = params;
      const id = seq.substitutions++;
      tables.substitutions.push({
        id,
        user_id: Number(user_id),
        day,
        hour: Number(hour),
        hour_to: Number(hour_to || hour),
        substitute,
        sub_date,
        note: note || '',
      });
      return { rows: [{ id }] };
    }
    if (upper.startsWith('UPDATE SUBSTITUTIONS SET SUBSTITUTE=$1')) {
      const [substitute, hour, hour_to, sub_date, note, id, user_id] = params;
      tables.substitutions.forEach(s => {
        if (s.id == id && s.user_id == user_id) {
          s.substitute = substitute;
          s.hour = Number(hour);
          s.hour_to = Number(hour_to || hour);
          s.sub_date = sub_date;
          s.note = note || '';
        }
      });
      return { rows: [] };
    }
    if (upper.startsWith('DELETE FROM SUBSTITUTIONS WHERE ID=$1 AND USER_ID=$2')) {
      const [id, user_id] = params;
      tables.substitutions = tables.substitutions.filter(s => !(s.id == id && s.user_id == user_id));
      return { rows: [] };
    }
    if (upper.startsWith('DELETE FROM SUBSTITUTIONS WHERE USER_ID=$1 AND SUB_DATE < $2')) {
      const [user_id, beforeDate] = params;
      tables.substitutions = tables.substitutions.filter(
        s => !(s.user_id == user_id && s.sub_date < beforeDate)
      );
      return { rows: [] };
    }
    if (upper.startsWith('DELETE FROM SUBSTITUTIONS WHERE USER_ID=$1')) {
      tables.substitutions = tables.substitutions.filter(s => s.user_id != params[0]);
      return { rows: [] };
    }

    // --- CHANGE_LOG ---
    if (upper.startsWith('INSERT INTO CHANGE_LOG')) {
      const [user_id, action, details] = params;
      let parsed = details;
      if (typeof details === 'string') {
        try { parsed = JSON.parse(details); } catch (_) { parsed = details; }
      }
      tables.change_log.push({
        id: seq.change_log++,
        user_id: Number(user_id),
        action,
        details: parsed,
        created_at: new Date().toISOString(),
      });
      return { rows: [] };
    }
    if (upper.includes('FROM CHANGE_LOG WHERE USER_ID=$1')) {
      const rows = tables.change_log
        .filter(c => c.user_id == params[0])
        .map(r => ({ ...r }))
        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
        .slice(0, 60);
      return { rows };
    }

    // --- SHARE_TOKENS ---
    if (upper.startsWith('SELECT') && upper.includes('FROM SHARE_TOKENS ST JOIN USERS U')) {
      const st = tables.share_tokens.find(t => t.token === params[0]);
      if (!st) return { rows: [] };
      const u = tables.users.find(user => user.id == st.user_id);
      return { rows: u ? [{ id: u.id, username: u.username }] : [] };
    }
    if (upper.startsWith('SELECT') && upper.includes('FROM SHARE_TOKENS WHERE USER_ID=$1')) {
      return { rows: tables.share_tokens.filter(t => t.user_id == params[0]).map(r => ({ ...r })) };
    }
    if (upper.startsWith('SELECT') && upper.includes('FROM SHARE_TOKENS WHERE TOKEN=$1')) {
      return { rows: tables.share_tokens.filter(t => t.token === params[0]).map(r => ({ ...r })) };
    }
    if (upper.startsWith('INSERT INTO SHARE_TOKENS')) {
      const [user_id, token] = params;
      const id = seq.share_tokens++;
      tables.share_tokens.push({
        id,
        user_id: Number(user_id),
        token,
        created_at: new Date().toISOString(),
      });
      return { rows: [{ id }] };
    }
    if (upper.startsWith('DELETE FROM SHARE_TOKENS WHERE USER_ID=$1')) {
      tables.share_tokens = tables.share_tokens.filter(t => t.user_id != params[0]);
      return { rows: [] };
    }

    // --- VACATIONS ---
    if (upper.startsWith('SELECT') && upper.includes('FROM VACATIONS WHERE USER_ID=$1')) {
      const rows = tables.vacations.filter(v => v.user_id == params[0]).map(r => ({ ...r }));
      if (upper.includes('ORDER BY START_DATE')) {
        rows.sort((a, b) => String(a.start_date).localeCompare(String(b.start_date)));
      }
      return { rows };
    }
    if (upper.startsWith('INSERT INTO VACATIONS')) {
      const [user_id, name, start_date, end_date, color] = params;
      const id = seq.vacations++;
      tables.vacations.push({
        id,
        user_id: Number(user_id),
        name,
        start_date,
        end_date,
        color: color || '#7c3aed',
        created_at: new Date().toISOString(),
      });
      return { rows: [{ id }] };
    }
    if (upper.startsWith('UPDATE VACATIONS SET NAME=$1')) {
      const [name, start_date, end_date, color, id, user_id] = params;
      tables.vacations.forEach(v => {
        if (v.id == id && v.user_id == user_id) {
          v.name = name;
          v.start_date = start_date;
          v.end_date = end_date;
          v.color = color;
        }
      });
      return { rows: [] };
    }
    if (upper.startsWith('DELETE FROM VACATIONS WHERE ID=$1 AND USER_ID=$2')) {
      const [id, user_id] = params;
      tables.vacations = tables.vacations.filter(v => !(v.id == id && v.user_id == user_id));
      return { rows: [] };
    }
    if (upper.startsWith('DELETE FROM VACATIONS WHERE USER_ID=$1')) {
      tables.vacations = tables.vacations.filter(v => v.user_id != params[0]);
      return { rows: [] };
    }

    // --- MATERIALS ---
    if (upper.startsWith('SELECT') && upper.includes('FROM MATERIALS WHERE USER_ID=$1')) {
      const rows = tables.materials
        .filter(m => m.user_id == params[0])
        .map(r => ({ ...r }))
        .sort((a, b) => a.subject.localeCompare(b.subject) || a.id - b.id);
      return { rows };
    }
    if (upper.startsWith('INSERT INTO MATERIALS')) {
      const [user_id, subject, item, day, hour] = params;
      const id = seq.materials++;
      tables.materials.push({
        id,
        user_id: Number(user_id),
        subject: String(subject).trim(),
        item: String(item).trim(),
        day: day || null,
        hour: hour !== null && hour !== undefined && hour !== '' ? Number(hour) : null,
        created_at: new Date().toISOString(),
      });
      return { rows: [{ id }] };
    }
    if (upper.startsWith('UPDATE MATERIALS SET')) {
      const [subject, item, day, hour, id, user_id] = params;
      const m = tables.materials.find(x => x.id == id && x.user_id == user_id);
      if (!m) return { rows: [] };
      m.subject = String(subject).trim();
      m.item = String(item).trim();
      m.day = day || null;
      m.hour = hour !== null && hour !== undefined && hour !== '' ? Number(hour) : null;
      return { rows: [{ ...m }] };
    }
    if (upper.startsWith('DELETE FROM MATERIALS WHERE ID=$1 AND USER_ID=$2')) {
      const [id, user_id] = params;
      const removed = [];
      tables.materials = tables.materials.filter(m => {
        const match = m.id == id && m.user_id == user_id;
        if (match) removed.push({ ...m });
        return !match;
      });
      tables.packed_items = tables.packed_items.filter(p => !(p.material_id == id && p.user_id == user_id));
      return { rows: removed };
    }
    if (upper.startsWith('DELETE FROM MATERIALS WHERE USER_ID=$1')) {
      tables.materials = tables.materials.filter(m => m.user_id != params[0]);
      tables.packed_items = tables.packed_items.filter(p => p.user_id != params[0]);
      return { rows: [] };
    }

    // --- PACKED_ITEMS ---
    if (upper.startsWith('SELECT') && upper.includes('FROM PACKED_ITEMS WHERE USER_ID=$1')) {
      return { rows: tables.packed_items.filter(p => p.user_id == params[0]).map(r => ({ ...r })) };
    }
    if (upper.startsWith('INSERT INTO PACKED_ITEMS')) {
      const [user_id, material_id, pack_date, packed] = params;
      const existing = tables.packed_items.find(
        p => p.user_id == user_id && p.material_id == material_id && p.pack_date === pack_date
      );
      if (existing) {
        existing.packed = !!packed;
      } else {
        tables.packed_items.push({
          id: seq.packed_items++,
          user_id: Number(user_id),
          material_id: Number(material_id),
          pack_date,
          packed: !!packed,
        });
      }
      return { rows: [] };
    }
    if (upper.startsWith('DELETE FROM PACKED_ITEMS WHERE USER_ID=$1 AND PACK_DATE < $2')) {
      const [user_id, beforeDate] = params;
      tables.packed_items = tables.packed_items.filter(
        p => !(p.user_id == user_id && p.pack_date < beforeDate)
      );
      return { rows: [] };
    }
    if (upper.startsWith('DELETE FROM PACKED_ITEMS WHERE USER_ID=$1')) {
      tables.packed_items = tables.packed_items.filter(p => p.user_id != params[0]);
      return { rows: [] };
    }

    // --- GRADES ---
    if (upper.startsWith('SELECT') && upper.includes('FROM GRADES WHERE USER_ID=$1')) {
      const rows = tables.grades
        .filter(g => g.user_id == params[0])
        .map(r => ({ ...r }))
        .sort((a, b) => String(b.grade_date).localeCompare(String(a.grade_date)) || b.id - a.id);
      return { rows };
    }
    if (upper.startsWith('INSERT INTO GRADES')) {
      const [user_id, subject, value, weight, kind, grade_date, period, note] = params;
      const id = seq.grades++;
      const row = {
        id,
        user_id: Number(user_id),
        subject: String(subject).trim(),
        value: Number(value),
        weight: Number(weight ?? 1),
        kind: kind || 'scritto',
        grade_date,
        period: Number(period ?? 1),
        note: note || '',
        created_at: new Date().toISOString(),
      };
      tables.grades.push(row);
      return { rows: [{ ...row }] };
    }
    if (upper.startsWith('UPDATE GRADES SET')) {
      const [subject, value, weight, kind, grade_date, period, note, id, user_id] = params;
      const g = tables.grades.find(x => x.id == id && x.user_id == user_id);
      if (!g) return { rows: [] };
      g.subject = String(subject).trim();
      g.value = Number(value);
      g.weight = Number(weight ?? 1);
      g.kind = kind || 'scritto';
      g.grade_date = grade_date;
      g.period = Number(period ?? 1);
      g.note = note || '';
      return { rows: [{ ...g }] };
    }
    if (upper.startsWith('DELETE FROM GRADES WHERE ID=$1 AND USER_ID=$2')) {
      const [id, user_id] = params;
      const removed = [];
      tables.grades = tables.grades.filter(g => {
        const match = g.id == id && g.user_id == user_id;
        if (match) removed.push({ ...g });
        return !match;
      });
      return { rows: removed };
    }
    if (upper.startsWith('DELETE FROM GRADES WHERE USER_ID=$1')) {
      tables.grades = tables.grades.filter(g => g.user_id != params[0]);
      return { rows: [] };
    }

    // --- ABSENCES ---
    if (upper.startsWith('SELECT') && upper.includes('FROM ABSENCES WHERE USER_ID=$1')) {
      const rows = tables.absences
        .filter(a => a.user_id == params[0])
        .map(r => ({ ...r }))
        .sort((a, b) => String(b.absence_date).localeCompare(String(a.absence_date)) || b.id - a.id);
      return { rows };
    }
    if (upper.startsWith('INSERT INTO ABSENCES')) {
      const [user_id, kind, absence_date, hours, subject, justified, note] = params;
      const id = seq.absences++;
      const row = {
        id,
        user_id: Number(user_id),
        kind: kind || 'absence',
        absence_date,
        hours: Number(hours ?? 1),
        subject: subject || '',
        justified: Boolean(justified),
        note: note || '',
        created_at: new Date().toISOString(),
      };
      tables.absences.push(row);
      return { rows: [{ ...row }] };
    }
    if (upper.startsWith('UPDATE ABSENCES SET')) {
      const [kind, absence_date, hours, subject, justified, note, id, user_id] = params;
      const a = tables.absences.find(x => x.id == id && x.user_id == user_id);
      if (!a) return { rows: [] };
      a.kind = kind || 'absence';
      a.absence_date = absence_date;
      a.hours = Number(hours ?? 1);
      a.subject = subject || '';
      a.justified = Boolean(justified);
      a.note = note || '';
      return { rows: [{ ...a }] };
    }
    if (upper.startsWith('DELETE FROM ABSENCES WHERE ID=$1 AND USER_ID=$2')) {
      const [id, user_id] = params;
      const removed = [];
      tables.absences = tables.absences.filter(a => {
        const match = a.id == id && a.user_id == user_id;
        if (match) removed.push({ ...a });
        return !match;
      });
      return { rows: removed };
    }
    if (upper.startsWith('DELETE FROM ABSENCES WHERE USER_ID=$1')) {
      tables.absences = tables.absences.filter(a => a.user_id != params[0]);
      return { rows: [] };
    }

    // --- AI_CHATS ---
    if (upper.startsWith('SELECT') && upper.includes('FROM AI_CHATS WHERE USER_ID=$1')) {
      const rows = tables.ai_chats
        .filter(c => c.user_id == params[0])
        .map(r => ({ ...r }))
        .sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at))
        .slice(0, 40);
      return { rows };
    }
    if (upper.startsWith('INSERT INTO AI_CHATS')) {
      const [id, user_id, title, messages] = params;
      const existing = tables.ai_chats.find(c => c.id === id);
      const now = new Date().toISOString();
      if (existing) {
        if (existing.user_id != user_id) {
          return { rows: [] };
        }
        existing.title = title;
        existing.messages = messages;
        existing.updated_at = now;
        return { rows: [{ ...existing }] };
      }
      const row = {
        id: String(id),
        user_id: Number(user_id),
        title: String(title || 'Nuova chat'),
        messages: String(messages || '[]'),
        updated_at: now,
        created_at: now,
      };
      tables.ai_chats.push(row);
      return { rows: [{ ...row }] };
    }
    if (upper.startsWith('DELETE FROM AI_CHATS WHERE ID=$1 AND USER_ID=$2')) {
      const [id, user_id] = params;
      const removed = [];
      tables.ai_chats = tables.ai_chats.filter(c => {
        const match = c.id === String(id) && c.user_id == user_id;
        if (match) removed.push({ ...c });
        return !match;
      });
      return { rows: removed };
    }

    return { rows: [] };
  }

  return {
    query,
    connect: async () => ({
      query,
      release: () => {},
    }),
  };
}

const dbUrl = process.env.DATABASE_URL || '';
const isLocalDb = /@(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(dbUrl);
const useSsl = process.env.DATABASE_SSL
  ? process.env.DATABASE_SSL === 'true'
  : !isLocalDb;

let realPool = null;
let mockDb = createMockDb();
let usingMock = !dbUrl;

if (dbUrl) {
  realPool = new Pool({
    connectionString: dbUrl,
    ssl: useSsl ? { rejectUnauthorized: false } : false,
    family: 4,
    connectionTimeoutMillis: 3000,
  });
} else {
  console.warn('⚠️  DATABASE_URL non impostata — database in memoria attivo (i dati si azzerano al riavvio).');
}

function getActivePool() {
  return requestPoolStore?.getStore() || null;
}

function runWithRequestPool(requestPool, fn) {
  if (!requestPoolStore) {
    return fn();
  }
  return requestPoolStore.run(requestPool, fn);
}

const pool = {
  query: (...args) => {
    const scoped = getActivePool();
    if (scoped) return scoped.query(...args);
    return usingMock || !realPool ? mockDb.query(...args) : realPool.query(...args);
  },
  connect: (...args) => {
    const scoped = getActivePool();
    if (scoped) return scoped.connect(...args);
    return usingMock || !realPool ? mockDb.connect(...args) : realPool.connect(...args);
  },
};

async function initDB() {
  if (!realPool || usingMock) {
    console.log('✅ Database in memoria inizializzato');
    return;
  }

  try {
    const client = await realPool.connect();
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS users (
          id SERIAL PRIMARY KEY,
          username TEXT UNIQUE NOT NULL,
          email TEXT UNIQUE NOT NULL,
          password TEXT NOT NULL,
          created_at TIMESTAMPTZ DEFAULT NOW()
        );
        CREATE TABLE IF NOT EXISTS user_settings (
          id SERIAL PRIMARY KEY,
          user_id INTEGER UNIQUE NOT NULL REFERENCES users(id),
          school_days TEXT NOT NULL DEFAULT '[]',
          hours_per_day INTEGER NOT NULL DEFAULT 6,
          setup_complete INTEGER NOT NULL DEFAULT 0,
          locked INTEGER NOT NULL DEFAULT 0,
          theme TEXT DEFAULT 'dark'
        );
        CREATE TABLE IF NOT EXISTS slots (
          id SERIAL PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id),
          day TEXT NOT NULL,
          hour INTEGER NOT NULL,
          subject TEXT NOT NULL DEFAULT '',
          color TEXT NOT NULL DEFAULT '#2563eb',
          UNIQUE(user_id, day, hour)
        );
        CREATE TABLE IF NOT EXISTS notes (
          id SERIAL PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id),
          day TEXT NOT NULL,
          hour INTEGER NOT NULL,
          content TEXT NOT NULL,
          note_date TEXT,
          created_at TIMESTAMPTZ DEFAULT NOW()
        );
        CREATE TABLE IF NOT EXISTS substitutions (
          id SERIAL PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id),
          day TEXT NOT NULL,
          hour INTEGER NOT NULL,
          hour_to INTEGER,
          substitute TEXT NOT NULL,
          sub_date TEXT NOT NULL,
          note TEXT DEFAULT ''
        );
        CREATE TABLE IF NOT EXISTS change_log (
          id SERIAL PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id),
          action TEXT NOT NULL,
          details JSONB,
          created_at TIMESTAMPTZ DEFAULT NOW()
        );
        CREATE TABLE IF NOT EXISTS share_tokens (
          id SERIAL PRIMARY KEY,
          user_id INTEGER UNIQUE NOT NULL REFERENCES users(id),
          token TEXT UNIQUE NOT NULL,
          created_at TIMESTAMPTZ DEFAULT NOW()
        );
      `);

      const migrations = [
        `ALTER TABLE substitutions ADD COLUMN IF NOT EXISTS hour_to INTEGER`,
        `ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS avatar_color TEXT DEFAULT '#2563eb'`,
        `ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS hidden_hours TEXT DEFAULT '[]'`,
        `ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS bell_schedule TEXT DEFAULT '[]'`,
        `ALTER TABLE slots ADD COLUMN IF NOT EXISTS slot_type TEXT DEFAULT 'subject'`,
        `ALTER TABLE slots ADD COLUMN IF NOT EXISTS room TEXT DEFAULT ''`,
        `UPDATE substitutions SET hour_to = hour WHERE hour_to IS NULL`,
        `ALTER TABLE notes ADD COLUMN IF NOT EXISTS kind TEXT DEFAULT 'note'`,
        `ALTER TABLE notes ADD COLUMN IF NOT EXISTS done BOOLEAN DEFAULT FALSE`,
        `ALTER TABLE notes ADD COLUMN IF NOT EXISTS subject TEXT`,
        `UPDATE notes SET kind='note' WHERE kind IS NULL`,
        `CREATE TABLE IF NOT EXISTS vacations (id SERIAL PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), name TEXT NOT NULL, start_date TEXT NOT NULL, end_date TEXT NOT NULL, color TEXT DEFAULT '#7c3aed', created_at TIMESTAMPTZ DEFAULT NOW())`,
        `CREATE TABLE IF NOT EXISTS materials (id SERIAL PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), subject TEXT NOT NULL, item TEXT NOT NULL, day TEXT, hour INTEGER, created_at TIMESTAMPTZ DEFAULT NOW())`,
        `CREATE TABLE IF NOT EXISTS packed_items (id SERIAL PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), material_id INTEGER NOT NULL REFERENCES materials(id) ON DELETE CASCADE, pack_date TEXT NOT NULL, packed BOOLEAN NOT NULL DEFAULT TRUE, UNIQUE(user_id, material_id, pack_date))`,
        `CREATE TABLE IF NOT EXISTS grades (id SERIAL PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), subject TEXT NOT NULL, value NUMERIC(4,2) NOT NULL, weight NUMERIC(4,2) NOT NULL DEFAULT 1, kind TEXT NOT NULL DEFAULT 'scritto', grade_date TEXT NOT NULL, period INTEGER NOT NULL DEFAULT 1, note TEXT DEFAULT '', created_at TIMESTAMPTZ DEFAULT NOW())`,
        `CREATE TABLE IF NOT EXISTS absences (id SERIAL PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), kind TEXT NOT NULL DEFAULT 'absence', absence_date TEXT NOT NULL, hours INTEGER NOT NULL DEFAULT 1, subject TEXT DEFAULT '', justified BOOLEAN NOT NULL DEFAULT FALSE, note TEXT DEFAULT '', created_at TIMESTAMPTZ DEFAULT NOW())`,
        `ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS max_absences INTEGER DEFAULT 50`,
        `CREATE TABLE IF NOT EXISTS ai_chats (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), title TEXT NOT NULL, messages TEXT NOT NULL DEFAULT '[]', updated_at TIMESTAMPTZ DEFAULT NOW(), created_at TIMESTAMPTZ DEFAULT NOW())`,
        `CREATE TABLE IF NOT EXISTS attachments (id SERIAL PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE, filename TEXT NOT NULL, mime_type TEXT NOT NULL, size_bytes INTEGER NOT NULL, storage_key TEXT NOT NULL UNIQUE, created_at TIMESTAMPTZ DEFAULT NOW())`,
        `ALTER TABLE users ADD COLUMN IF NOT EXISTS google_sub TEXT`,
        `CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_sub ON users(google_sub) WHERE google_sub IS NOT NULL`,
        `CREATE INDEX IF NOT EXISTS idx_slots_user ON slots(user_id)`,
        `CREATE INDEX IF NOT EXISTS idx_notes_user ON notes(user_id)`,
        `CREATE INDEX IF NOT EXISTS idx_subs_user ON substitutions(user_id)`,
        `CREATE INDEX IF NOT EXISTS idx_vacations_user ON vacations(user_id)`,
        `CREATE INDEX IF NOT EXISTS idx_materials_user ON materials(user_id)`,
        `CREATE INDEX IF NOT EXISTS idx_packed_user ON packed_items(user_id)`,
        `CREATE INDEX IF NOT EXISTS idx_grades_user ON grades(user_id)`,
        `CREATE INDEX IF NOT EXISTS idx_absences_user ON absences(user_id)`,
        `CREATE INDEX IF NOT EXISTS idx_ai_chats_user ON ai_chats(user_id)`,
        `CREATE INDEX IF NOT EXISTS idx_attachments_user ON attachments(user_id)`,
        `CREATE INDEX IF NOT EXISTS idx_attachments_note ON attachments(note_id)`,
      ];
      await Promise.all(migrations.map(m => client.query(m).catch(() => {})));

      await Promise.all(
        ['users', 'user_settings', 'slots', 'notes', 'substitutions', 'change_log', 'share_tokens', 'vacations', 'materials', 'packed_items', 'grades', 'absences', 'ai_chats', 'attachments']
          .map(t => client.query(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`).catch(() => {}))
      );

      console.log('✅ Database inizializzato');
    } finally {
      client.release();
    }
  } catch (err) {
    console.warn('⚠️  Connessione PostgreSQL fallita — attivo database in memoria:', err.message);
    usingMock = true;
  }
}

module.exports = { pool, initDB, createMockDb, runWithRequestPool };