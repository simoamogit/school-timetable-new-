const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function parseTimeToMinutes(hhmm) {
  if (typeof hhmm !== 'string') return null;
  const m = TIME_RE.exec(hhmm.trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

export function minutesToTime(totalMinutes) {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMinutes)));
  const hh = String(Math.floor(clamped / 60)).padStart(2, '0');
  const mm = String(clamped % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function defaultSlotTimes(hour) {
  const startMin = (7 + Number(hour)) * 60;
  return {
    hour: Number(hour),
    start: minutesToTime(startMin),
    end: minutesToTime(startMin + 60),
  };
}

/**
 * Converte sia il formato legacy (array piatto) che quello nuovo ({ default, byDay })
 * in una struttura canonica { default: [...], byDay: { [day]: [...] } }.
 */
export function normalizeBellScheduleConfig(bellSchedule) {
  if (Array.isArray(bellSchedule)) {
    return { default: bellSchedule, byDay: {} };
  }
  if (bellSchedule && typeof bellSchedule === 'object') {
    const def = Array.isArray(bellSchedule.default) ? bellSchedule.default : [];
    const rawByDay = bellSchedule.byDay && typeof bellSchedule.byDay === 'object' && !Array.isArray(bellSchedule.byDay)
      ? bellSchedule.byDay
      : {};
    const byDay = {};
    for (const [day, entries] of Object.entries(rawByDay)) {
      if (Array.isArray(entries) && entries.length > 0) {
        byDay[day] = entries;
      }
    }
    return { default: def, byDay };
  }
  return { default: [], byDay: {} };
}

export function hasCustomBellSchedule(bellSchedule) {
  const cfg = normalizeBellScheduleConfig(bellSchedule);
  return cfg.default.length > 0 || Object.keys(cfg.byDay).length > 0;
}

export function getDayBellSchedule(bellSchedule, day = null) {
  const cfg = normalizeBellScheduleConfig(bellSchedule);
  if (day && Array.isArray(cfg.byDay[day]) && cfg.byDay[day].length > 0) {
    return cfg.byDay[day];
  }
  return cfg.default;
}

/**
 * Restituisce un array ordinato di { hour, start, end } per 1..hoursCount,
 * usando bellSchedule (opzionalmente per uno specifico giorno) dove valido e fallback standard altrove.
 */
export function normalizeBellSchedule(bellSchedule = [], hoursCount = 6, day = null) {
  const entries = day === null && Array.isArray(bellSchedule)
    ? bellSchedule
    : getDayBellSchedule(bellSchedule, day);

  const byHour = new Map();
  if (Array.isArray(entries)) {
    for (const entry of entries) {
      const h = Number(entry?.hour);
      const s = parseTimeToMinutes(entry?.start);
      const e = parseTimeToMinutes(entry?.end);
      if (Number.isInteger(h) && h >= 1 && h <= 12 && s !== null && e !== null && e > s) {
        byHour.set(h, { hour: h, start: minutesToTime(s), end: minutesToTime(e) });
      }
    }
  }
  const result = [];
  for (let h = 1; h <= hoursCount; h++) {
    result.push(byHour.get(h) || defaultSlotTimes(h));
  }
  return result;
}

export function getBellEntryForHour(bellSchedule = [], hour, day = null) {
  const entries = getDayBellSchedule(bellSchedule, day);
  if (Array.isArray(entries)) {
    const found = entries.find(item => Number(item?.hour) === Number(hour));
    if (found) {
      const s = parseTimeToMinutes(found.start);
      const e = parseTimeToMinutes(found.end);
      if (s !== null && e !== null && e > s) {
        return { hour: Number(hour), start: minutesToTime(s), end: minutesToTime(e) };
      }
    }
  }
  return defaultSlotTimes(hour);
}

/**
 * Genera automaticamente gli orari di tutte le ore a partire da ora di inizio,
 * durata modulo ed eventuale intervallo/ricreazione dopo una certa ora.
 */
export function generateBellSchedule({
  firstStart = '08:00',
  lessonMinutes = 60,
  hoursCount = 6,
  breakAfterHour = 0,
  breakMinutes = 15,
} = {}) {
  const startBase = parseTimeToMinutes(firstStart);
  const start0 = startBase !== null ? startBase : 8 * 60;
  const modMin = Math.max(15, Math.min(120, Number(lessonMinutes) || 60));
  const brAfter = Number(breakAfterHour) || 0;
  const brMin = Math.max(0, Math.min(90, Number(breakMinutes) || 0));

  const out = [];
  let cursor = start0;
  for (let h = 1; h <= hoursCount; h++) {
    const end = Math.min(23 * 60 + 59, cursor + modMin);
    out.push({
      hour: h,
      start: minutesToTime(cursor),
      end: minutesToTime(end),
    });
    cursor = end + (h === brAfter ? brMin : 0);
  }
  return out;
}

/**
 * Valida una lista di orari di campanella: ogni ora deve avere fine > inizio
 * e non sovrapporsi all'ora successiva.
 */
export function validateBellSchedule(entries = []) {
  const sorted = [...entries].sort((a, b) => Number(a.hour) - Number(b.hour));
  for (let i = 0; i < sorted.length; i++) {
    const cur = sorted[i];
    const s = parseTimeToMinutes(cur.start);
    const e = parseTimeToMinutes(cur.end);
    if (s === null || e === null) {
      return { valid: false, error: `Formato orario non valido alla ${cur.hour}ª ora` };
    }
    if (e <= s) {
      return { valid: false, error: `La fine della ${cur.hour}ª ora deve essere dopo l'inizio` };
    }
    if (i > 0) {
      const prev = sorted[i - 1];
      const prevEnd = parseTimeToMinutes(prev.end);
      if (prevEnd !== null && s < prevEnd) {
        return {
          valid: false,
          error: `La ${cur.hour}ª ora (${cur.start}) inizia prima che finisca la ${prev.hour}ª (${prev.end})`,
        };
      }
    }
  }
  return { valid: true, error: null };
}

export function validateBellScheduleConfig(config) {
  const cfg = normalizeBellScheduleConfig(config);
  const defCheck = validateBellSchedule(cfg.default);
  if (!defCheck.valid) return { ...defCheck, day: null };
  for (const [day, entries] of Object.entries(cfg.byDay)) {
    const dayCheck = validateBellSchedule(entries);
    if (!dayCheck.valid) return { valid: false, error: `${day}: ${dayCheck.error}`, day };
  }
  return { valid: true, error: null, day: null };
}

/**
 * Rileva gli intervalli tra ore consecutive (es. pausa >= 5 min tra 2ª e 3ª ora).
 */
export function getBreaksFromSchedule(entries = [], minBreakMinutes = 5) {
  const sorted = [...entries].sort((a, b) => Number(a.hour) - Number(b.hour));
  const breaks = [];
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    const aEnd = parseTimeToMinutes(a.end);
    const bStart = parseTimeToMinutes(b.start);
    if (aEnd !== null && bStart !== null && bStart - aEnd >= minBreakMinutes) {
      breaks.push({
        afterHour: a.hour,
        beforeHour: b.hour,
        start: a.end,
        end: b.start,
        minutes: bStart - aEnd,
      });
    }
  }
  return breaks;
}

/**
 * Calcola l'eventuale intervallo tra `hour` e `nextHour` per ciascun giorno della settimana,
 * segnalando anche se tutti i giorni condividono esattamente lo stesso intervallo.
 */
export function getWeeklyBreakRow(bellSchedule, days = [], hour, nextHour, minBreakMinutes = 5) {
  if (!nextHour || !days.length) return null;
  const byDay = {};
  let any = false;
  let uniformBreak = null;
  let allSame = true;

  for (const day of days) {
    const cur = getBellEntryForHour(bellSchedule, hour, day);
    const nxt = getBellEntryForHour(bellSchedule, nextHour, day);
    const curEnd = parseTimeToMinutes(cur.end);
    const nxtStart = parseTimeToMinutes(nxt.start);
    const gap = curEnd !== null && nxtStart !== null ? nxtStart - curEnd : 0;
    const br = gap >= minBreakMinutes
      ? { start: cur.end, end: nxt.start, minutes: gap }
      : null;
    byDay[day] = br;
    if (br) {
      any = true;
      if (uniformBreak === null) {
        uniformBreak = br;
      } else if (uniformBreak.start !== br.start || uniformBreak.end !== br.end || uniformBreak.minutes !== br.minutes) {
        allSame = false;
      }
    } else {
      allSame = false;
    }
  }

  if (!any) return null;
  return {
    afterHour: hour,
    beforeHour: nextHour,
    allUniform: allSame && uniformBreak !== null,
    uniformBreak: allSame ? uniformBreak : null,
    byDay,
  };
}

export function formatCountdown(remainingSeconds) {
  const sec = Math.max(0, Math.floor(remainingSeconds));
  if (sec >= 3600) {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    return `${h}h ${String(m).padStart(2, '0')}m`;
  }
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const SCHEDULE_CHANGE_KINDS = {
  late_entry: {
    id: 'late_entry',
    label: 'Entrata posticipata',
    shortLabel: 'Entrata',
    icon: 'login',
    direction: 'entry',
    verb: 'Entrata',
  },
  early_exit: {
    id: 'early_exit',
    label: 'Uscita anticipata',
    shortLabel: 'Uscita',
    icon: 'logout',
    direction: 'exit',
    verb: 'Uscita',
  },
  early_entry: {
    id: 'early_entry',
    label: 'Entrata anticipata',
    shortLabel: 'Entrata',
    icon: 'schedule',
    direction: 'entry',
    verb: 'Entrata',
  },
  late_exit: {
    id: 'late_exit',
    label: 'Uscita posticipata',
    shortLabel: 'Uscita',
    icon: 'more_time',
    direction: 'exit',
    verb: 'Uscita',
  },
};

const LABEL_TO_KIND = Object.fromEntries(
  Object.values(SCHEDULE_CHANGE_KINDS).map(k => [k.label.toLowerCase(), k.id])
);

const NOTE_TIME_RE = /(?:⏰\s*)?([01]\d|2[0-3]):([0-5]\d)/;

export function isScheduleChangeSub(sub) {
  if (!sub || typeof sub.substitute !== 'string') return false;
  return Boolean(LABEL_TO_KIND[sub.substitute.trim().toLowerCase()]);
}

export function formatScheduleChangeNote({ time, reason = '' }) {
  const cleanTime = typeof time === 'string' && TIME_RE.test(time.trim()) ? time.trim() : '';
  const cleanReason = String(reason || '').trim();
  if (cleanTime && cleanReason) return `⏰ ${cleanTime} · ${cleanReason}`;
  if (cleanTime) return `⏰ ${cleanTime}`;
  return cleanReason;
}

export function parseScheduleChange(sub) {
  if (!isScheduleChangeSub(sub)) return null;
  const kind = LABEL_TO_KIND[sub.substitute.trim().toLowerCase()];
  const meta = SCHEDULE_CHANGE_KINDS[kind];
  const rawNote = String(sub.note || '').trim();
  const timeMatch = NOTE_TIME_RE.exec(rawNote);
  const time = timeMatch ? `${timeMatch[1]}:${timeMatch[2]}` : null;
  const timeMin = time ? parseTimeToMinutes(time) : null;
  let reason = rawNote;
  if (timeMatch) {
    reason = rawNote
      .replace(/^⏰?\s*([01]\d|2[0-3]):([0-5]\d)\s*(?:[·\-–—:]\s*)?/, '')
      .trim();
  }
  return {
    id: sub.id,
    kind,
    label: meta.label,
    shortLabel: meta.shortLabel,
    direction: meta.direction,
    icon: meta.icon,
    dateIso: sub.sub_date || null,
    day: sub.day || null,
    hour: Number(sub.hour ?? 0),
    hour_to: Number(sub.hour_to ?? sub.hour ?? 0),
    time,
    timeMin,
    reason,
    raw: sub,
  };
}

export function getScheduleChangesForDate(substitutions = [], dateIso = null) {
  if (!dateIso || !Array.isArray(substitutions)) return [];
  return substitutions
    .filter(s => s?.sub_date === dateIso && isScheduleChangeSub(s))
    .map(parseScheduleChange)
    .filter(Boolean);
}

/**
 * Risolve la timeline effettiva di una specifica giornata scolastica, tenendo conto
 * di eventuali variazioni di entrata/uscita per quella data (registrate in `substitutions`).
 */
export function resolveDayTimeline({
  bellSchedule = [],
  day = null,
  hours = [],
  dateIso = null,
  substitutions = [],
} = {}) {
  const baseEntries = [...hours]
    .map(h => {
      const entry = getBellEntryForHour(bellSchedule, h, day);
      const startMin = parseTimeToMinutes(entry.start);
      const endMin = parseTimeToMinutes(entry.end);
      return {
        hour: Number(h),
        start: entry.start,
        end: entry.end,
        normalStart: entry.start,
        normalEnd: entry.end,
        startMin,
        endMin,
        normalStartMin: startMin,
        normalEndMin: endMin,
        skipped: false,
        skipKind: null,
        skipLabel: null,
        modified: false,
        adjustKind: null,
        reason: '',
      };
    })
    .sort((a, b) => a.normalStartMin - b.normalStartMin);

  if (!baseEntries.length) {
    return {
      entries: [],
      activeEntries: [],
      skippedHours: [],
      changes: [],
      entryChange: null,
      exitChange: null,
      hasChange: false,
      allSkipped: false,
      normalFirstBellTime: null,
      normalLastBellTime: null,
      effectiveFirstBellTime: null,
      effectiveLastBellTime: null,
    };
  }

  const normalFirstBellTime = baseEntries[0].normalStart;
  const normalLastBellTime = baseEntries[baseEntries.length - 1].normalEnd;

  const rawChanges = getScheduleChangesForDate(substitutions, dateIso);
  if (!rawChanges.length) {
    return {
      entries: baseEntries.map(e => ({
        ...e,
        startSec: e.startMin * 60,
        endSec: e.endMin * 60,
      })),
      activeEntries: baseEntries.map(e => ({
        ...e,
        startSec: e.startMin * 60,
        endSec: e.endMin * 60,
      })),
      skippedHours: [],
      changes: [],
      entryChange: null,
      exitChange: null,
      hasChange: false,
      allSkipped: false,
      normalFirstBellTime,
      normalLastBellTime,
      effectiveFirstBellTime: normalFirstBellTime,
      effectiveLastBellTime: normalLastBellTime,
    };
  }

  // Per ogni direzione teniamo la variazione più rilevante (ultima inserita/id più alto)
  const sortedByRecency = [...rawChanges].sort((a, b) => Number(b.id || 0) - Number(a.id || 0));
  const entryChange = sortedByRecency.find(c => c.direction === 'entry') || null;
  const exitChange = sortedByRecency.find(c => c.direction === 'exit') || null;
  const appliedChanges = [entryChange, exitChange].filter(Boolean);

  const entries = baseEntries.map(e => ({ ...e }));

  if (entryChange && entryChange.timeMin !== null) {
    const t = entryChange.timeMin;
    if (entryChange.kind === 'late_entry') {
      for (const e of entries) {
        if (t >= e.endMin) {
          e.skipped = true;
          e.skipKind = 'late_entry';
          e.skipLabel = 'Entrata posticipata';
          e.reason = entryChange.reason;
        } else if (t > e.startMin && t < e.endMin) {
          e.startMin = t;
          e.start = minutesToTime(t);
          e.modified = true;
          e.adjustKind = 'late_entry';
          e.reason = entryChange.reason;
        }
      }
    } else if (entryChange.kind === 'early_entry') {
      const first = entries[0];
      if (first && t < first.endMin) {
        first.startMin = t;
        first.start = minutesToTime(t);
        first.modified = t !== first.normalStartMin;
        first.adjustKind = 'early_entry';
        first.reason = entryChange.reason;
      }
    }
  } else if (entryChange && entryChange.kind === 'late_entry' && entryChange.hour > 0) {
    for (const e of entries) {
      if (e.hour >= entryChange.hour && e.hour <= entryChange.hour_to) {
        e.skipped = true;
        e.skipKind = 'late_entry';
        e.skipLabel = 'Entrata posticipata';
        e.reason = entryChange.reason;
      }
    }
  }

  if (exitChange && exitChange.timeMin !== null) {
    const t = exitChange.timeMin;
    if (exitChange.kind === 'early_exit') {
      for (const e of entries) {
        if (t <= e.startMin) {
          e.skipped = true;
          e.skipKind = 'early_exit';
          e.skipLabel = 'Uscita anticipata';
          e.reason = exitChange.reason;
        } else if (t > e.startMin && t < e.endMin) {
          e.endMin = t;
          e.end = minutesToTime(t);
          e.modified = true;
          e.adjustKind = 'early_exit';
          e.reason = exitChange.reason;
        }
      }
    } else if (exitChange.kind === 'late_exit') {
      // Estende l'ultima ora attiva (non saltata) fino all'orario di uscita posticipata
      const lastActive = [...entries].reverse().find(e => !e.skipped);
      if (lastActive && t > lastActive.startMin) {
        lastActive.endMin = t;
        lastActive.end = minutesToTime(t);
        lastActive.modified = t !== lastActive.normalEndMin;
        lastActive.adjustKind = 'late_exit';
        lastActive.reason = exitChange.reason;
      }
    }
  } else if (exitChange && exitChange.kind === 'early_exit' && exitChange.hour > 0) {
    for (const e of entries) {
      if (e.hour >= exitChange.hour && e.hour <= exitChange.hour_to) {
        e.skipped = true;
        e.skipKind = 'early_exit';
        e.skipLabel = 'Uscita anticipata';
        e.reason = exitChange.reason;
      }
    }
  }

  const withSec = entries.map(e => ({
    ...e,
    startSec: e.startMin * 60,
    endSec: e.endMin * 60,
  }));
  const activeEntries = withSec.filter(e => !e.skipped);
  const skippedHours = withSec.filter(e => e.skipped).map(e => e.hour);

  return {
    entries: withSec,
    activeEntries,
    skippedHours,
    changes: appliedChanges,
    entryChange,
    exitChange,
    hasChange: appliedChanges.length > 0,
    allSkipped: activeEntries.length === 0,
    normalFirstBellTime,
    normalLastBellTime,
    effectiveFirstBellTime: activeEntries.length ? activeEntries[0].start : null,
    effectiveLastBellTime: activeEntries.length ? activeEntries[activeEntries.length - 1].end : null,
  };
}

/**
 * Costruisce il payload da salvare nella tabella `substitutions` per una variazione d'orario.
 * Memorizza in `hour`..`hour_to` SOLO le ore interamente saltate (oppure 0..0 se l'ora è solo
 * accorciata/estesa), così lo zaino esclude automaticamente solo le lezioni realmente annullate.
 */
export function buildScheduleChangePayload({
  kind,
  dateIso,
  day,
  time,
  reason = '',
  bellSchedule = [],
  hours = [],
}) {
  const meta = SCHEDULE_CHANGE_KINDS[kind];
  if (!meta) return null;
  const cleanTime = typeof time === 'string' && TIME_RE.test(time.trim()) ? time.trim() : null;
  if (!cleanTime || !dateIso || !day) return null;

  const tMin = parseTimeToMinutes(cleanTime);
  const baseEntries = [...hours]
    .map(h => {
      const e = getBellEntryForHour(bellSchedule, h, day);
      return { hour: Number(h), startMin: parseTimeToMinutes(e.start), endMin: parseTimeToMinutes(e.end) };
    })
    .sort((a, b) => a.startMin - b.startMin);

  let fullySkipped = [];
  if (kind === 'late_entry') {
    fullySkipped = baseEntries.filter(e => tMin >= e.endMin).map(e => e.hour);
  } else if (kind === 'early_exit') {
    fullySkipped = baseEntries.filter(e => tMin <= e.startMin).map(e => e.hour);
  }

  const hourFrom = fullySkipped.length ? Math.min(...fullySkipped) : 0;
  const hourTo = fullySkipped.length ? Math.max(...fullySkipped) : 0;

  return {
    day,
    hour: hourFrom,
    hour_to: hourTo,
    substitute: meta.label,
    sub_date: dateIso,
    note: formatScheduleChangeNote({ time: cleanTime, reason }),
  };
}

/**
 * Calcola lo stato live della campanella (lezione in corso, intervallo/cambio ora,
 * prima dell'inizio o dopo la fine) rispetto a `now`, al `day` corrente e ad eventuali
 * variazioni di entrata/uscita per `dateIso`.
 */
export function getLiveBellStatus({
  bellSchedule = [],
  day = null,
  hours = [],
  now = new Date(),
  isSchoolDay = true,
  isVacation = false,
  dateIso = null,
  substitutions = [],
} = {}) {
  if (!isSchoolDay || isVacation || !hours.length) return null;

  const resolved = resolveDayTimeline({
    bellSchedule,
    day,
    hours,
    dateIso,
    substitutions,
  });

  if (resolved.allSkipped) {
    return {
      kind: 'no_lessons',
      remainingSec: 0,
      totalSec: 0,
      firstBellTime: null,
      lastBellTime: null,
      normalFirstBellTime: resolved.normalFirstBellTime,
      normalLastBellTime: resolved.normalLastBellTime,
      hasScheduleChange: resolved.hasChange,
      entryChange: resolved.entryChange,
      exitChange: resolved.exitChange,
      changes: resolved.changes,
    };
  }

  const timeline = resolved.activeEntries;
  const nowSec = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
  const first = timeline[0];
  const last = timeline[timeline.length - 1];

  const meta = {
    firstBellTime: first.start,
    lastBellTime: last.end,
    normalFirstBellTime: resolved.normalFirstBellTime,
    normalLastBellTime: resolved.normalLastBellTime,
    hasScheduleChange: resolved.hasChange,
    entryChange: resolved.entryChange,
    exitChange: resolved.exitChange,
    changes: resolved.changes,
  };

  if (nowSec < first.startSec) {
    return {
      kind: 'before_school',
      nextHour: first.hour,
      nextBellTime: first.start,
      remainingSec: first.startSec - nowSec,
      totalSec: first.startSec,
      ...meta,
    };
  }

  for (let i = 0; i < timeline.length; i++) {
    const cur = timeline[i];
    if (nowSec >= cur.startSec && nowSec < cur.endSec) {
      const totalSec = cur.endSec - cur.startSec;
      const remainingSec = cur.endSec - nowSec;
      return {
        kind: 'in_lesson',
        currentHour: cur.hour,
        start: cur.start,
        end: cur.end,
        nextBellTime: cur.end,
        remainingSec,
        totalSec,
        progress: totalSec > 0 ? Math.min(1, Math.max(0, (nowSec - cur.startSec) / totalSec)) : 0,
        ...meta,
      };
    }
    const next = timeline[i + 1];
    if (next && nowSec >= cur.endSec && nowSec < next.startSec) {
      const gapSec = next.startSec - cur.endSec;
      const remainingSec = next.startSec - nowSec;
      return {
        kind: 'in_break',
        afterHour: cur.hour,
        nextHour: next.hour,
        isLongBreak: gapSec >= 5 * 60,
        start: cur.end,
        end: next.start,
        nextBellTime: next.start,
        remainingSec,
        totalSec: gapSec,
        progress: gapSec > 0 ? Math.min(1, Math.max(0, (nowSec - cur.endSec) / gapSec)) : 0,
        ...meta,
      };
    }
  }

  return {
    kind: 'after_school',
    lastHour: last.hour,
    remainingSec: 0,
    totalSec: 0,
    ...meta,
  };
}
