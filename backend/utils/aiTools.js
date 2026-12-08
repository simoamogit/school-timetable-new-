const { pool } = require('../db/database');
const { fetchTimetableBundle, todayIsoRome } = require('./timetableData');
const { normalizeGradeValue, computeWeightedAverage, neededGradeForTarget } = require('./gradeMath');

const VALID_DAYS = ['Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì', 'Sabato', 'Domenica'];
const SUBJECT_PALETTE = [
  '#2563eb', '#059669', '#d97706', '#dc2626',
  '#7c3aed', '#0891b2', '#db2777', '#65a30d',
];

function normalizeText(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

function resolveDayName(raw) {
  const norm = normalizeText(raw);
  if (!norm) return null;
  for (const d of VALID_DAYS) {
    if (normalizeText(d) === norm || normalizeText(d).startsWith(norm.slice(0, 3))) {
      return d;
    }
  }
  return null;
}

function dayNameFromIso(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ''))) return null;
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const map = ['Domenica', 'Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì', 'Sabato'];
  return map[dt.getUTCDay()] || null;
}

function nextDateForDay(dayName, baseIso = todayIsoRome()) {
  const targetIdx = ['Domenica', 'Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì', 'Sabato'].indexOf(dayName);
  if (targetIdx < 0) return baseIso;
  const [y, m, d] = baseIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const curIdx = dt.getUTCDay();
  const delta = (targetIdx - curIdx + 7) % 7 || 7;
  dt.setUTCDate(dt.getUTCDate() + delta);
  return dt.toISOString().slice(0, 10);
}

function upcomingCalendarList(daysCount = 14, baseIso = todayIsoRome()) {
  const [y, m, d] = baseIso.split('-').map(Number);
  const out = [];
  for (let i = 0; i < daysCount; i++) {
    const dt = new Date(Date.UTC(y, m - 1, d + i));
    const iso = dt.toISOString().slice(0, 10);
    out.push(`${iso} = ${dayNameFromIso(iso)}${i === 0 ? ' (oggi)' : i === 1 ? ' (domani)' : ''}`);
  }
  return out;
}

function buildStudentContextSummary(bundle) {
  const today = todayIsoRome();
  const todayDay = dayNameFromIso(today);
  const schoolDays = bundle.settings?.schoolDays || [];
  const slots = bundle.slots || [];
  const grades = bundle.grades || [];
  const notes = bundle.notes || [];
  const subs = bundle.substitutions || [];
  const mats = bundle.materials || [];

  const bySubject = new Map();
  for (const g of grades) {
    const k = normalizeText(g.subject);
    if (!bySubject.has(k)) bySubject.set(k, { name: g.subject, items: [] });
    bySubject.get(k).items.push(g);
  }
  const gradeSummaries = [...bySubject.values()].map(entry => {
    const avg = computeWeightedAverage(entry.items);
    const need6 = neededGradeForTarget({ grades: entry.items, target: 6, nextWeight: 1 });
    return {
      subject: entry.name,
      average: avg.average !== null ? Number(avg.average.toFixed(2)) : null,
      count: avg.count,
      neededFor6: need6.neededGrade,
      grades: entry.items.map(i => ({
        value: i.value,
        weight: i.weight,
        kind: i.kind,
        date: i.grade_date,
        period: i.period,
        note: i.note,
      })),
    };
  });

  const overall = computeWeightedAverage(grades);

  return {
    todayIso: today,
    todayDay,
    next14Days: upcomingCalendarList(14, today),
    schoolDays,
    hoursPerDay: bundle.settings?.hoursPerDay || 6,
    timetableSlots: slots
      .filter(s => s.slot_type === 'free' || s.subject)
      .map(s => ({
        day: s.day,
        hour: s.hour,
        subject: s.slot_type === 'free' ? 'ORA LIBERA' : s.subject,
        room: s.room || '',
      })),
    activeTasksAndNotes: notes.slice(0, 40).map(n => ({
      id: n.id,
      kind: n.kind || 'note',
      subject: n.subject || '',
      content: n.content,
      date: n.note_date || null,
      day: n.day,
      hour: n.hour,
      done: !!n.done,
    })),
    substitutions: subs.slice(0, 20),
    materials: mats.map(m => ({ subject: m.subject, item: m.item, day: m.day, hour: m.hour })),
    overallGradeAverage: overall.average !== null ? Number(overall.average.toFixed(2)) : null,
    gradesBySubject: gradeSummaries,
  };
}

function buildSystemInstruction(bundle) {
  const ctx = buildStudentContextSummary(bundle);
  return [
    "Sei l'assistente scolastico personale integrato nell'app Orario Scolastico.",
    'Rispondi sempre in italiano chiaro, conciso e amichevole.',
    'Puoi sia rispondere a domande su orario, aule, compiti, verifiche, zaino, supplenze e voti, sia eseguire azioni reali tramite i tool disponibili.',
    'Quando l’utente chiede di aggiungere un compito, verifica, nota, voto, supplenza, materia/ora/aula o materiale nello zaino, CHIAMA SUBITO il tool appropriato senza inventare conferme false.',
    'Quando l’utente chiede calcoli su voti o medie (es. "quanto mi serve per arrivare a 6 in matematica?"), usa sempre il tool calculate_needed_grade oppure i dati esatti nel contesto.',
    'Per le date usa sempre il formato YYYY-MM-DD coerente con next14Days.',
    '',
    'CONTESTO ATTUALE DELLO STUDENTE (JSON):',
    JSON.stringify(ctx),
  ].join('\n');
}

function getToolSpecs() {
  return [
    {
      name: 'add_task',
      description: 'Aggiunge un compito (homework), una verifica (test) o una nota (note) all’agenda dello studente.',
      parameters: {
        type: 'OBJECT',
        properties: {
          kind: { type: 'STRING', description: "Tipo: 'homework' (compito), 'test' (verifica), o 'note' (nota)." },
          content: { type: 'STRING', description: 'Descrizione breve del compito, verifica o nota.' },
          subject: { type: 'STRING', description: 'Nome materia associata (es. Matematica, Storia).' },
          note_date: { type: 'STRING', description: 'Data di consegna o verifica in formato YYYY-MM-DD.' },
          day: { type: 'STRING', description: 'Giorno settimana italiano (es. Lunedì, Venerdì).' },
          hour: { type: 'INTEGER', description: 'Numero ora di lezione (1-10).' },
        },
        required: ['kind', 'content'],
      },
    },
    {
      name: 'add_grade',
      description: 'Registra un nuovo voto scolastico per una materia.',
      parameters: {
        type: 'OBJECT',
        properties: {
          subject: { type: 'STRING', description: 'Nome della materia (es. Matematica).' },
          value: { type: 'NUMBER', description: 'Valore numerico del voto da 0 a 10.5 (es. 6.5, 7.25).' },
          weight: { type: 'NUMBER', description: 'Peso del voto (default 1).' },
          kind: { type: 'STRING', description: "Tipo prova: 'scritto', 'orale' o 'pratico'." },
          grade_date: { type: 'STRING', description: 'Data del voto in formato YYYY-MM-DD (default oggi).' },
          period: { type: 'INTEGER', description: 'Periodo scolastico: 1 o 2 (default 1).' },
          note: { type: 'STRING', description: 'Nota opzionale sul voto.' },
        },
        required: ['subject', 'value'],
      },
    },
    {
      name: 'add_substitution',
      description: 'Aggiunge una supplenza o variazione di docente/uscita per una data e ora.',
      parameters: {
        type: 'OBJECT',
        properties: {
          substitute: { type: 'STRING', description: 'Nome supplente o descrizione variazione (es. Prof. Rossi / Uscita anticipata).' },
          sub_date: { type: 'STRING', description: 'Data in formato YYYY-MM-DD.' },
          hour: { type: 'INTEGER', description: 'Ora iniziale (1-10).' },
          hour_to: { type: 'INTEGER', description: 'Ora finale opzionale (default uguale a hour).' },
          note: { type: 'STRING', description: 'Nota opzionale.' },
        },
        required: ['substitute', 'sub_date', 'hour'],
      },
    },
    {
      name: 'upsert_slot',
      description: 'Aggiunge o aggiorna una materia, ora libera o aula in un giorno e ora dell’orario settimanale.',
      parameters: {
        type: 'OBJECT',
        properties: {
          day: { type: 'STRING', description: 'Giorno settimana italiano (es. Lunedì, Martedì).' },
          hour: { type: 'INTEGER', description: 'Numero ora (1-10).' },
          subject: { type: 'STRING', description: 'Nome materia (vuoto se ora libera).' },
          room: { type: 'STRING', description: 'Aula o laboratorio (es. Aula 2B, Lab. Chimica).' },
          slot_type: { type: 'STRING', description: "'subject' o 'free' (default 'subject')." },
        },
        required: ['day', 'hour'],
      },
    },
    {
      name: 'add_material',
      description: 'Aggiunge un oggetto/libro/materiale nello Zaino per una materia.',
      parameters: {
        type: 'OBJECT',
        properties: {
          subject: { type: 'STRING', description: 'Materia a cui associare il materiale.' },
          item: { type: 'STRING', description: 'Nome del materiale (es. Calcolatrice, Libro di algebra).' },
          day: { type: 'STRING', description: 'Giorno opzionale se vale solo in un giorno specifico.' },
          hour: { type: 'INTEGER', description: 'Ora opzionale se vale solo in una ora specifica.' },
        },
        required: ['subject', 'item'],
      },
    },
    {
      name: 'calculate_needed_grade',
      description: 'Calcola esattamente il voto necessario nella prossima verifica/interrogazione per raggiungere una media target in una materia.',
      parameters: {
        type: 'OBJECT',
        properties: {
          subject: { type: 'STRING', description: 'Nome della materia.' },
          target_average: { type: 'NUMBER', description: 'Media obiettivo da raggiungere (default 6).' },
          period: { type: 'INTEGER', description: '0 per tutti i periodi, 1 per primo periodo, 2 per secondo periodo (default 0).' },
          next_weight: { type: 'NUMBER', description: 'Peso della prossima prova (default 1).' },
        },
        required: ['subject'],
      },
    },
  ];
}

function findMatchingSubjectName(bundle, rawSubject) {
  const norm = normalizeText(rawSubject);
  if (!norm) return String(rawSubject || '').trim();
  for (const s of bundle.slots || []) {
    if (s.subject && normalizeText(s.subject) === norm) return s.subject;
  }
  for (const g of bundle.grades || []) {
    if (g.subject && normalizeText(g.subject) === norm) return g.subject;
  }
  return String(rawSubject || '').trim();
}

function findSubjectColor(bundle, subject) {
  const norm = normalizeText(subject);
  const existing = (bundle.slots || []).find(s => s.subject && normalizeText(s.subject) === norm && s.color);
  if (existing) return existing.color;
  const used = new Set((bundle.slots || []).map(s => s.color).filter(Boolean));
  const unused = SUBJECT_PALETTE.find(c => !used.has(c));
  return unused || SUBJECT_PALETTE[Math.abs(norm.length) % SUBJECT_PALETTE.length];
}

async function executeToolCall(userId, name, args = {}) {
  const bundle = await fetchTimetableBundle(userId, { runCleanupInBackground: false });
  const schoolDays = bundle.settings?.schoolDays?.length ? bundle.settings.schoolDays : ['Lunedì'];

  if (name === 'add_task') {
    const kind = ['homework', 'test', 'note'].includes(args.kind) ? args.kind : 'homework';
    const content = String(args.content || '').trim();
    if (!content) return { ok: false, mutated: false, error: 'Contenuto mancante' };

    const subject = args.subject ? findMatchingSubjectName(bundle, args.subject) : null;
    let noteDate = args.note_date && /^\d{4}-\d{2}-\d{2}$/.test(args.note_date) ? args.note_date : null;
    let day = resolveDayName(args.day) || (noteDate ? dayNameFromIso(noteDate) : null);

    if (!day && subject) {
      const slotMatch = (bundle.slots || []).find(
        s => s.slot_type !== 'free' && normalizeText(s.subject) === normalizeText(subject)
      );
      day = slotMatch?.day || schoolDays[0];
    }
    if (!day) day = schoolDays[0];
    if (!noteDate && kind !== 'note') {
      noteDate = nextDateForDay(day);
    }

    let hour = Number.isInteger(Number(args.hour)) && Number(args.hour) >= 1 ? Number(args.hour) : null;
    if (!hour && subject) {
      const daySlot = (bundle.slots || []).find(
        s => s.day === day && s.slot_type !== 'free' && normalizeText(s.subject) === normalizeText(subject)
      );
      hour = daySlot?.hour || 1;
    }
    if (!hour) hour = 1;

    const r = await pool.query(
      'INSERT INTO notes (user_id, day, hour, content, note_date, kind, done, subject) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id',
      [userId, day, hour, content, noteDate, kind, false, subject]
    );
    const kindLabel = kind === 'test' ? 'Verifica' : kind === 'homework' ? 'Compito' : 'Nota';
    return {
      ok: true,
      mutated: true,
      id: r.rows[0]?.id,
      summary: `${kindLabel} aggiunta: "${content}" (${subject || day}${noteDate ? ` · ${noteDate}` : ''})`,
    };
  }

  if (name === 'add_grade') {
    const subject = findMatchingSubjectName(bundle, args.subject);
    const value = normalizeGradeValue(args.value);
    if (!subject || value === null) {
      return { ok: false, mutated: false, error: 'Materia o voto non valido (0–10)' };
    }
    const weight = Number(args.weight) > 0 && Number(args.weight) <= 10 ? Number(args.weight) : 1;
    const kind = ['scritto', 'orale', 'pratico'].includes(args.kind) ? args.kind : 'scritto';
    const gradeDate = args.grade_date && /^\d{4}-\d{2}-\d{2}$/.test(args.grade_date)
      ? args.grade_date
      : todayIsoRome();
    const period = Number(args.period) === 2 ? 2 : 1;
    const note = String(args.note || '').trim().slice(0, 120);

    const r = await pool.query(
      'INSERT INTO grades (user_id, subject, value, weight, kind, grade_date, period, note) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *',
      [userId, subject, value, weight, kind, gradeDate, period, note]
    );
    return {
      ok: true,
      mutated: true,
      id: r.rows[0]?.id,
      summary: `Voto ${value} in ${subject} registrato (${kind}, ${gradeDate})`,
    };
  }

  if (name === 'add_substitution') {
    const substitute = String(args.substitute || '').trim();
    const subDate = args.sub_date && /^\d{4}-\d{2}-\d{2}$/.test(args.sub_date) ? args.sub_date : todayIsoRome();
    const hour = Math.max(1, Math.min(10, Number(args.hour) || 1));
    const hourTo = Math.max(hour, Math.min(10, Number(args.hour_to) || hour));
    const day = dayNameFromIso(subDate) || schoolDays[0];
    const note = String(args.note || '').trim();
    if (!substitute) return { ok: false, mutated: false, error: 'Supplente mancante' };

    const r = await pool.query(
      'INSERT INTO substitutions (user_id, day, hour, hour_to, substitute, sub_date, note) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id',
      [userId, day, hour, hourTo, substitute, subDate, note]
    );
    return {
      ok: true,
      mutated: true,
      id: r.rows[0]?.id,
      summary: `Supplenza aggiunta: ${substitute} (${day} ${subDate}, ora ${hour}${hourTo > hour ? `-${hourTo}` : ''})`,
    };
  }

  if (name === 'upsert_slot') {
    const day = resolveDayName(args.day);
    const hour = Number(args.hour);
    const slotType = args.slot_type === 'free' ? 'free' : 'subject';
    const subject = slotType === 'free' ? '' : findMatchingSubjectName(bundle, args.subject);
    const room = slotType === 'free' ? '' : String(args.room || '').trim().slice(0, 60);
    if (!day || !Number.isInteger(hour) || hour < 1 || hour > 10) {
      return { ok: false, mutated: false, error: 'Giorno o ora non validi' };
    }
    if (slotType === 'subject' && !subject) {
      return { ok: false, mutated: false, error: 'Specifica il nome della materia' };
    }
    const color = slotType === 'free' ? '#64748b' : findSubjectColor(bundle, subject);
    await pool.query(
      `INSERT INTO slots (user_id, day, hour, subject, color, slot_type, room) VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (user_id, day, hour) DO UPDATE SET subject=EXCLUDED.subject, color=EXCLUDED.color, slot_type=EXCLUDED.slot_type, room=EXCLUDED.room`,
      [userId, day, hour, subject, color, slotType, room]
    );
    return {
      ok: true,
      mutated: true,
      summary: slotType === 'free'
        ? `Ora libera impostata: ${day} ${hour}ª ora`
        : `Orario aggiornato: ${subject}${room ? ` (${room})` : ''} · ${day} ${hour}ª ora`,
    };
  }

  if (name === 'add_material') {
    const subject = findMatchingSubjectName(bundle, args.subject);
    const item = String(args.item || '').trim();
    const day = args.day ? resolveDayName(args.day) : null;
    const hour = args.hour ? Number(args.hour) : null;
    if (!subject || !item) return { ok: false, mutated: false, error: 'Materia o materiale mancante' };
    const r = await pool.query(
      'INSERT INTO materials (user_id, subject, item, day, hour) VALUES ($1,$2,$3,$4,$5) RETURNING id',
      [userId, subject, item, day, hour]
    );
    return {
      ok: true,
      mutated: true,
      id: r.rows[0]?.id,
      summary: `Materiale aggiunto allo zaino: ${item} (${subject})`,
    };
  }

  if (name === 'calculate_needed_grade') {
    const normSubj = normalizeText(args.subject);
    const period = Number(args.period) === 1 || Number(args.period) === 2 ? Number(args.period) : 0;
    const target = Number(args.target_average) || 6;
    const nextWeight = Number(args.next_weight) > 0 ? Number(args.next_weight) : 1;
    const matching = (bundle.grades || []).filter(g => {
      if (normalizeText(g.subject) !== normSubj) return false;
      if (period && Number(g.period || 1) !== period) return false;
      return true;
    });
    const calc = neededGradeForTarget({ grades: matching, target, nextWeight });
    return {
      ok: true,
      mutated: false,
      subject: findMatchingSubjectName(bundle, args.subject),
      ...calc,
    };
  }

  return { ok: false, mutated: false, error: `Tool sconosciuto: ${name}` };
}

module.exports = {
  buildStudentContextSummary,
  buildSystemInstruction,
  getToolSpecs,
  executeToolCall,
  resolveDayName,
  nextDateForDay,
};
