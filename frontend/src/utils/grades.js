import { normalizeSubject } from './materials.js';

export const GRADE_KINDS = {
  scritto: { label: 'Scritto', icon: 'edit_note' },
  orale: { label: 'Orale', icon: 'record_voice_over' },
  pratico: { label: 'Pratico', icon: 'science' },
};

/**
 * Determina il periodo scolastico corrente (sistema a quadrimestri italiano):
 * - 1° periodo: settembre – gennaio (mesi 9–12 e 1)
 * - 2° periodo: febbraio – agosto (mesi 2–8)
 */
export function getCurrentSchoolPeriod(date = new Date()) {
  const dt = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(dt.getTime())) return 1;
  const month = dt.getMonth(); // 0 = gen, 1 = feb, ..., 8 = set, 11 = dic
  return (month >= 8 || month === 0) ? 1 : 2;
}

export function normalizeGradeValue(raw) {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 0 && raw <= 10.5 ? Math.round(raw * 100) / 100 : null;
  }
  const s = String(raw || '').trim().replace(',', '.').replace('½', '.5');
  if (!s) return null;

  const slash = /^(\d{1,2})\s*\/\s*(\d{1,2})$/.exec(s);
  if (slash) {
    const mid = (Number(slash[1]) + Number(slash[2])) / 2;
    return Number.isFinite(mid) && mid >= 0 && mid <= 10.5 ? Math.round(mid * 100) / 100 : null;
  }

  if (s.endsWith('+')) {
    const base = Number(s.slice(0, -1));
    if (Number.isFinite(base)) {
      const val = base + 0.25;
      return val >= 0 && val <= 10.5 ? Math.round(val * 100) / 100 : null;
    }
  }
  if (s.endsWith('-')) {
    const base = Number(s.slice(0, -1));
    if (Number.isFinite(base)) {
      const val = base - 0.25;
      return val >= 0 && val <= 10.5 ? Math.round(val * 100) / 100 : null;
    }
  }

  const num = Number(s);
  if (!Number.isFinite(num) || num < 0 || num > 10.5) return null;
  return Math.round(num * 100) / 100;
}

export function formatGradeDisplay(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return '—';
  const rounded = Math.round(num * 100) / 100;
  const floor = Math.floor(rounded);
  const frac = Math.round((rounded - floor) * 100);
  if (frac === 0) return String(floor);
  if (frac === 25) return `${floor}+`;
  if (frac === 75) return `${floor + 1}-`;
  if (frac === 50) return `${floor}½`;
  return rounded.toFixed(2).replace(/\.?0+$/, '');
}

export function formatAverage(avg) {
  if (avg === null || avg === undefined || !Number.isFinite(Number(avg))) return '—';
  return Number(avg).toFixed(2);
}

export function computeWeightedAverage(grades = []) {
  let weightedSum = 0;
  let totalWeight = 0;
  let count = 0;

  for (const g of grades) {
    const val = Number(g?.value);
    const w = g?.weight !== undefined && g?.weight !== null && Number(g.weight) > 0
      ? Number(g.weight)
      : 1;
    if (!Number.isFinite(val)) continue;
    weightedSum += val * w;
    totalWeight += w;
    count += 1;
  }

  return {
    average: totalWeight > 0 ? weightedSum / totalWeight : null,
    weightedSum,
    totalWeight,
    count,
  };
}

export function neededGradeForTarget({ grades = [], target = 6, nextWeight = 1 } = {}) {
  const safeTarget = Number.isFinite(Number(target)) ? Number(target) : 6;
  const safeWeight = Number.isFinite(Number(nextWeight)) && Number(nextWeight) > 0 ? Number(nextWeight) : 1;
  const stats = computeWeightedAverage(grades);

  if (stats.count === 0) {
    return {
      currentAverage: null,
      target: safeTarget,
      nextWeight: safeWeight,
      neededGrade: safeTarget,
      achievableWithOne: safeTarget <= 10,
      alreadyReached: false,
      count: 0,
    };
  }

  const neededRaw = ((safeTarget * (stats.totalWeight + safeWeight)) - stats.weightedSum) / safeWeight;
  const neededGrade = Math.round(neededRaw * 100) / 100;

  return {
    currentAverage: Math.round(stats.average * 100) / 100,
    target: safeTarget,
    nextWeight: safeWeight,
    neededGrade,
    achievableWithOne: neededGrade <= 10,
    alreadyReached: stats.average >= safeTarget,
    count: stats.count,
  };
}

export function summarizeGradesBySubject(grades = [], slots = [], { period = 0 } = {}) {
  const filtered = period
    ? grades.filter(g => Number(g.period || 1) === Number(period))
    : grades;

  const subjectMap = new Map();

  for (const s of slots) {
    if (s?.slot_type === 'free' || !s?.subject?.trim()) continue;
    const key = normalizeSubject(s.subject);
    if (!subjectMap.has(key)) {
      subjectMap.set(key, {
        subject: s.subject.trim(),
        color: s.color || '#2563eb',
        grades: [],
      });
    }
  }

  for (const g of filtered) {
    if (!g?.subject?.trim()) continue;
    const key = normalizeSubject(g.subject);
    if (!subjectMap.has(key)) {
      subjectMap.set(key, {
        subject: g.subject.trim(),
        color: '#2563eb',
        grades: [],
      });
    }
    subjectMap.get(key).grades.push(g);
  }

  return [...subjectMap.values()]
    .map(entry => {
      const sorted = [...entry.grades].sort((a, b) =>
        String(b.grade_date || '').localeCompare(String(a.grade_date || '')) || Number(b.id || 0) - Number(a.id || 0)
      );
      const avg = computeWeightedAverage(sorted);
      const target6 = neededGradeForTarget({ grades: sorted, target: 6, nextWeight: 1 });
      return {
        subject: entry.subject,
        color: entry.color,
        grades: sorted,
        average: avg.average,
        totalWeight: avg.totalWeight,
        count: avg.count,
        neededFor6: target6.neededGrade,
      };
    })
    .sort((a, b) => {
      if (a.count > 0 && b.count === 0) return -1;
      if (a.count === 0 && b.count > 0) return 1;
      return a.subject.localeCompare(b.subject);
    });
}

export function simulateNextGrade({ grades = [], nextValue, nextWeight = 1 } = {}) {
  const stats = computeWeightedAverage(grades);
  const safeVal = Number(nextValue);
  const safeWeight = Number.isFinite(Number(nextWeight)) && Number(nextWeight) > 0 ? Number(nextWeight) : 1;

  if (!Number.isFinite(safeVal)) {
    return {
      currentAverage: stats.average !== null ? Math.round(stats.average * 100) / 100 : null,
      simulatedAverage: stats.average !== null ? Math.round(stats.average * 100) / 100 : null,
      delta: 0,
      nextValue: null,
      nextWeight: safeWeight,
    };
  }

  const nextTotalWeight = stats.totalWeight + safeWeight;
  const nextWeightedSum = stats.weightedSum + safeVal * safeWeight;
  const simAvg = nextWeightedSum / nextTotalWeight;
  const curAvg = stats.average !== null ? stats.average : null;

  return {
    currentAverage: curAvg !== null ? Math.round(curAvg * 100) / 100 : null,
    simulatedAverage: Math.round(simAvg * 100) / 100,
    delta: curAvg !== null ? Math.round((simAvg - curAvg) * 100) / 100 : 0,
    nextValue: Math.round(safeVal * 100) / 100,
    nextWeight: safeWeight,
  };
}

export const ABSENCE_KINDS = {
  absence: { label: 'Assenza', short: 'Assenza', icon: 'event_busy' },
  late: { label: 'Ritardo', short: 'Ritardo', icon: 'schedule' },
  early_exit: { label: 'Uscita anticipata', short: 'Uscita ant.', icon: 'logout' },
};

export function summarizeAbsences(absences = [], { maxAbsences = 50 } = {}) {
  const safeMax = Number.isInteger(Number(maxAbsences)) && Number(maxAbsences) >= 1
    ? Number(maxAbsences)
    : 50;

  let totalAbsenceDays = 0;
  let totalAbsenceHours = 0;
  let lateCount = 0;
  let earlyExitCount = 0;
  let unjustifiedCount = 0;

  for (const a of Array.isArray(absences) ? absences : []) {
    const k = a?.kind || 'absence';
    const hrs = Math.max(1, Number(a?.hours ?? 1));
    if (k === 'late') {
      lateCount += 1;
    } else if (k === 'early_exit') {
      earlyExitCount += 1;
    } else {
      totalAbsenceDays += 1;
      totalAbsenceHours += hrs;
    }
    if (!a?.justified) {
      unjustifiedCount += 1;
    }
  }

  const remainingDays = Math.max(0, safeMax - totalAbsenceDays);
  const percentUsed = Math.min(100, Math.round((totalAbsenceDays / safeMax) * 100));

  return {
    totalAbsenceDays,
    totalAbsenceHours,
    lateCount,
    earlyExitCount,
    unjustifiedCount,
    totalEvents: (Array.isArray(absences) ? absences.length : 0),
    maxAbsences: safeMax,
    remainingDays,
    percentUsed,
    nearLimit: totalAbsenceDays >= Math.ceil(safeMax * 0.8) && totalAbsenceDays < safeMax,
    overLimit: totalAbsenceDays >= safeMax,
  };
}

/**
 * Costruisce una bozza voto precompilata a partire da una verifica (kind = 'test'):
 * deduce materia (da task.subject o dallo slot), data e tipo (scritto/orale/pratico).
 */
export function buildGradePrefillFromTest(task, slots = [], fallbackDate = '') {
  if (!task) return null;
  let subject = String(task.subject || '').trim();
  if (!subject && Array.isArray(slots) && task.day && task.hour) {
    const match = slots.find(s => s.day === task.day && Number(s.hour) === Number(task.hour) && s.slot_type !== 'free');
    if (match?.subject) subject = String(match.subject).trim();
  }

  const content = String(task.content || '').trim();
  const lower = content.toLowerCase();
  let kind = 'scritto';
  if (/\b(orale|interrogazione|esposizione|presentazione)\b/.test(lower)) {
    kind = 'orale';
  } else if (/\b(pratic[ao]|laboratorio|lab|palestra|motoria|disegno|tavola)\b/.test(lower)) {
    kind = 'pratico';
  }

  return {
    subject,
    grade_date: task.note_date || fallbackDate || '',
    kind,
    weight: 1,
    note: content,
    value_raw: '',
  };
}


