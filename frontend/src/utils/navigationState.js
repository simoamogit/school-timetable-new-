// Pure helpers + safe localStorage persistence for remembering active tabs across page reloads.

export const LAST_MAIN_VIEW_KEY = 'last_main_view';
export const LAST_STATS_SECTION_KEY = 'last_stats_section';
export const LAST_COMPITI_TAB_KEY = 'last_compiti_tab';

export const VALID_MAIN_VIEWS = ['today', 'tomorrow', 'week', 'tasks', 'backpack', 'stats'];
export const VALID_STATS_SECTIONS = ['overview', 'grades', 'absences'];
export const VALID_COMPITI_TABS = ['todo', 'done'];

/**
 * Legge un valore salvato in localStorage e lo restituisce solo se incluso in allowedValues.
 * In caso contrario restituisce null (per distinguere "mai salvato" dal fallback di default).
 */
export function readStoredTab(key, allowedValues = [], storage = (typeof localStorage !== 'undefined' ? localStorage : null)) {
  if (!storage || !key) return null;
  try {
    const raw = storage.getItem(key);
    if (!raw || !allowedValues.includes(raw)) return null;
    return raw;
  } catch {
    return null;
  }
}

/**
 * Salva il tab attivo in localStorage solo se rientra nei valori ammessi.
 */
export function writeStoredTab(key, value, allowedValues = [], storage = (typeof localStorage !== 'undefined' ? localStorage : null)) {
  if (!storage || !key || !allowedValues.includes(value)) return false;
  try {
    storage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}
