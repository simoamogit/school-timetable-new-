const crypto = require('crypto');
const { pool } = require('../db/database');
const { fetchTimetableBundle, todayIsoRome, parseBellSchedule } = require('./timetableData');
const { normalizeGradeValue, computeWeightedAverage, neededGradeForTarget } = require('./gradeMath');

const VALID_DAYS = ['Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì', 'Sabato', 'Domenica'];
const SUBJECT_PALETTE = [
  '#2563eb', '#059669', '#d97706', '#dc2626',
  '#7c3aed', '#0891b2', '#db2777', '#65a30d',
];
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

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

function buildStudentContextSummary(bundle) {
  const today = todayIsoRome();
  const todayDay = dayNameFromIso(today);
  const schoolDays = bundle.settings?.schoolDays || [];
  const slots = bundle.slots || [];
  const grades = bundle.grades || [];
  const notes = bundle.notes || [];
  const subs = bundle.substitutions || [];
  const mats = bundle.materials || [];
  const vacations = bundle.vacations || [];
  const packedItems = bundle.packedItems || [];
  const absences = bundle.absences || [];
  const maxAbsences = Number(bundle.settings?.maxAbsences || 50);

  let totalAbsenceDays = 0;
  let totalAbsenceHours = 0;
  let lateCount = 0;
  let earlyExitCount = 0;
  let unjustifiedCount = 0;
  for (const a of absences) {
    const k = a.kind || 'absence';
    if (k === 'late') lateCount += 1;
    else if (k === 'early_exit') earlyExitCount += 1;
    else {
      totalAbsenceDays += 1;
      totalAbsenceHours += Number(a.hours ?? 1);
    }
    if (!a.justified) unjustifiedCount += 1;
  }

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
        id: i.id,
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
    settings: {
      schoolDays,
      hoursPerDay: bundle.settings?.hoursPerDay || 6,
      hiddenHours: bundle.settings?.hiddenHours || [],
      locked: Boolean(bundle.settings?.locked),
      theme: bundle.settings?.theme || 'dark',
      avatarColor: bundle.settings?.avatarColor || '#2563eb',
      bellSchedule: bundle.settings?.bellSchedule || { default: [], byDay: {} },
      maxAbsences,
      shareToken: bundle.shareToken || null,
    },
    timetableSlots: slots
      .filter(s => s.slot_type === 'free' || s.subject)
      .map(s => ({
        day: s.day,
        hour: s.hour,
        slot_type: s.slot_type || 'subject',
        subject: s.slot_type === 'free' ? 'ORA LIBERA' : s.subject,
        room: s.room || '',
      })),
    activeTasksAndNotes: notes.slice(0, 100).map(n => ({
      id: n.id,
      kind: n.kind || 'note',
      subject: n.subject || '',
      content: n.content,
      date: n.note_date || null,
      day: n.day,
      hour: n.hour,
      done: !!n.done,
    })),
    substitutions: subs.slice(0, 40).map(s => ({
      id: s.id,
      day: s.day,
      hour: s.hour,
      hour_to: s.hour_to || s.hour,
      substitute: s.substitute,
      sub_date: s.sub_date,
      note: s.note || '',
    })),
    vacations: vacations.map(v => ({
      id: v.id,
      name: v.name,
      start_date: v.start_date,
      end_date: v.end_date,
      color: v.color || '#7c3aed',
    })),
    materials: mats.map(m => ({
      id: m.id,
      subject: m.subject,
      item: m.item,
      day: m.day,
      hour: m.hour,
    })),
    packedItems: packedItems.slice(-60),
    absencesSummary: {
      totalAbsenceDays,
      totalAbsenceHours,
      lateCount,
      earlyExitCount,
      unjustifiedCount,
      maxAbsences,
      remainingDays: Math.max(0, maxAbsences - totalAbsenceDays),
    },
    absences: absences.slice(0, 100).map(a => ({
      id: a.id,
      kind: a.kind || 'absence',
      absence_date: a.absence_date,
      hours: Number(a.hours ?? 1),
      subject: a.subject || '',
      justified: Boolean(a.justified),
      note: a.note || '',
    })),
    overallGradeAverage: overall.average !== null ? Number(overall.average.toFixed(2)) : null,
    gradesBySubject: gradeSummaries,
  };
}

function buildSystemInstruction(bundle) {
  const ctx = buildStudentContextSummary(bundle);
  return [
    "Sei l'assistente scolastico personale integrato nell'app Orario Scolastico.",
    'Rispondi sempre in italiano chiaro, conciso e amichevole (puoi usare Markdown pulito).',
    'Puoi gestire TUTTO all’interno della piattaforma: leggere, aggiungere, modificare, completare, scambiare ed eliminare compiti, verifiche, note, voti, assenze/ritardi/uscite anticipate, lezioni/aule/ore libere dell’orario, supplenze, materiali dello zaino (e spunta zaino), vacanze, orari della campanella, giorni/ore, tema, blocco orario e link di condivisione.',
    'Quando l’utente allega una foto o uno screenshot (es. orario scolastico stampato, lavagna, diario o registro voti), analizza con attenzione tutte le righe/celle leggibili e chiama subito i tool necessari anche in blocco (es. più chiamate upsert_slot, add_task, add_grade) per compilare o aggiornare direttamente i dati.',
    'Quando l’utente chiede una modifica o eliminazione, usa sempre gli ID esatti presenti in CONTESTO ATTUALE DELLO STUDENTE (es. task_id, grade_id, absence_id, substitution_id, material_id, vacation_id) o giorno+ora per gli slot dell’orario, e CHIAMA SUBITO i tool appropriati senza inventare conferme false.',
    'Se ci sono più elementi molto simili e non è chiaro quale modificare o eliminare, chiedi una breve conferma indicando gli elementi trovati.',
    'Quando l’utente chiede calcoli su voti o medie (es. "quanto mi serve per arrivare a 6 in matematica?"), usa sempre calculate_needed_grade oppure i dati esatti nel contesto.',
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
      name: 'update_task',
      description: 'Modifica un compito, verifica o nota esistente (contenuto, data, tipo, materia, giorno, ora o stato completato).',
      parameters: {
        type: 'OBJECT',
        properties: {
          task_id: { type: 'INTEGER', description: 'ID numerico del compito/verifica/nota dal contesto.' },
          content: { type: 'STRING', description: 'Nuova descrizione.' },
          kind: { type: 'STRING', description: "Nuovo tipo: 'homework', 'test' o 'note'." },
          subject: { type: 'STRING', description: 'Nuova materia associata.' },
          note_date: { type: 'STRING', description: 'Nuova data YYYY-MM-DD.' },
          clear_date: { type: 'BOOLEAN', description: 'Imposta true per rimuovere la data.' },
          day: { type: 'STRING', description: 'Nuovo giorno settimana italiano.' },
          hour: { type: 'INTEGER', description: 'Nuova ora di lezione (1-10).' },
          done: { type: 'BOOLEAN', description: 'Imposta true se completato, false altrimenti.' },
        },
        required: ['task_id'],
      },
    },
    {
      name: 'toggle_task_done',
      description: 'Segna un compito o verifica come completato o da fare.',
      parameters: {
        type: 'OBJECT',
        properties: {
          task_id: { type: 'INTEGER', description: 'ID numerico del compito o verifica.' },
          done: { type: 'BOOLEAN', description: 'true = completato, false = da fare.' },
        },
        required: ['task_id', 'done'],
      },
    },
    {
      name: 'delete_task',
      description: 'Elimina definitivamente un compito, verifica o nota.',
      parameters: {
        type: 'OBJECT',
        properties: {
          task_id: { type: 'INTEGER', description: 'ID numerico del compito/verifica/nota da eliminare.' },
        },
        required: ['task_id'],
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
      name: 'update_grade',
      description: 'Modifica un voto esistente (valore, materia, peso, tipo, data, periodo o nota).',
      parameters: {
        type: 'OBJECT',
        properties: {
          grade_id: { type: 'INTEGER', description: 'ID numerico del voto dal contesto.' },
          subject: { type: 'STRING', description: 'Materia aggiornata.' },
          value: { type: 'NUMBER', description: 'Nuovo voto (0–10.5).' },
          weight: { type: 'NUMBER', description: 'Nuovo peso (>0).' },
          kind: { type: 'STRING', description: "'scritto', 'orale' o 'pratico'." },
          grade_date: { type: 'STRING', description: 'Nuova data YYYY-MM-DD.' },
          period: { type: 'INTEGER', description: '1 o 2.' },
          note: { type: 'STRING', description: 'Nota aggiornata.' },
        },
        required: ['grade_id'],
      },
    },
    {
      name: 'delete_grade',
      description: 'Elimina un voto registrato.',
      parameters: {
        type: 'OBJECT',
        properties: {
          grade_id: { type: 'INTEGER', description: 'ID numerico del voto da eliminare.' },
        },
        required: ['grade_id'],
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
      name: 'update_substitution',
      description: 'Modifica una supplenza esistente.',
      parameters: {
        type: 'OBJECT',
        properties: {
          substitution_id: { type: 'INTEGER', description: 'ID numerico della supplenza dal contesto.' },
          substitute: { type: 'STRING', description: 'Nuovo supplente o variazione.' },
          sub_date: { type: 'STRING', description: 'Nuova data YYYY-MM-DD.' },
          hour: { type: 'INTEGER', description: 'Nuova ora iniziale (1-10).' },
          hour_to: { type: 'INTEGER', description: 'Nuova ora finale (1-10).' },
          note: { type: 'STRING', description: 'Nuova nota.' },
        },
        required: ['substitution_id'],
      },
    },
    {
      name: 'delete_substitution',
      description: 'Elimina una supplenza registrata.',
      parameters: {
        type: 'OBJECT',
        properties: {
          substitution_id: { type: 'INTEGER', description: 'ID numerico della supplenza da eliminare.' },
        },
        required: ['substitution_id'],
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
          color: { type: 'STRING', description: 'Colore esadecimale opzionale (es. #2563eb).' },
        },
        required: ['day', 'hour'],
      },
    },
    {
      name: 'delete_slot',
      description: 'Svuota/elimina una cella dell’orario settimanale per un giorno e ora specifici.',
      parameters: {
        type: 'OBJECT',
        properties: {
          day: { type: 'STRING', description: 'Giorno settimana italiano (es. Lunedì).' },
          hour: { type: 'INTEGER', description: 'Numero ora (1-10).' },
        },
        required: ['day', 'hour'],
      },
    },
    {
      name: 'swap_slots',
      description: 'Scambia o sposta due celle dell’orario settimanale.',
      parameters: {
        type: 'OBJECT',
        properties: {
          from_day: { type: 'STRING', description: 'Giorno sorgente.' },
          from_hour: { type: 'INTEGER', description: 'Ora sorgente (1-10).' },
          to_day: { type: 'STRING', description: 'Giorno destinazione.' },
          to_hour: { type: 'INTEGER', description: 'Ora destinazione (1-10).' },
        },
        required: ['from_day', 'from_hour', 'to_day', 'to_hour'],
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
      name: 'update_material',
      description: 'Modifica un materiale esistente nello Zaino.',
      parameters: {
        type: 'OBJECT',
        properties: {
          material_id: { type: 'INTEGER', description: 'ID numerico del materiale dal contesto.' },
          subject: { type: 'STRING', description: 'Materia aggiornata.' },
          item: { type: 'STRING', description: 'Nome oggetto aggiornato.' },
          day: { type: 'STRING', description: 'Giorno specifico opzionale.' },
          hour: { type: 'INTEGER', description: 'Ora specifica opzionale (1-10).' },
          clear_slot_scope: { type: 'BOOLEAN', description: 'Imposta true per renderlo valido per tutta la materia.' },
        },
        required: ['material_id'],
      },
    },
    {
      name: 'delete_material',
      description: 'Elimina un materiale dallo Zaino.',
      parameters: {
        type: 'OBJECT',
        properties: {
          material_id: { type: 'INTEGER', description: 'ID numerico del materiale da eliminare.' },
        },
        required: ['material_id'],
      },
    },
    {
      name: 'set_material_packed',
      description: 'Spunta o deseleziona un materiale nello Zaino per una certa data (default oggi).',
      parameters: {
        type: 'OBJECT',
        properties: {
          material_id: { type: 'INTEGER', description: 'ID numerico del materiale.' },
          packed: { type: 'BOOLEAN', description: 'true = messo nello zaino, false = da preparare.' },
          pack_date: { type: 'STRING', description: 'Data YYYY-MM-DD (default oggi).' },
        },
        required: ['material_id', 'packed'],
      },
    },
    {
      name: 'add_vacation',
      description: 'Aggiunge una vacanza, festa o periodo di chiusura scolastica.',
      parameters: {
        type: 'OBJECT',
        properties: {
          name: { type: 'STRING', description: 'Nome vacanza o festività (es. Vacanze di Pasqua).' },
          start_date: { type: 'STRING', description: 'Data inizio YYYY-MM-DD.' },
          end_date: { type: 'STRING', description: 'Data fine YYYY-MM-DD.' },
          color: { type: 'STRING', description: 'Colore esadecimale opzionale (default #7c3aed).' },
        },
        required: ['name', 'start_date', 'end_date'],
      },
    },
    {
      name: 'update_vacation',
      description: 'Modifica una vacanza esistente.',
      parameters: {
        type: 'OBJECT',
        properties: {
          vacation_id: { type: 'INTEGER', description: 'ID numerico della vacanza dal contesto.' },
          name: { type: 'STRING', description: 'Nuovo nome.' },
          start_date: { type: 'STRING', description: 'Nuova data inizio YYYY-MM-DD.' },
          end_date: { type: 'STRING', description: 'Nuova data fine YYYY-MM-DD.' },
          color: { type: 'STRING', description: 'Nuovo colore esadecimale.' },
        },
        required: ['vacation_id'],
      },
    },
    {
      name: 'delete_vacation',
      description: 'Elimina una vacanza o festa.',
      parameters: {
        type: 'OBJECT',
        properties: {
          vacation_id: { type: 'INTEGER', description: 'ID numerico della vacanza da eliminare.' },
        },
        required: ['vacation_id'],
      },
    },
    {
      name: 'update_bell_schedule',
      description: 'Imposta o modifica gli orari della campanella (default per tutta la settimana oppure per un singolo giorno).',
      parameters: {
        type: 'OBJECT',
        properties: {
          day: { type: 'STRING', description: 'Giorno settimana opzionale se si vuole personalizzare un solo giorno.' },
          clear_day_override: { type: 'BOOLEAN', description: 'Imposta true con day per rimuovere la personalizzazione del giorno.' },
          entries: {
            type: 'ARRAY',
            description: 'Lista di fasce orarie { hour, start, end } in formato HH:MM.',
            items: {
              type: 'OBJECT',
              properties: {
                hour: { type: 'INTEGER', description: 'Numero ora (1-12).' },
                start: { type: 'STRING', description: 'Ora inizio HH:MM (es. 08:00).' },
                end: { type: 'STRING', description: 'Ora fine HH:MM (es. 08:50).' },
              },
              required: ['hour', 'start', 'end'],
            },
          },
        },
        required: [],
      },
    },
    {
      name: 'update_school_settings',
      description: 'Modifica le impostazioni dell’orario: giorni scolastici, numero ore al giorno, ore nascoste, blocco modifiche, tema (dark/light) o colore profilo.',
      parameters: {
        type: 'OBJECT',
        properties: {
          school_days: {
            type: 'ARRAY',
            description: 'Giorni scolastici (es. ["Lunedì","Martedì","Mercoledì","Giovedì","Venerdì"]).',
            items: { type: 'STRING', description: 'Nome giorno italiano.' },
          },
          hours_per_day: { type: 'INTEGER', description: 'Numero di ore giornaliere (1-10).' },
          hidden_hours: {
            type: 'ARRAY',
            description: 'Numeri delle ore da nascondere nella tabella (es. [7]).',
            items: { type: 'INTEGER', description: 'Numero ora.' },
          },
          locked: { type: 'BOOLEAN', description: 'true per bloccare le modifiche all’orario, false per sbloccare.' },
          theme: { type: 'STRING', description: "'dark' o 'light'." },
          avatar_color: { type: 'STRING', description: 'Colore esadecimale profilo (es. #2563eb).' },
        },
        required: [],
      },
    },
    {
      name: 'manage_share_link',
      description: 'Crea/recupera oppure revoca il link pubblico in sola lettura dell’orario.',
      parameters: {
        type: 'OBJECT',
        properties: {
          action: { type: 'STRING', description: "'create' per creare/mostrare il link pubblico, 'revoke' per revocarlo." },
        },
        required: ['action'],
      },
    },
    {
      name: 'add_absence',
      description: 'Registra una assenza, un ritardo o una uscita anticipata dello studente.',
      parameters: {
        type: 'OBJECT',
        properties: {
          kind: { type: 'STRING', description: "'absence' (assenza), 'late' (ritardo), 'early_exit' (uscita anticipata)." },
          absence_date: { type: 'STRING', description: 'Data in formato YYYY-MM-DD (default oggi).' },
          hours: { type: 'INTEGER', description: 'Numero di ore perse/coinvolte (1-12, default 1 per ritardo/uscita, 5-6 per giornata).' },
          subject: { type: 'STRING', description: 'Materia opzionale (es. prima ora saltata).' },
          justified: { type: 'BOOLEAN', description: 'true se già giustificata, false altrimenti.' },
          note: { type: 'STRING', description: 'Nota opzionale.' },
        },
        required: ['kind'],
      },
    },
    {
      name: 'update_absence',
      description: 'Modifica una assenza, un ritardo o una uscita anticipata esistente (es. segna come giustificata).',
      parameters: {
        type: 'OBJECT',
        properties: {
          absence_id: { type: 'INTEGER', description: 'ID numerico della voce dal contesto.' },
          kind: { type: 'STRING', description: "'absence', 'late' o 'early_exit'." },
          absence_date: { type: 'STRING', description: 'Nuova data YYYY-MM-DD.' },
          hours: { type: 'INTEGER', description: 'Ore aggiornate (1-12).' },
          subject: { type: 'STRING', description: 'Materia aggiornata.' },
          justified: { type: 'BOOLEAN', description: 'true se giustificata.' },
          note: { type: 'STRING', description: 'Nota aggiornata.' },
        },
        required: ['absence_id'],
      },
    },
    {
      name: 'delete_absence',
      description: 'Elimina una assenza, ritardo o uscita anticipata registrata.',
      parameters: {
        type: 'OBJECT',
        properties: {
          absence_id: { type: 'INTEGER', description: 'ID numerico della voce da eliminare.' },
        },
        required: ['absence_id'],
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

  // ── TASKS / NOTES ───────────────────────────────────────────────────────────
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

  if (name === 'update_task') {
    const taskId = Number(args.task_id);
    const existing = (bundle.notes || []).find(n => Number(n.id) === taskId);
    if (!existing) return { ok: false, mutated: false, error: 'Elemento non trovato' };

    const nextContent = args.content !== undefined ? String(args.content).trim() : existing.content;
    if (!nextContent) return { ok: false, mutated: false, error: 'Contenuto obbligatorio' };
    const nextKind = args.kind && ['homework', 'test', 'note'].includes(args.kind) ? args.kind : (existing.kind || 'note');
    const nextDate = args.clear_date
      ? null
      : args.note_date !== undefined
        ? (/^\d{4}-\d{2}-\d{2}$/.test(String(args.note_date || '')) ? args.note_date : null)
        : existing.note_date;
    const nextSubject = args.subject !== undefined
      ? (args.subject ? findMatchingSubjectName(bundle, args.subject) : null)
      : existing.subject;
    const nextDay = args.day !== undefined
      ? (resolveDayName(args.day) || existing.day)
      : (args.note_date && nextDate ? (dayNameFromIso(nextDate) || existing.day) : existing.day);
    const nextHour = args.hour !== undefined && Number.isInteger(Number(args.hour)) && Number(args.hour) >= 1
      ? Math.min(10, Number(args.hour))
      : existing.hour;

    await pool.query(
      `UPDATE notes
       SET content=$1,
           note_date=$2,
           kind=COALESCE($3, kind),
           day=COALESCE($4, day),
           hour=COALESCE($5, hour),
           subject=COALESCE($6, subject)
       WHERE id=$7 AND user_id=$8
       RETURNING *`,
      [nextContent, nextDate, nextKind, nextDay, nextHour, nextSubject, taskId, userId]
    );

    if (args.done !== undefined) {
      await pool.query(
        'UPDATE notes SET done=$1 WHERE id=$2 AND user_id=$3 RETURNING day, hour, kind, content',
        [Boolean(args.done), taskId, userId]
      );
    }

    return {
      ok: true,
      mutated: true,
      id: taskId,
      summary: `Elemento aggiornato: "${nextContent}" (${nextSubject || nextDay}${nextDate ? ` · ${nextDate}` : ''})`,
    };
  }

  if (name === 'toggle_task_done') {
    const taskId = Number(args.task_id);
    const existing = (bundle.notes || []).find(n => Number(n.id) === taskId);
    if (!existing) return { ok: false, mutated: false, error: 'Elemento non trovato' };
    const done = Boolean(args.done);
    await pool.query(
      'UPDATE notes SET done=$1 WHERE id=$2 AND user_id=$3 RETURNING day, hour, kind, content',
      [done, taskId, userId]
    );
    return {
      ok: true,
      mutated: true,
      id: taskId,
      summary: done ? `Completato: "${existing.content}"` : `Riaperto: "${existing.content}"`,
    };
  }

  if (name === 'delete_task') {
    const taskId = Number(args.task_id);
    const r = await pool.query('DELETE FROM notes WHERE id=$1 AND user_id=$2 RETURNING *', [taskId, userId]);
    if (!r.rows[0]) return { ok: false, mutated: false, error: 'Elemento non trovato' };
    return {
      ok: true,
      mutated: true,
      id: taskId,
      summary: `Eliminato: "${r.rows[0].content}"`,
    };
  }

  // ── GRADES ──────────────────────────────────────────────────────────────────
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

  if (name === 'update_grade') {
    const gradeId = Number(args.grade_id);
    const existing = (bundle.grades || []).find(g => Number(g.id) === gradeId);
    if (!existing) return { ok: false, mutated: false, error: 'Voto non trovato' };

    const subject = args.subject !== undefined ? findMatchingSubjectName(bundle, args.subject) : existing.subject;
    const value = args.value !== undefined ? normalizeGradeValue(args.value) : existing.value;
    if (!subject || value === null) {
      return { ok: false, mutated: false, error: 'Materia o voto non valido (0–10)' };
    }
    const weight = args.weight !== undefined && Number(args.weight) > 0 && Number(args.weight) <= 10
      ? Number(args.weight)
      : Number(existing.weight ?? 1);
    const kind = args.kind && ['scritto', 'orale', 'pratico'].includes(args.kind) ? args.kind : (existing.kind || 'scritto');
    const gradeDate = args.grade_date && /^\d{4}-\d{2}-\d{2}$/.test(args.grade_date)
      ? args.grade_date
      : existing.grade_date;
    const period = args.period !== undefined ? (Number(args.period) === 2 ? 2 : 1) : Number(existing.period ?? 1);
    const note = args.note !== undefined ? String(args.note).trim().slice(0, 120) : (existing.note || '');

    const r = await pool.query(
      'UPDATE grades SET subject=$1, value=$2, weight=$3, kind=$4, grade_date=$5, period=$6, note=$7 WHERE id=$8 AND user_id=$9 RETURNING *',
      [subject, value, weight, kind, gradeDate, period, note, gradeId, userId]
    );
    if (!r.rows[0]) return { ok: false, mutated: false, error: 'Voto non trovato' };
    return {
      ok: true,
      mutated: true,
      id: gradeId,
      summary: `Voto aggiornato: ${value} in ${subject} (${kind}, ${gradeDate})`,
    };
  }

  if (name === 'delete_grade') {
    const gradeId = Number(args.grade_id);
    const r = await pool.query('DELETE FROM grades WHERE id=$1 AND user_id=$2 RETURNING *', [gradeId, userId]);
    if (!r.rows[0]) return { ok: false, mutated: false, error: 'Voto non trovato' };
    return {
      ok: true,
      mutated: true,
      id: gradeId,
      summary: `Voto eliminato: ${Number(r.rows[0].value)} in ${r.rows[0].subject}`,
    };
  }

  // ── SUBSTITUTIONS ───────────────────────────────────────────────────────────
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

  if (name === 'update_substitution') {
    const subId = Number(args.substitution_id);
    const existing = (bundle.substitutions || []).find(s => Number(s.id) === subId);
    if (!existing) return { ok: false, mutated: false, error: 'Supplenza non trovata' };

    const substitute = args.substitute !== undefined ? String(args.substitute).trim() : existing.substitute;
    if (!substitute) return { ok: false, mutated: false, error: 'Supplente obbligatorio' };
    const subDate = args.sub_date && /^\d{4}-\d{2}-\d{2}$/.test(args.sub_date) ? args.sub_date : existing.sub_date;
    const hour = args.hour !== undefined ? Math.max(1, Math.min(10, Number(args.hour) || 1)) : existing.hour;
    const hourTo = args.hour_to !== undefined
      ? Math.max(hour, Math.min(10, Number(args.hour_to) || hour))
      : Math.max(hour, Number(existing.hour_to || hour));
    const note = args.note !== undefined ? String(args.note).trim() : (existing.note || '');

    await pool.query(
      'UPDATE substitutions SET substitute=$1, hour=$2, hour_to=$3, sub_date=$4, note=$5 WHERE id=$6 AND user_id=$7',
      [substitute, hour, hourTo, subDate, note, subId, userId]
    );
    return {
      ok: true,
      mutated: true,
      id: subId,
      summary: `Supplenza aggiornata: ${substitute} (${subDate}, ora ${hour}${hourTo > hour ? `-${hourTo}` : ''})`,
    };
  }

  if (name === 'delete_substitution') {
    const subId = Number(args.substitution_id);
    const existing = (bundle.substitutions || []).find(s => Number(s.id) === subId);
    if (!existing) return { ok: false, mutated: false, error: 'Supplenza non trovata' };
    await pool.query('DELETE FROM substitutions WHERE id=$1 AND user_id=$2', [subId, userId]);
    return {
      ok: true,
      mutated: true,
      id: subId,
      summary: `Supplenza eliminata: ${existing.substitute} (${existing.sub_date})`,
    };
  }

  // ── SLOTS ───────────────────────────────────────────────────────────────────
  if (name === 'upsert_slot') {
    const day = resolveDayName(args.day);
    const hour = Number(args.hour);
    const slotType = args.slot_type === 'free' ? 'free' : 'subject';
    const subject = slotType === 'free' ? '' : findMatchingSubjectName(bundle, args.subject);
    const existingSlot = (bundle.slots || []).find(s => s.day === day && Number(s.hour) === hour);
    const room = slotType === 'free'
      ? ''
      : (args.room !== undefined ? String(args.room || '').trim().slice(0, 60) : (existingSlot?.room || ''));
    if (!day || !Number.isInteger(hour) || hour < 1 || hour > 10) {
      return { ok: false, mutated: false, error: 'Giorno o ora non validi' };
    }
    if (slotType === 'subject' && !subject) {
      return { ok: false, mutated: false, error: 'Specifica il nome della materia' };
    }
    const color = slotType === 'free'
      ? '#64748b'
      : (args.color && /^#[0-9a-f]{6}$/i.test(args.color) ? args.color : findSubjectColor(bundle, subject));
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

  if (name === 'delete_slot') {
    const day = resolveDayName(args.day);
    const hour = Number(args.hour);
    if (!day || !Number.isInteger(hour) || hour < 1 || hour > 10) {
      return { ok: false, mutated: false, error: 'Giorno o ora non validi' };
    }
    const r = await pool.query(
      'DELETE FROM slots WHERE user_id=$1 AND day=$2 AND hour=$3 RETURNING *',
      [userId, day, hour]
    );
    if (!r.rows[0]) {
      return { ok: false, mutated: false, error: `Nessuna lezione trovata per ${day} alla ${hour}ª ora` };
    }
    return {
      ok: true,
      mutated: true,
      summary: `Cella svuotata: ${day} ${hour}ª ora (${r.rows[0].subject || 'Ora libera'})`,
    };
  }

  if (name === 'swap_slots') {
    const fromDay = resolveDayName(args.from_day);
    const toDay = resolveDayName(args.to_day);
    const fromHour = Number(args.from_hour);
    const toHour = Number(args.to_hour);
    if (
      !fromDay || !toDay
      || !Number.isInteger(fromHour) || fromHour < 1 || fromHour > 10
      || !Number.isInteger(toHour) || toHour < 1 || toHour > 10
    ) {
      return { ok: false, mutated: false, error: 'Giorni o ore non validi per lo scambio' };
    }
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const fR = await client.query('SELECT * FROM slots WHERE user_id=$1 AND day=$2 AND hour=$3', [userId, fromDay, fromHour]);
      const tR = await client.query('SELECT * FROM slots WHERE user_id=$1 AND day=$2 AND hour=$3', [userId, toDay, toHour]);
      const f = fR.rows[0];
      const t = tR.rows[0];

      const upsert = (d, h, sub, col, st, rm) => client.query(
        `INSERT INTO slots (user_id,day,hour,subject,color,slot_type,room) VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (user_id,day,hour) DO UPDATE SET subject=EXCLUDED.subject,color=EXCLUDED.color,slot_type=EXCLUDED.slot_type,room=EXCLUDED.room`,
        [userId, d, h, sub, col, st, rm || '']
      );
      const del = (d, h) => client.query('DELETE FROM slots WHERE user_id=$1 AND day=$2 AND hour=$3', [userId, d, h]);

      if (t) await upsert(fromDay, fromHour, t.subject, t.color, t.slot_type || 'subject', t.room || '');
      else await del(fromDay, fromHour);

      if (f) await upsert(toDay, toHour, f.subject, f.color, f.slot_type || 'subject', f.room || '');
      else await del(toDay, toHour);

      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
    return {
      ok: true,
      mutated: true,
      summary: `Scambiate ${fromDay} ${fromHour}ª ora ↔ ${toDay} ${toHour}ª ora`,
    };
  }

  // ── MATERIALS & PACKED ──────────────────────────────────────────────────────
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

  if (name === 'update_material') {
    const matId = Number(args.material_id);
    const existing = (bundle.materials || []).find(m => Number(m.id) === matId);
    if (!existing) return { ok: false, mutated: false, error: 'Materiale non trovato' };

    const subject = args.subject !== undefined ? findMatchingSubjectName(bundle, args.subject) : existing.subject;
    const item = args.item !== undefined ? String(args.item).trim() : existing.item;
    if (!subject || !item) return { ok: false, mutated: false, error: 'Materia e materiale obbligatori' };

    const day = args.clear_slot_scope
      ? null
      : args.day !== undefined
        ? (args.day ? resolveDayName(args.day) : null)
        : existing.day;
    const hour = args.clear_slot_scope
      ? null
      : args.hour !== undefined
        ? (args.hour ? Number(args.hour) : null)
        : existing.hour;

    await pool.query(
      'UPDATE materials SET subject=$1, item=$2, day=$3, hour=$4 WHERE id=$5 AND user_id=$6 RETURNING *',
      [subject, item, day, hour, matId, userId]
    );
    return {
      ok: true,
      mutated: true,
      id: matId,
      summary: `Materiale aggiornato: ${item} (${subject})`,
    };
  }

  if (name === 'delete_material') {
    const matId = Number(args.material_id);
    const r = await pool.query(
      'DELETE FROM materials WHERE id=$1 AND user_id=$2 RETURNING *',
      [matId, userId]
    );
    if (!r.rows[0]) return { ok: false, mutated: false, error: 'Materiale non trovato' };
    return {
      ok: true,
      mutated: true,
      id: matId,
      summary: `Materiale rimosso dallo zaino: ${r.rows[0].item}`,
    };
  }

  if (name === 'set_material_packed') {
    const matId = Number(args.material_id);
    const existing = (bundle.materials || []).find(m => Number(m.id) === matId);
    if (!existing) return { ok: false, mutated: false, error: 'Materiale non trovato' };
    const packDate = args.pack_date && /^\d{4}-\d{2}-\d{2}$/.test(args.pack_date) ? args.pack_date : todayIsoRome();
    const packed = Boolean(args.packed);
    await pool.query(
      `INSERT INTO packed_items (user_id, material_id, pack_date, packed) VALUES ($1,$2,$3,$4)
       ON CONFLICT (user_id, material_id, pack_date) DO UPDATE SET packed=EXCLUDED.packed`,
      [userId, matId, packDate, packed]
    );
    return {
      ok: true,
      mutated: true,
      id: matId,
      summary: packed
        ? `Messo nello zaino (${packDate}): ${existing.item}`
        : `Tolto dalla spunta zaino (${packDate}): ${existing.item}`,
    };
  }

  // ── VACATIONS ───────────────────────────────────────────────────────────────
  if (name === 'add_vacation') {
    const vacName = String(args.name || '').trim();
    const startDate = args.start_date && /^\d{4}-\d{2}-\d{2}$/.test(args.start_date) ? args.start_date : null;
    const endDate = args.end_date && /^\d{4}-\d{2}-\d{2}$/.test(args.end_date) ? args.end_date : startDate;
    const color = args.color && /^#[0-9a-f]{6}$/i.test(args.color) ? args.color : '#7c3aed';
    if (!vacName || !startDate || !endDate || endDate < startDate) {
      return { ok: false, mutated: false, error: 'Nome o date della vacanza non validi' };
    }
    const r = await pool.query(
      'INSERT INTO vacations (user_id, name, start_date, end_date, color) VALUES ($1,$2,$3,$4,$5) RETURNING id',
      [userId, vacName, startDate, endDate, color]
    );
    return {
      ok: true,
      mutated: true,
      id: r.rows[0]?.id,
      summary: `Vacanza aggiunta: ${vacName} (${startDate}${endDate !== startDate ? ` → ${endDate}` : ''})`,
    };
  }

  if (name === 'update_vacation') {
    const vacId = Number(args.vacation_id);
    const existing = (bundle.vacations || []).find(v => Number(v.id) === vacId);
    if (!existing) return { ok: false, mutated: false, error: 'Vacanza non trovata' };
    const vacName = args.name !== undefined ? String(args.name).trim() : existing.name;
    const startDate = args.start_date && /^\d{4}-\d{2}-\d{2}$/.test(args.start_date) ? args.start_date : existing.start_date;
    const endDate = args.end_date && /^\d{4}-\d{2}-\d{2}$/.test(args.end_date) ? args.end_date : existing.end_date;
    const color = args.color && /^#[0-9a-f]{6}$/i.test(args.color) ? args.color : (existing.color || '#7c3aed');
    if (!vacName || endDate < startDate) {
      return { ok: false, mutated: false, error: 'Dati vacanza non validi' };
    }
    await pool.query(
      'UPDATE vacations SET name=$1, start_date=$2, end_date=$3, color=$4 WHERE id=$5 AND user_id=$6',
      [vacName, startDate, endDate, color, vacId, userId]
    );
    return {
      ok: true,
      mutated: true,
      id: vacId,
      summary: `Vacanza aggiornata: ${vacName} (${startDate}${endDate !== startDate ? ` → ${endDate}` : ''})`,
    };
  }

  if (name === 'delete_vacation') {
    const vacId = Number(args.vacation_id);
    const existing = (bundle.vacations || []).find(v => Number(v.id) === vacId);
    if (!existing) return { ok: false, mutated: false, error: 'Vacanza non trovata' };
    await pool.query('DELETE FROM vacations WHERE id=$1 AND user_id=$2', [vacId, userId]);
    return {
      ok: true,
      mutated: true,
      id: vacId,
      summary: `Vacanza eliminata: ${existing.name}`,
    };
  }

  // ── BELL SCHEDULE, SETTINGS & SHARE ─────────────────────────────────────────
  if (name === 'update_bell_schedule') {
    const current = parseBellSchedule(JSON.stringify(bundle.settings?.bellSchedule || { default: [], byDay: {} }));
    const next = {
      default: Array.isArray(current.default) ? [...current.default] : [],
      byDay: { ...(current.byDay || {}) },
    };
    const targetDay = args.day ? resolveDayName(args.day) : null;
    if (args.day && !targetDay) {
      return { ok: false, mutated: false, error: 'Giorno non valido' };
    }
    if (targetDay && args.clear_day_override) {
      delete next.byDay[targetDay];
    } else {
      const cleanEntries = sanitizeBellEntries(args.entries || []);
      if (!cleanEntries) {
        return { ok: false, mutated: false, error: 'Orari campanella non validi o sovrapposti (usa formato HH:MM)' };
      }
      if (targetDay) {
        if (cleanEntries.length === 0) delete next.byDay[targetDay];
        else next.byDay[targetDay] = cleanEntries;
      } else {
        next.default = cleanEntries;
      }
    }
    await pool.query(
      'UPDATE user_settings SET bell_schedule=$1 WHERE user_id=$2',
      [JSON.stringify(next), userId]
    );
    return {
      ok: true,
      mutated: true,
      summary: targetDay
        ? (args.clear_day_override ? `Orari campanella di ${targetDay} ripristinati` : `Campanella aggiornata per ${targetDay}`)
        : 'Orari della campanella aggiornati',
    };
  }

  if (name === 'update_school_settings') {
    const updates = [];
    if (args.school_days !== undefined || args.hours_per_day !== undefined) {
      const nextDays = Array.isArray(args.school_days)
        ? args.school_days.map(resolveDayName).filter(Boolean)
        : (bundle.settings?.schoolDays || ['Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì']);
      const uniqueDays = [...new Set(nextDays)];
      if (uniqueDays.length === 0) {
        return { ok: false, mutated: false, error: 'Specifica almeno un giorno scolastico valido' };
      }
      const nextHours = args.hours_per_day !== undefined
        ? Math.max(1, Math.min(10, Number(args.hours_per_day) || 6))
        : (bundle.settings?.hoursPerDay || 6);
      await pool.query(
        'UPDATE user_settings SET school_days=$1, hours_per_day=$2, setup_complete=1 WHERE user_id=$3',
        [JSON.stringify(uniqueDays), nextHours, userId]
      );
      updates.push(`${uniqueDays.length} giorni, ${nextHours} ore`);
    }
    if (args.hidden_hours !== undefined) {
      const cleanHidden = [...new Set(
        (Array.isArray(args.hidden_hours) ? args.hidden_hours : [])
          .map(Number)
          .filter(h => Number.isInteger(h) && h >= 1 && h <= 10)
      )].sort((a, b) => a - b);
      await pool.query(
        'UPDATE user_settings SET hidden_hours=$1 WHERE user_id=$2',
        [JSON.stringify(cleanHidden), userId]
      );
      updates.push(cleanHidden.length ? `ore nascoste: ${cleanHidden.join(', ')}` : 'tutte le ore visibili');
    }
    if (args.locked !== undefined) {
      await pool.query(
        'UPDATE user_settings SET locked=$1 WHERE user_id=$2',
        [args.locked ? 1 : 0, userId]
      );
      updates.push(args.locked ? 'orario bloccato' : 'orario sbloccato');
    }
    if (args.theme === 'dark' || args.theme === 'light') {
      await pool.query(
        'UPDATE user_settings SET theme=$1 WHERE user_id=$2',
        [args.theme, userId]
      );
      updates.push(args.theme === 'light' ? 'tema chiaro' : 'tema scuro');
    }
    if (args.avatar_color && /^#[0-9a-f]{6}$/i.test(args.avatar_color)) {
      await pool.query(
        'UPDATE user_settings SET avatar_color=$1 WHERE user_id=$2',
        [args.avatar_color, userId]
      );
      updates.push(`colore profilo ${args.avatar_color}`);
    }
    if (updates.length === 0) {
      return { ok: false, mutated: false, error: 'Nessuna impostazione valida da aggiornare' };
    }
    return {
      ok: true,
      mutated: true,
      summary: `Impostazioni aggiornate (${updates.join(', ')})`,
    };
  }

  if (name === 'manage_share_link') {
    if (args.action === 'revoke') {
      await pool.query('DELETE FROM share_tokens WHERE user_id=$1', [userId]);
      return {
        ok: true,
        mutated: true,
        shareToken: null,
        summary: 'Link di condivisione revocato',
      };
    }
    const existing = await pool.query('SELECT token FROM share_tokens WHERE user_id=$1', [userId]);
    let token = existing.rows[0]?.token;
    if (!token) {
      token = crypto.randomBytes(18).toString('hex');
      await pool.query('INSERT INTO share_tokens (user_id, token) VALUES ($1, $2)', [userId, token]);
    }
    return {
      ok: true,
      mutated: true,
      shareToken: token,
      sharePath: `/share/${token}`,
      summary: `Link di condivisione attivo: /share/${token}`,
    };
  }

  // ── ABSENCES ────────────────────────────────────────────────────────────────
  if (name === 'add_absence') {
    const kind = ['absence', 'late', 'early_exit'].includes(args.kind) ? args.kind : 'absence';
    const absenceDate = args.absence_date && /^\d{4}-\d{2}-\d{2}$/.test(args.absence_date)
      ? args.absence_date
      : todayIsoRome();
    const defaultHours = kind === 'absence' ? (bundle.settings?.hoursPerDay || 5) : 1;
    const hoursRaw = Number(args.hours);
    const hours = Number.isInteger(hoursRaw) && hoursRaw >= 1 && hoursRaw <= 12 ? hoursRaw : defaultHours;
    const subject = args.subject ? findMatchingSubjectName(bundle, args.subject).slice(0, 80) : '';
    const justified = Boolean(args.justified);
    const note = String(args.note || '').trim().slice(0, 160);

    const r = await pool.query(
      'INSERT INTO absences (user_id, kind, absence_date, hours, subject, justified, note) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *',
      [userId, kind, absenceDate, hours, subject, justified, note]
    );
    const label = kind === 'late' ? 'Ritardo' : kind === 'early_exit' ? 'Uscita anticipata' : 'Assenza';
    return {
      ok: true,
      mutated: true,
      id: r.rows[0]?.id,
      summary: `${label} registrata (${absenceDate}, ${hours}h${justified ? ', giustificata' : ''})`,
    };
  }

  if (name === 'update_absence') {
    const absId = Number(args.absence_id);
    const existing = (bundle.absences || []).find(a => Number(a.id) === absId);
    if (!existing) return { ok: false, mutated: false, error: 'Assenza/ritardo non trovato' };
    const kind = ['absence', 'late', 'early_exit'].includes(args.kind) ? args.kind : (existing.kind || 'absence');
    const absenceDate = args.absence_date && /^\d{4}-\d{2}-\d{2}$/.test(args.absence_date)
      ? args.absence_date
      : existing.absence_date;
    const hoursRaw = Number(args.hours);
    const hours = args.hours !== undefined && Number.isInteger(hoursRaw) && hoursRaw >= 1 && hoursRaw <= 12
      ? hoursRaw
      : Number(existing.hours ?? 1);
    const subject = args.subject !== undefined
      ? (args.subject ? findMatchingSubjectName(bundle, args.subject).slice(0, 80) : '')
      : (existing.subject || '');
    const justified = args.justified !== undefined ? Boolean(args.justified) : Boolean(existing.justified);
    const note = args.note !== undefined ? String(args.note).trim().slice(0, 160) : (existing.note || '');

    const r = await pool.query(
      'UPDATE absences SET kind=$1, absence_date=$2, hours=$3, subject=$4, justified=$5, note=$6 WHERE id=$7 AND user_id=$8 RETURNING *',
      [kind, absenceDate, hours, subject, justified, note, absId, userId]
    );
    if (!r.rows[0]) return { ok: false, mutated: false, error: 'Assenza/ritardo non trovato' };
    const label = kind === 'late' ? 'Ritardo' : kind === 'early_exit' ? 'Uscita anticipata' : 'Assenza';
    return {
      ok: true,
      mutated: true,
      id: absId,
      summary: `${label} aggiornata (${absenceDate}, ${justified ? 'giustificata' : 'da giustificare'})`,
    };
  }

  if (name === 'delete_absence') {
    const absId = Number(args.absence_id);
    const r = await pool.query('DELETE FROM absences WHERE id=$1 AND user_id=$2 RETURNING *', [absId, userId]);
    if (!r.rows[0]) return { ok: false, mutated: false, error: 'Assenza/ritardo non trovato' };
    const kind = r.rows[0].kind || 'absence';
    const label = kind === 'late' ? 'Ritardo' : kind === 'early_exit' ? 'Uscita anticipata' : 'Assenza';
    return {
      ok: true,
      mutated: true,
      id: absId,
      summary: `${label} eliminata (${r.rows[0].absence_date})`,
    };
  }

  // ── GRADE MATH ──────────────────────────────────────────────────────────────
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
