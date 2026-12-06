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

/**
 * Calcola lo stato live della campanella (lezione in corso, intervallo/cambio ora,
 * prima dell'inizio o dopo la fine) rispetto a `now` e al `day` corrente.
 */
export function getLiveBellStatus({
  bellSchedule = [],
  day = null,
  hours = [],
  now = new Date(),
  isSchoolDay = true,
  isVacation = false,
} = {}) {
  if (!isSchoolDay || isVacation || !hours.length) return null;

  const timeline = hours
    .map(h => {
      const entry = getBellEntryForHour(bellSchedule, h, day);
      const startSec = parseTimeToMinutes(entry.start) * 60;
      const endSec = parseTimeToMinutes(entry.end) * 60;
      return { hour: h, start: entry.start, end: entry.end, startSec, endSec };
    })
    .sort((a, b) => a.startSec - b.startSec);

  const nowSec = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
  const first = timeline[0];
  const last = timeline[timeline.length - 1];

  if (nowSec < first.startSec) {
    return {
      kind: 'before_school',
      nextHour: first.hour,
      nextBellTime: first.start,
      remainingSec: first.startSec - nowSec,
      totalSec: first.startSec,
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
      };
    }
  }

  return {
    kind: 'after_school',
    lastHour: last.hour,
    lastBellTime: last.end,
    remainingSec: 0,
    totalSec: 0,
  };
}
