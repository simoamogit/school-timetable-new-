import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LAST_COMPITI_TAB_KEY,
  LAST_MAIN_VIEW_KEY,
  LAST_STATS_SECTION_KEY,
  VALID_COMPITI_TABS,
  VALID_MAIN_VIEWS,
  VALID_STATS_SECTIONS,
  readStoredTab,
  writeStoredTab,
} from './navigationState.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
  };
}

test('readStoredTab and writeStoredTab persist valid views and reject invalid values', () => {
  const storage = createMemoryStorage();

  assert.equal(readStoredTab(LAST_MAIN_VIEW_KEY, VALID_MAIN_VIEWS, storage), null);
  assert.equal(writeStoredTab(LAST_MAIN_VIEW_KEY, 'unknown_view', VALID_MAIN_VIEWS, storage), false);
  assert.equal(readStoredTab(LAST_MAIN_VIEW_KEY, VALID_MAIN_VIEWS, storage), null);

  assert.equal(writeStoredTab(LAST_MAIN_VIEW_KEY, 'stats', VALID_MAIN_VIEWS, storage), true);
  assert.equal(readStoredTab(LAST_MAIN_VIEW_KEY, VALID_MAIN_VIEWS, storage), 'stats');

  assert.equal(writeStoredTab(LAST_STATS_SECTION_KEY, 'grades', VALID_STATS_SECTIONS, storage), true);
  assert.equal(readStoredTab(LAST_STATS_SECTION_KEY, VALID_STATS_SECTIONS, storage), 'grades');

  assert.equal(writeStoredTab(LAST_COMPITI_TAB_KEY, 'done', VALID_COMPITI_TABS, storage), true);
  assert.equal(readStoredTab(LAST_COMPITI_TAB_KEY, VALID_COMPITI_TABS, storage), 'done');

  // Corrupt stored value returns null safely
  storage.setItem(LAST_STATS_SECTION_KEY, 'bogus');
  assert.equal(readStoredTab(LAST_STATS_SECTION_KEY, VALID_STATS_SECTIONS, storage), null);
});
