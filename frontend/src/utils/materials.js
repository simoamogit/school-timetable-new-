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

  return {
    from,
    to,
    toRemove,
    toAdd,
    keep,
    hasAnySchoolDays: Boolean(to),
    noChanges: Boolean(to) && toRemove.length === 0 && toAdd.length === 0 && keep.length > 0,
  };
}
