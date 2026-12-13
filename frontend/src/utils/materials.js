// Pure helpers for subject materials ("materiale da portare") and daily backpack checklist.
import { addDays, dayName, toIso } from './dates.js';

export const MATERIAL_SUGGESTIONS = [
  'Camice',
  'Scarpe di cambio',
  'Tuta',
  'Calcolatrice',
  'Dizionario',
  'Compasso e squadre',
  'Libro di testo',
  'Quaderno',
  'Chiavetta USB',
  'Colori / Album',
];

export function normalizeSubject(subject) {
  return String(subject || '').trim().toLowerCase();
}

/**
 * Returns unique subjects present in the timetable slots, sorted alphabetically,
 * preserving the first color seen for each subject.
 */
export function getUniqueSubjects(slots = []) {
  const map = new Map();
  for (const s of slots) {
    if (s?.slot_type === 'free') continue;
    const name = String(s?.subject || '').trim();
    if (!name) continue;
    const key = normalizeSubject(name);
    if (!map.has(key)) {
      map.set(key, { subject: name, color: s.color || '#435CC8' });
    }
  }
  return [...map.values()].sort((a, b) => a.subject.localeCompare(b.subject, 'it'));
}

export function getUniqueRooms(slots = []) {
  const seen = new Map();
  for (const s of slots) {
    if (s?.slot_type === 'free') continue;
    const room = String(s?.room || '').trim();
    if (!room) continue;
    const key = room.toLowerCase();
    if (!seen.has(key)) seen.set(key, room);
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b, 'it'));
}

export function findMatchingSubject(subjects = [], name = '') {
  const key = normalizeSubject(name);
  if (!key) return null;
  return subjects.find(s => normalizeSubject(s.subject) === key) || null;
}

export function filterSubjectSuggestions(subjects = [], query = '') {
  const q = normalizeSubject(query);
  if (!q) return subjects;
  const exact = subjects.some(s => normalizeSubject(s.subject) === q);
  if (exact) return subjects;
  return subjects.filter(s => normalizeSubject(s.subject).includes(q));
}

/**
 * Returns all materials required for a given slot (subject, day, hour).
 * A material matches if:
 * - its normalized subject matches the slot subject, AND
 * - either material.day is empty/null (applies to every lesson of that subject),
 *   OR material.day === day AND (material.hour == null || Number(material.hour) === Number(hour)).
 */
export function getMaterialsForSlot({ subject, day, hour, materials = [] }) {
  const subjKey = normalizeSubject(subject);
  if (!subjKey) return [];

  return materials.filter(m => {
    if (normalizeSubject(m.subject) !== subjKey) return false;
    if (!m.day) return true;
    if (m.day !== day) return false;
    if (m.hour !== null && m.hour !== undefined && m.hour !== '') {
      return Number(m.hour) === Number(hour);
    }
    return true;
  });
}

/**
 * Builds the deduplicated packing checklist for a specific calendar date.
 * - Skips the whole day if it falls inside a vacation or is not a school day.
 * - Skips hidden hours, empty/free slots, and hours covered by a substitution.
 * - Deduplicates identical material items appearing in multiple hours of the same day.
 */
export function buildPackingListForDay({
  dateIso,
  dayName,
  settings,
  slots = [],
  substitutions = [],
  vacations = [],
  hiddenHours = [],
  materials = [],
  packedItems = [],
  extraHours = 0,
}) {
  const schoolDays = settings?.schoolDays || [];
  const isSchoolDay = schoolDays.includes(dayName);
  const vacation = vacations.find(v => dateIso >= v.start_date && dateIso <= v.end_date) || null;

  if (!isSchoolDay || vacation) {
    return {
      isSchoolDay,
      vacation,
      items: [],
      total: 0,
      packedCount: 0,
      allPacked: false,
    };
  }

  const hoursPerDay = settings?.hoursPerDay || 6;
  const maxHour = Math.min(hoursPerDay + extraHours, 10);
  const packedSet = new Set(
    packedItems
      .filter(p => p.pack_date === dateIso && p.packed)
      .map(p => Number(p.material_id))
  );

  const byMaterialId = new Map();

  for (let hour = 1; hour <= maxHour; hour++) {
    if (hiddenHours.includes(hour)) continue;
    const slot = slots.find(s => s.day === dayName && Number(s.hour) === hour);
    if (!slot || slot.slot_type === 'free' || !String(slot.subject || '').trim()) continue;

    // If a substitution replaces this hour on this exact date, skip the regular subject's gear.
    const hasSub = substitutions.some(
      s => s.day === dayName && s.sub_date === dateIso && Number(s.hour) <= hour && Number(s.hour_to || s.hour) >= hour
    );
    if (hasSub) continue;

    const matched = getMaterialsForSlot({
      subject: slot.subject,
      day: dayName,
      hour,
      materials,
    });

    for (const m of matched) {
      const existing = byMaterialId.get(m.id);
      if (existing) {
        if (!existing.hours.includes(hour)) existing.hours.push(hour);
      } else {
        byMaterialId.set(m.id, {
          ...m,
          subjectDisplay: slot.subject.trim(),
          color: slot.color || '#435CC8',
          hours: [hour],
          packed: packedSet.has(Number(m.id)),
        });
      }
    }
  }

  const items = [...byMaterialId.values()].sort(
    (a, b) => a.hours[0] - b.hours[0] || a.item.localeCompare(b.item, 'it')
  );
  const total = items.length;
  const packedCount = items.filter(i => i.packed).length;

  return {
    isSchoolDay,
    vacation: null,
    items,
    total,
    packedCount,
    allPacked: total > 0 && packedCount === total,
  };
}

export function formatMaterialScope(material, { prefixAll = 'Ogni lezione', prefixSlot = '' } = {}) {
  if (!material?.day) return prefixAll;
  const base = `${material.day}${material.hour ? ` · ${material.hour}ª ora` : ' · tutte le ore'}`;
  return prefixSlot ? `${prefixSlot}${base}` : base;
}

export function buildMaterialPayload({ subject, item, scope = 'all', day = null, hour = null }) {
  const cleanSubject = String(subject || '').trim();
  const cleanItem = String(item || '').trim();
  const isSlot = scope === 'slot' && Boolean(String(day || '').trim());
  const parsedHour = isSlot && hour !== null && hour !== undefined && hour !== ''
    ? Number(hour)
    : null;
  return {
    subject: cleanSubject,
    item: cleanItem,
    day: isSlot ? String(day).trim() : null,
    hour: Number.isFinite(parsedHour) && parsedHour > 0 ? parsedHour : null,
  };
}

export function applyMaterialUpdate(materials = [], updated) {
  if (!updated || updated.id == null) return materials;
  return materials.map(m => (Number(m.id) === Number(updated.id) ? { ...m, ...updated } : m));
}

export function groupMaterialsBySubject(materials = [], subjects = []) {
  const colorByKey = new Map(subjects.map(s => [normalizeSubject(s.subject), s.color]));
  const groups = new Map();
  for (const m of materials) {
    const key = normalizeSubject(m.subject);
    if (!key) continue;
    if (!groups.has(key)) {
      groups.set(key, {
        subject: m.subject,
        color: colorByKey.get(key) || '#435CC8',
        items: [],
      });
    }
    groups.get(key).items.push(m);
  }
  return [...groups.values()].sort((a, b) => a.subject.localeCompare(b.subject, 'it'));
}

function isActiveSchoolDate({ dateIso, day, schoolDays = [], vacations = [] }) {
  if (!schoolDays.includes(day)) return false;
  return !vacations.some(v => dateIso >= v.start_date && dateIso <= v.end_date);
}

/**
 * Finds the closest active school date (in `schoolDays` and not inside a vacation)
 * starting from `startDate` moving `direction` (+1 forward, -1 backward).
 */
export function findSchoolDayNear({
  startDate,
  direction = 1,
  settings,
  vacations = [],
  maxLookahead = 14,
}) {
  const schoolDays = settings?.schoolDays || [];
  if (schoolDays.length === 0 || !startDate) return null;

  for (let offset = 0; offset <= maxLookahead; offset++) {
    const candidate = offset === 0 ? startDate : addDays(startDate, offset * direction);
    const iso = toIso(candidate);
    const name = dayName(candidate);
    if (isActiveSchoolDate({ dateIso: iso, day: name, schoolDays, vacations })) {
      return { date: candidate, dateIso: iso, dayName: name };
    }
  }
  return null;
}

function materialDiffKey(entry) {
  return `${normalizeSubject(entry?.subject)}::${normalizeSubject(entry?.item)}`;
}

/**
 * Computes the backpack diff ("Cosa cambio") comparing what is currently in the bag
 * (`today`, or most recent school day if today is off/vacation) against what is needed next
 * (`tomorrow`, or next active school day if tomorrow is off/vacation).
 */
export function getDaySubjectsSummary({
  dateIso,
  dayName: targetDayName,
  settings,
  slots = [],
  substitutions = [],
  vacations = [],
  hiddenHours = [],
  extraHours = 0,
}) {
  const schoolDays = settings?.schoolDays || [];
  const isSchoolDay = schoolDays.includes(targetDayName);
  const vacation = vacations.find(v => dateIso >= v.start_date && dateIso <= v.end_date) || null;
  if (!isSchoolDay || vacation) {
    return { isSchoolDay, vacation, subjects: [] };
  }

  const hoursPerDay = settings?.hoursPerDay || 6;
  const maxHour = Math.min(hoursPerDay + extraHours, 10);
  const byKey = new Map();

  for (let hour = 1; hour <= maxHour; hour++) {
    if (hiddenHours.includes(hour)) continue;
    const slot = slots.find(s => s.day === targetDayName && Number(s.hour) === hour);
    if (!slot || slot.slot_type === 'free' || !String(slot.subject || '').trim()) continue;

    const hasSub = substitutions.some(
      s => s.day === targetDayName && s.sub_date === dateIso && Number(s.hour) <= hour && Number(s.hour_to || s.hour) >= hour
    );
    if (hasSub) continue;

    const subject = slot.subject.trim();
    const key = normalizeSubject(subject);
    const room = String(slot.room || '').trim();
    if (!byKey.has(key)) {
      byKey.set(key, {
        subjectKey: key,
        subject,
        color: slot.color || '#435CC8',
        hours: [hour],
        rooms: room ? [room] : [],
      });
    } else {
      const existing = byKey.get(key);
      if (!existing.hours.includes(hour)) existing.hours.push(hour);
      if (room && !existing.rooms.includes(room)) existing.rooms.push(room);
    }
  }

  const subjects = [...byKey.values()].sort(
    (a, b) => a.hours[0] - b.hours[0] || a.subject.localeCompare(b.subject, 'it')
  );
  return { isSchoolDay, vacation: null, subjects };
}

export function buildSubjectDiff({
  now = new Date(),
  from = null,
  to = null,
  settings,
  slots = [],
  substitutions = [],
  vacations = [],
  hiddenHours = [],
  extraHours = 0,
  materials = [],
}) {
  const todayDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const tomorrowDate = addDays(todayDate, 1);
  const todayIso = toIso(todayDate);
  const tomorrowIso = toIso(tomorrowDate);

  const resolvedFrom = from || (() => {
    const f = findSchoolDayNear({ startDate: todayDate, direction: -1, settings, vacations });
    return f ? { ...f, isToday: f.dateIso === todayIso } : null;
  })();

  const resolvedTo = to || (() => {
    const t = findSchoolDayNear({ startDate: tomorrowDate, direction: 1, settings, vacations });
    return t ? { ...t, isTomorrow: t.dateIso === tomorrowIso } : null;
  })();

  const fromSummary = resolvedFrom
    ? getDaySubjectsSummary({
        dateIso: resolvedFrom.dateIso,
        dayName: resolvedFrom.dayName,
        settings,
        slots,
        substitutions,
        vacations,
        hiddenHours,
        extraHours,
      })
    : { subjects: [] };

  const toSummary = resolvedTo
    ? getDaySubjectsSummary({
        dateIso: resolvedTo.dateIso,
        dayName: resolvedTo.dayName,
        settings,
        slots,
        substitutions,
        vacations,
        hiddenHours,
        extraHours,
      })
    : { subjects: [] };

  const matsForDaySubject = (subj, dayNameStr, hoursList = []) => {
    const seen = new Set();
    const out = [];
    for (const h of hoursList) {
      for (const m of getMaterialsForSlot({ subject: subj, day: dayNameStr, hour: h, materials })) {
        if (!seen.has(m.id)) {
          seen.add(m.id);
          out.push(m);
        }
      }
    }
    return out;
  };

  const fromMap = new Map(fromSummary.subjects.map(s => [s.subjectKey, s]));
  const toMap = new Map(toSummary.subjects.map(s => [s.subjectKey, s]));

  const toAdd = [];
  const repeated = [];

  for (const toSubj of toSummary.subjects) {
    const fromMatch = fromMap.get(toSubj.subjectKey);
    const mats = matsForDaySubject(toSubj.subject, resolvedTo?.dayName, toSubj.hours);
    if (fromMatch) {
      repeated.push({
        subjectKey: toSubj.subjectKey,
        subject: toSubj.subject,
        color: toSubj.color || fromMatch.color,
        fromHours: fromMatch.hours,
        toHours: toSubj.hours,
        rooms: toSubj.rooms,
        materials: mats,
      });
    } else {
      toAdd.push({
        subjectKey: toSubj.subjectKey,
        subject: toSubj.subject,
        color: toSubj.color,
        hours: toSubj.hours,
        toHours: toSubj.hours,
        rooms: toSubj.rooms,
        materials: mats,
      });
    }
  }

  const toRemove = [];
  for (const fromSubj of fromSummary.subjects) {
    if (!toMap.has(fromSubj.subjectKey)) {
      toRemove.push({
        subjectKey: fromSubj.subjectKey,
        subject: fromSubj.subject,
        color: fromSubj.color,
        hours: fromSubj.hours,
        fromHours: fromSubj.hours,
        rooms: fromSubj.rooms,
        materials: matsForDaySubject(fromSubj.subject, resolvedFrom?.dayName, fromSubj.hours),
      });
    }
  }

  const hasAny = toRemove.length > 0 || toAdd.length > 0 || repeated.length > 0;
  return {
    from: resolvedFrom,
    to: resolvedTo,
    toRemove,
    toAdd,
    repeated,
    hasAny,
    hasAnySchoolDays: Boolean(resolvedTo),
    noChanges: Boolean(resolvedTo) && toRemove.length === 0 && toAdd.length === 0 && repeated.length > 0,
  };
}

export function getSubjectDayStatus(subjectDiff, subject) {
  const key = normalizeSubject(subject);
  if (!subjectDiff || !key) return { status: 'none', entry: null };
  const rep = (subjectDiff.repeated || []).find(s => s.subjectKey === key);
  if (rep) return { status: 'repeated', entry: rep };
  const add = (subjectDiff.toAdd || []).find(s => s.subjectKey === key);
  if (add) return { status: 'add', entry: add };
  const rem = (subjectDiff.toRemove || []).find(s => s.subjectKey === key);
  if (rem) return { status: 'remove', entry: rem };
  return { status: 'none', entry: null };
}

export function getSubjectConsecutiveRepeats({
  subject,
  settings,
  slots = [],
  hiddenHours = [],
  extraHours = 0,
}) {
  const key = normalizeSubject(subject);
  const schoolDays = settings?.schoolDays || [];
  if (!key || schoolDays.length < 2) return [];

  const hoursPerDay = settings?.hoursPerDay || 6;
  const maxHour = Math.min(hoursPerDay + extraHours, 10);

  const dayHoursMap = schoolDays.map(day => {
    const hrs = [];
    for (let h = 1; h <= maxHour; h++) {
      if (hiddenHours.includes(h)) continue;
      const slot = slots.find(s => s.day === day && Number(s.hour) === h);
      if (slot && slot.slot_type !== 'free' && normalizeSubject(slot.subject) === key) {
        hrs.push(h);
      }
    }
    return { day, hours: hrs };
  });

  const pairs = [];
  for (let i = 0; i < dayHoursMap.length - 1; i++) {
    const cur = dayHoursMap[i];
    const next = dayHoursMap[i + 1];
    if (cur.hours.length > 0 && next.hours.length > 0) {
      pairs.push({
        fromDay: cur.day,
        toDay: next.day,
        fromHours: cur.hours,
        toHours: next.hours,
      });
    }
  }
  return pairs;
}

export function buildBackpackDiff({
  now = new Date(),
  settings,
  slots = [],
  substitutions = [],
  vacations = [],
  hiddenHours = [],
  materials = [],
  packedItems = [],
  extraHours = 0,
}) {
  const todayDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const tomorrowDate = addDays(todayDate, 1);
  const todayIso = toIso(todayDate);
  const tomorrowIso = toIso(tomorrowDate);

  const fromFound = findSchoolDayNear({
    startDate: todayDate,
    direction: -1,
    settings,
    vacations,
  });
  const toFound = findSchoolDayNear({
    startDate: tomorrowDate,
    direction: 1,
    settings,
    vacations,
  });

  const from = fromFound
    ? { ...fromFound, isToday: fromFound.dateIso === todayIso }
    : null;
  const to = toFound
    ? { ...toFound, isTomorrow: toFound.dateIso === tomorrowIso }
    : null;

  const emptyPacking = { items: [], total: 0, packedCount: 0, allPacked: false };

  const fromPacking = from
    ? buildPackingListForDay({
        dateIso: from.dateIso,
        dayName: from.dayName,
        settings,
        slots,
        substitutions,
        vacations,
        hiddenHours,
        materials,
        packedItems,
        extraHours,
      })
    : emptyPacking;

  const toPacking = to
    ? buildPackingListForDay({
        dateIso: to.dateIso,
        dayName: to.dayName,
        settings,
        slots,
        substitutions,
        vacations,
        hiddenHours,
        materials,
        packedItems,
        extraHours,
      })
    : emptyPacking;

  const fromBuckets = new Map();
  for (const item of fromPacking.items) {
    const k = materialDiffKey(item);
    if (!fromBuckets.has(k)) fromBuckets.set(k, []);
    fromBuckets.get(k).push(item);
  }

  const toAdd = [];
  const keep = [];

  for (const toItem of toPacking.items) {
    const k = materialDiffKey(toItem);
    const matches = fromBuckets.get(k);
    if (matches && matches.length > 0) {
      const fromMatch = matches.shift();
      keep.push({
        ...toItem,
        fromHours: fromMatch.hours,
      });
    } else {
      toAdd.push(toItem);
    }
  }

  const toRemove = [];
  for (const remaining of fromBuckets.values()) {
    for (const item of remaining) {
      toRemove.push(item);
    }
  }
  toRemove.sort((a, b) => a.hours[0] - b.hours[0] || a.item.localeCompare(b.item, 'it'));

  const subjectDiff = buildSubjectDiff({
    now,
    from,
    to,
    settings,
    slots,
    substitutions,
    vacations,
    hiddenHours,
    extraHours,
    materials,
  });

  return {
    from,
    to,
    toRemove,
    toAdd,
    keep,
    subjects: subjectDiff,
    hasAnySchoolDays: Boolean(to),
    noChanges: Boolean(to) && toRemove.length === 0 && toAdd.length === 0 && keep.length > 0,
  };
}

export function getDiffSubjects(diff) {
  if (!diff) return [];
  const map = new Map();
  const touch = (entry, bucket) => {
    const subj = String(entry?.subjectDisplay || entry?.subject || '').trim();
    if (!subj) return;
    const key = normalizeSubject(subj);
    if (!map.has(key)) {
      map.set(key, {
        subject: subj,
        color: entry?.color || '#435CC8',
        removeCount: 0,
        addCount: 0,
        keepCount: 0,
      });
    }
    map.get(key)[bucket] += 1;
  };
  for (const item of diff.toRemove || []) touch(item, 'removeCount');
  for (const item of diff.toAdd || []) touch(item, 'addCount');
  for (const item of diff.keep || []) touch(item, 'keepCount');
  return [...map.values()].sort((a, b) => a.subject.localeCompare(b.subject, 'it'));
}

export function filterBackpackDiffBySubject(diff, subjectFilter = 'all') {
  if (!diff) return diff;
  const clean = normalizeSubject(subjectFilter);
  if (!clean || clean === 'all') return diff;
  const matches = (entry) => normalizeSubject(entry?.subjectDisplay || entry?.subject) === clean;
  const toRemove = (diff.toRemove || []).filter(matches);
  const toAdd = (diff.toAdd || []).filter(matches);
  const keep = (diff.keep || []).filter(matches);
  return {
    ...diff,
    toRemove,
    toAdd,
    keep,
    noChanges: Boolean(diff.to) && toRemove.length === 0 && toAdd.length === 0 && keep.length > 0,
  };
}

export function groupBackpackDiffBySubject(diff) {
  if (!diff) return [];
  const map = new Map();
  const ensure = (entry) => {
    const subj = String(entry?.subjectDisplay || entry?.subject || '').trim();
    const key = normalizeSubject(subj);
    if (!key) return null;
    if (!map.has(key)) {
      map.set(key, {
        subject: subj,
        color: entry?.color || '#435CC8',
        toRemove: [],
        toAdd: [],
        keep: [],
      });
    }
    return map.get(key);
  };
  for (const item of diff.toRemove || []) {
    const g = ensure(item);
    if (g) g.toRemove.push(item);
  }
  for (const item of diff.toAdd || []) {
    const g = ensure(item);
    if (g) g.toAdd.push(item);
  }
  for (const item of diff.keep || []) {
    const g = ensure(item);
    if (g) g.keep.push(item);
  }
  return [...map.values()].sort((a, b) => a.subject.localeCompare(b.subject, 'it'));
}

export function getSubjectDiffSummary(diff, subject) {
  const empty = { status: 'none', toRemove: [], toAdd: [], keep: [] };
  if (!diff || !subject) return empty;
  const filtered = filterBackpackDiffBySubject(diff, subject);
  const r = filtered.toRemove || [];
  const a = filtered.toAdd || [];
  const k = filtered.keep || [];
  if (r.length === 0 && a.length === 0 && k.length === 0) return empty;
  if (r.length > 0 && a.length === 0 && k.length === 0) return { status: 'remove', toRemove: r, toAdd: a, keep: k };
  if (a.length > 0 && r.length === 0 && k.length === 0) return { status: 'add', toRemove: r, toAdd: a, keep: k };
  if (k.length > 0 && r.length === 0 && a.length === 0) return { status: 'keep', toRemove: r, toAdd: a, keep: k };
  return { status: 'mixed', toRemove: r, toAdd: a, keep: k };
}

export function diffRemovedStorageKey(fromDateIso, toDateIso) {
  if (!fromDateIso || !toDateIso) return null;
  return `zaino_diff_removed_${fromDateIso}_${toDateIso}`;
}

export function readDiffRemovedIds(fromDateIso, toDateIso) {
  const key = diffRemovedStorageKey(fromDateIso, toDateIso);
  if (!key || typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.map(Number).filter(Number.isFinite) : [];
  } catch {
    return [];
  }
}

export function writeDiffRemovedIds(fromDateIso, toDateIso, ids = []) {
  const key = diffRemovedStorageKey(fromDateIso, toDateIso);
  if (!key || typeof window === 'undefined') return;
  try {
    if (ids.length === 0) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, JSON.stringify(ids));
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function subjectDiffStorageKey(fromDateIso, toDateIso) {
  if (!fromDateIso || !toDateIso) return null;
  return `zaino_subject_diff_${fromDateIso}_${toDateIso}`;
}

export function readSubjectDiffState(fromDateIso, toDateIso) {
  const empty = { removed: [], added: [], confirmed: [] };
  const key = subjectDiffStorageKey(fromDateIso, toDateIso);
  if (!key || typeof window === 'undefined') return empty;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return empty;
    const parsed = JSON.parse(raw);
    return {
      removed: Array.isArray(parsed?.removed) ? parsed.removed.map(normalizeSubject).filter(Boolean) : [],
      added: Array.isArray(parsed?.added) ? parsed.added.map(normalizeSubject).filter(Boolean) : [],
      confirmed: Array.isArray(parsed?.confirmed) ? parsed.confirmed.map(normalizeSubject).filter(Boolean) : [],
    };
  } catch {
    return empty;
  }
}

export function writeSubjectDiffState(fromDateIso, toDateIso, state) {
  const key = subjectDiffStorageKey(fromDateIso, toDateIso);
  if (!key || typeof window === 'undefined') return;
  const clean = {
    removed: [...new Set((state?.removed || []).map(normalizeSubject).filter(Boolean))],
    added: [...new Set((state?.added || []).map(normalizeSubject).filter(Boolean))],
    confirmed: [...new Set((state?.confirmed || []).map(normalizeSubject).filter(Boolean))],
  };
  try {
    if (clean.removed.length === 0 && clean.added.length === 0 && clean.confirmed.length === 0) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, JSON.stringify(clean));
    }
  } catch {
    // Ignore storage quota errors
  }
}


