import test from 'node:test';
import assert from 'node:assert/strict';
import {
  readTimetableCache,
  writeTimetableCache,
  clearTimetableCache,
  resolveInitialRoute,
  isValidTimetableBundle,
  shouldApplyServerBundle,
} from './cache.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: k => map.delete(k),
  };
}

test('writeTimetableCache and readTimetableCache scope cache per user and handle legacy format', () => {
  const storage = createMemoryStorage();
  const sample = {
    settings: { setupComplete: true, schoolDays: ['Lunedì'], hoursPerDay: 6 },
    slots: [{ day: 'Lunedì', hour: 1, subject: 'Matematica' }],
  };

  assert.equal(writeTimetableCache('simone', sample, storage), true);
  assert.deepEqual(readTimetableCache('simone', storage), sample);
  // Must not leak user A cache to user B
  assert.equal(readTimetableCache('altro_utente', storage), null);

  clearTimetableCache(storage);
  assert.equal(readTimetableCache('simone', storage), null);

  // Legacy unwrapped object still parses cleanly
  storage.setItem('timetable_cache', JSON.stringify(sample));
  assert.deepEqual(readTimetableCache('simone', storage), sample);

  // Corrupted JSON never throws
  storage.setItem('timetable_cache', '{broken');
  assert.equal(readTimetableCache('simone', storage), null);
});

test('resolveInitialRoute renders cached timetable immediately without blocking spinner', () => {
  assert.deepEqual(
    resolveInitialRoute({ token: null, cachedData: null }),
    { page: 'landing', needsBlockingFetch: false }
  );

  assert.deepEqual(
    resolveInitialRoute({ token: 'jwt', cachedData: null }),
    { page: 'loading', needsBlockingFetch: true }
  );

  assert.deepEqual(
    resolveInitialRoute({ token: 'jwt', cachedData: { settings: { setupComplete: false } } }),
    { page: 'setup', needsBlockingFetch: false }
  );

  assert.deepEqual(
    resolveInitialRoute({ token: 'jwt', cachedData: { settings: { setupComplete: true } } }),
    { page: 'timetable', needsBlockingFetch: false }
  );
});

test('shouldApplyServerBundle blocks stale sync overwrites and malformed payloads', () => {
  const validBundle = {
    settings: { setupComplete: true },
    slots: [],
    notes: [{ id: 1, content: 'Studio' }],
  };

  assert.equal(isValidTimetableBundle(validBundle), true);
  assert.equal(isValidTimetableBundle(null), false);
  assert.equal(isValidTimetableBundle('<!doctype html>'), false);
  assert.equal(isValidTimetableBundle({ error: 'offline', offline: true }), false);
  assert.equal(isValidTimetableBundle({ settings: {}, slots: [] }), false);

  // Matching mutation version -> apply
  assert.equal(
    shouldApplyServerBundle({ startVersion: 3, currentVersion: 3, bundle: validBundle }),
    true
  );

  // Local mutation happened while fetch was in flight -> reject stale server snapshot
  assert.equal(
    shouldApplyServerBundle({ startVersion: 3, currentVersion: 4, bundle: validBundle }),
    false
  );

  // Invalid bundle -> reject even when version matches
  assert.equal(
    shouldApplyServerBundle({ startVersion: 3, currentVersion: 3, bundle: { error: 'offline' } }),
    false
  );
});
