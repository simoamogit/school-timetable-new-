import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getPipDimensions,
  clampFloatingPosition,
  getDefaultPipPosition,
} from './floatingPosition';
import { parseSseBuffer, streamAssistantChat } from './sseStream';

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
