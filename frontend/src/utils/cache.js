export const TIMETABLE_CACHE_KEY = 'timetable_cache';

function getDefaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function readTimetableCache(username = null, storage = getDefaultStorage()) {
  if (!storage) return null;
  try {
    const raw = storage.getItem(TIMETABLE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;

    if (parsed.version === 2) {
      if (username && parsed.username && parsed.username !== username) {
        return null;
      }
      const data = parsed.data;
      return data && typeof data === 'object' && data.settings ? data : null;
    }

    // Legacy unwrapped format fallback
    return parsed.settings ? parsed : null;
  } catch {
    return null;
  }
}

export function writeTimetableCache(username = null, data, storage = getDefaultStorage()) {
  if (!storage || !data || typeof data !== 'object' || !data.settings) return false;
  try {
    storage.setItem(
      TIMETABLE_CACHE_KEY,
      JSON.stringify({
        version: 2,
        username: username || null,
        cachedAt: Date.now(),
        data,
      })
    );
    return true;
  } catch {
    return false;
  }
}

export function clearTimetableCache(storage = getDefaultStorage()) {
  if (!storage) return;
  try {
    storage.removeItem(TIMETABLE_CACHE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function isValidTimetableBundle(bundle) {
  return Boolean(
    bundle &&
    typeof bundle === 'object' &&
    !Array.isArray(bundle) &&
    bundle.settings &&
    typeof bundle.settings === 'object' &&
    Array.isArray(bundle.slots) &&
    Array.isArray(bundle.notes)
  );
}

export function shouldApplyServerBundle({ startVersion, currentVersion, bundle }) {
  if (!isValidTimetableBundle(bundle)) return false;
  return startVersion === currentVersion;
}

export function resolveInitialRoute({ token, cachedData }) {
  if (!token) {
    return { page: 'landing', needsBlockingFetch: false };
  }
  if (cachedData?.settings) {
    return {
      page: cachedData.settings.setupComplete ? 'timetable' : 'setup',
      needsBlockingFetch: false,
    };
  }
  return { page: 'loading', needsBlockingFetch: true };
}
