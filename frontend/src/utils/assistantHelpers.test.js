import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getPipDimensions,
  clampFloatingPosition,
  getDefaultPipPosition,
} from './floatingPosition';
import { parseSseBuffer, streamAssistantChat } from './sseStream';
import {
  deriveChatTitle,
  readDraftForChat,
  writeDraftForChat,
  readSavedChats,
  writeSavedChats,
  upsertChatInList,
  readActiveChatId,
  writeActiveChatId,
  formatChatTimestamp,
} from './assistantStorage';

test('clampFloatingPosition constrains PiP coordinates strictly within viewport bounds', () => {
  const clampedNegative = clampFloatingPosition({
    x: -40,
    y: -15,
    width: 360,
    height: 420,
    viewportWidth: 1440,
    viewportHeight: 900,
  });
  assert.deepEqual(clampedNegative, { x: 12, y: 12 });

  const clampedOverflow = clampFloatingPosition({
    x: 2000,
    y: 1200,
    width: 360,
    height: 420,
    viewportWidth: 1440,
    viewportHeight: 900,
  });
  assert.deepEqual(clampedOverflow, { x: 1440 - 360 - 12, y: 900 - 420 - 12 });
});

test('getPipDimensions and getDefaultPipPosition adapt cleanly to mobile and desktop', () => {
  const mobileDim = getPipDimensions({ viewportWidth: 390, viewportHeight: 844 });
  assert.equal(mobileDim.width <= 368 && mobileDim.width >= 280, true);
  assert.equal(mobileDim.width + 24 <= 390, true);

  const mobilePos = getDefaultPipPosition({
    ...mobileDim,
    viewportWidth: 390,
    viewportHeight: 844,
  });
  assert.equal(mobilePos.x >= 12, true);
  assert.equal(mobilePos.y + mobileDim.height <= 844 - 12, true);
});

test('parseSseBuffer handles split chunks and multiple SSE event types cleanly', () => {
  const chunk1 = 'event: status\ndata: {"label":"Sto pensando..."}\n\nevent: del';
  const r1 = parseSseBuffer(chunk1);
  assert.equal(r1.events.length, 1);
  assert.deepEqual(r1.events[0], { event: 'status', data: { label: 'Sto pensando...' } });

  const chunk2 = `${r1.remainder}ta\ndata: {"delta":"Ciao "}\n\nevent: delta\ndata: {"delta":"Simone!"}\n\n`;
  const r2 = parseSseBuffer(chunk2);
  assert.equal(r2.events.length, 2);
  assert.equal(r2.events[0].data.delta, 'Ciao ');
  assert.equal(r2.events[1].data.delta, 'Simone!');
  assert.equal(r2.remainder, '');
});

test('streamAssistantChat streams incremental SSE events from ReadableStream', async () => {
  const encoder = new TextEncoder();
  const chunks = [
    encoder.encode('event: status\ndata: {"label":"Sto pensando..."}\n\n'),
    encoder.encode('event: delta\ndata: {"delta":"Ti serve "}\n\n'),
    encoder.encode('event: delta\ndata: {"delta":"7.5"}\n\nevent: done\ndata: {"reply":"Ti serve 7.5","actions":[],"mutated":false}\n\n'),
  ];
  let idx = 0;
  const fakeRes = {
    ok: true,
    status: 200,
    body: {
      getReader() {
        return {
          async read() {
            if (idx >= chunks.length) return { done: true, value: undefined };
            return { done: false, value: chunks[idx++] };
          },
        };
      },
    },
  };

  const received = [];
  const donePayload = await streamAssistantChat({
    baseUrl: '/api',
    token: 'jwt-123',
    message: 'Che voto mi serve?',
    history: [],
    fetchImpl: async () => fakeRes,
    onEvent: evt => received.push(evt),
  });

  assert.deepEqual(
    received.map(e => e.event),
    ['status', 'delta', 'delta', 'done']
  );
  assert.equal(donePayload.reply, 'Ti serve 7.5');
});

test('parseSseBuffer ignores SSE comment heartbeats and streamAssistantChat unblocks stalled streams', async () => {
  const parsed = parseSseBuffer(': ping\n\nevent: delta\ndata: {"delta":"Ok"}\n\n');
  assert.equal(parsed.events.length, 1);
  assert.deepEqual(parsed.events[0], { event: 'delta', data: { delta: 'Ok' } });

  let cancelled = false;
  const hangingRes = {
    ok: true,
    status: 200,
    body: {
      getReader() {
        return {
          read() {
            return new Promise(() => {});
          },
          async cancel() {
            cancelled = true;
          },
        };
      },
    },
  };

  await assert.rejects(
    () =>
      streamAssistantChat({
        baseUrl: '/api',
        token: 'jwt-123',
        message: 'Ciao',
        history: [],
        inactivityTimeoutMs: 25,
        fetchImpl: async () => hangingRes,
      }),
    err => err.code === 'AI_STREAM_TIMEOUT'
  );
  assert.equal(cancelled, true);
});

function createMemStorage() {
  const store = new Map();
  return {
    getItem: k => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: k => { store.delete(k); },
  };
}

test('assistantStorage persists unsent drafts per chat and clears cleanly when sent', () => {
  const storage = createMemStorage();
  writeDraftForChat('mario', null, 'Bozza non inviata ', storage);
  writeDraftForChat('mario', 'chat_1', 'Altro testo in chat 1', storage);

  assert.equal(readDraftForChat('mario', null, storage), 'Bozza non inviata ');
  assert.equal(readDraftForChat('mario', 'chat_1', storage), 'Altro testo in chat 1');

  // Clearing new chat draft leaves chat_1 draft untouched
  writeDraftForChat('mario', null, '', storage);
  assert.equal(readDraftForChat('mario', null, storage), '');
  assert.equal(readDraftForChat('mario', 'chat_1', storage), 'Altro testo in chat 1');
});

test('assistantStorage derives titles, sorts saved chats, and persists activeChatId', () => {
  const storage = createMemStorage();
  const title = deriveChatTitle([
    { role: 'user', text: '   Sposta la verifica   di matematica a venerdì prossimo per favore   ' },
  ]);
  assert.equal(title, 'Sposta la verifica di matematica a venerdì pr...');

  let list = [];
  list = upsertChatInList(list, {
    id: 'c_old',
    title: 'Vecchia',
    messages: [{ id: '1', role: 'user', text: 'Ciao' }],
    updatedAt: '2026-12-10T10:00:00.000Z',
  });
  list = upsertChatInList(list, {
    id: 'c_new',
    title: 'Recente',
    messages: [{ id: '2', role: 'user', text: 'Voti' }],
    updatedAt: '2026-12-12T12:00:00.000Z',
  });
  writeSavedChats('mario', list, storage);
  writeActiveChatId('mario', 'c_new', storage);

  const loaded = readSavedChats('mario', storage);
  assert.deepEqual(loaded.map(c => c.id), ['c_new', 'c_old']);
  assert.equal(readActiveChatId('mario', storage), 'c_new');
  assert.equal(formatChatTimestamp('2026-12-12T14:05:00.000Z', new Date('2026-12-12T15:00:00.000Z')).length > 0, true);
  assert.equal(formatChatTimestamp('2026-12-11T10:00:00.000Z', new Date('2026-12-12T15:00:00.000Z')), 'Ieri');
});
