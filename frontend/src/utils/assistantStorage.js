export const NEW_CHAT_DRAFT_KEY = '__new__';

export function draftsStorageKey(username) {
  return `assistant_drafts_${username || 'user'}`;
}

export function chatsStorageKey(username) {
  return `assistant_chats_${username || 'user'}`;
}

export function activeChatStorageKey(username) {
  return `assistant_active_chat_${username || 'user'}`;
}

export function legacySessionChatKey(username) {
  return `assistant_chat_${username || 'user'}`;
}

function defaultStorage() {
  return typeof localStorage !== 'undefined' ? localStorage : null;
}

export function generateChatId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `chat_${crypto.randomUUID().replace(/-/g, '')}`;
  }
  return `chat_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function deriveChatTitle(messages) {
  if (!Array.isArray(messages)) return 'Nuova chat';
  const firstUser = messages.find(m => m?.role === 'user' && String(m?.text || '').trim());
  if (!firstUser) return 'Nuova chat';
  const compact = String(firstUser.text).replace(/\s+/g, ' ').trim();
  if (!compact) return 'Nuova chat';
  return compact.length > 48 ? `${compact.slice(0, 45).trimEnd()}...` : compact;
}

export function readDraftsMap(username, storage = defaultStorage()) {
  if (!storage) return {};
  try {
    const raw = storage.getItem(draftsStorageKey(username));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function readDraftForChat(username, chatId, storage = defaultStorage()) {
  const map = readDraftsMap(username, storage);
  const key = chatId || NEW_CHAT_DRAFT_KEY;
  return typeof map[key] === 'string' ? map[key] : '';
}

export function writeDraftForChat(username, chatId, text, storage = defaultStorage()) {
  if (!storage) return;
  try {
    const map = readDraftsMap(username, storage);
    const key = chatId || NEW_CHAT_DRAFT_KEY;
    const value = String(text ?? '');
    if (value.length === 0) {
      delete map[key];
    } else {
      map[key] = value;
    }
    if (Object.keys(map).length === 0) {
      storage.removeItem(draftsStorageKey(username));
    } else {
      storage.setItem(draftsStorageKey(username), JSON.stringify(map));
    }
  } catch {
    // ignore storage quota errors
  }
}

export function readActiveChatId(username, storage = defaultStorage()) {
  if (!storage) return null;
  try {
    const val = storage.getItem(activeChatStorageKey(username));
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

export function writeActiveChatId(username, chatId, storage = defaultStorage()) {
  if (!storage) return;
  try {
    if (!chatId) {
      storage.removeItem(activeChatStorageKey(username));
    } else {
      storage.setItem(activeChatStorageKey(username), String(chatId));
    }
  } catch {
    // ignore
  }
}

export function sanitizeMessagesForStorage(messages) {
  if (!Array.isArray(messages)) return [];
  return messages
    .filter(m => !m?.streaming)
    .slice(-60)
    .map(({ streaming, undoSnapshot, imagePreviews, ...rest }) => rest);
}

export function readSavedChats(username, storage = defaultStorage()) {
  if (!storage) return [];
  try {
    const raw = storage.getItem(chatsStorageKey(username));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(c => c && c.id && Array.isArray(c.messages))
      .map(c => ({
        id: String(c.id),
        title: String(c.title || deriveChatTitle(c.messages)),
        messages: sanitizeMessagesForStorage(c.messages),
        updatedAt: c.updatedAt || c.createdAt || new Date().toISOString(),
        createdAt: c.createdAt || c.updatedAt || new Date().toISOString(),
      }))
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
      .slice(0, 40);
  } catch {
    return [];
  }
}

export function writeSavedChats(username, chats, storage = defaultStorage()) {
  if (!storage) return;
  try {
    const clean = (Array.isArray(chats) ? chats : [])
      .slice(0, 40)
      .map(c => ({
        id: String(c.id),
        title: String(c.title || deriveChatTitle(c.messages)),
        messages: sanitizeMessagesForStorage(c.messages),
        updatedAt: c.updatedAt || new Date().toISOString(),
        createdAt: c.createdAt || c.updatedAt || new Date().toISOString(),
      }));
    storage.setItem(chatsStorageKey(username), JSON.stringify(clean));
  } catch {
    // ignore storage quota errors
  }
}

export function upsertChatInList(chats, nextChat) {
  const list = Array.isArray(chats) ? chats.filter(c => c && c.id !== nextChat.id) : [];
  const normalized = {
    id: String(nextChat.id),
    title: String(nextChat.title || deriveChatTitle(nextChat.messages)),
    messages: sanitizeMessagesForStorage(nextChat.messages),
    updatedAt: nextChat.updatedAt || new Date().toISOString(),
    createdAt: nextChat.createdAt || nextChat.updatedAt || new Date().toISOString(),
  };
  return [normalized, ...list]
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
    .slice(0, 40);
}

export function formatChatTimestamp(iso, now = new Date()) {
  if (!iso) return '';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  const sameDay = (a, b) =>
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();

  if (sameDay(dt, now)) {
    return dt.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(dt, yesterday)) {
    return 'Ieri';
  }
  return dt.toLocaleDateString('it-IT', { day: 'numeric', month: 'short' });
}
