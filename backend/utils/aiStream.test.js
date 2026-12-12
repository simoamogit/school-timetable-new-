const test = require('node:test');
const assert = require('node:assert/strict');
const {
  formatSseEvent,
  extractGeminiChunk,
  mergeStreamedModelParts,
  consumeOpenAiSseBuffer,
  accumulateOpenAiToolCalls,
} = require('./aiStream');

test('formatSseEvent produces valid SSE frames', () => {
  const frame = formatSseEvent('delta', { delta: 'Ciao' });
  assert.equal(frame, 'event: delta\ndata: {"delta":"Ciao"}\n\n');
});

test('extractGeminiChunk separates thinking parts, visible text, and function calls', () => {
  const chunk = {
    candidates: [
      {
        content: {
          parts: [
            { text: 'Calcolo la media attuale...', thought: true },
            { text: 'Ti serve ' },
            { functionCall: { id: 'fc-1', name: 'add_grade', args: { subject: 'Matematica', value: '7+' } } },
          ],
        },
      },
    ],
  };
  const extracted = extractGeminiChunk(chunk);
  assert.equal(extracted.thinkingText, 'Calcolo la media attuale...');
  assert.equal(extracted.visibleText, 'Ti serve ');
  assert.equal(extracted.functionCalls.length, 1);
  assert.equal(extracted.functionCalls[0].name, 'add_grade');
});

test('mergeStreamedModelParts coalesces plain text while preserving thoughtSignature and functionCall parts', () => {
  let parts = [];
  parts = mergeStreamedModelParts(parts, [{ text: 'Ciao ' }]);
  parts = mergeStreamedModelParts(parts, [{ text: 'mondo!' }]);
  parts = mergeStreamedModelParts(parts, [{ functionCall: { name: 'add_note' }, thoughtSignature: 'sig123' }]);

  assert.equal(parts.length, 2);
  assert.equal(parts[0].text, 'Ciao mondo!');
  assert.equal(parts[1].thoughtSignature, 'sig123');
});

test('consumeOpenAiSseBuffer handles partial lines and accumulates tool calls cleanly', () => {
  const partial1 = 'data: {"choices":[{"delta":{"content":"Ec"}}]}\n\ndata: {"choices":[{"delta":{"tool_cal';
  const r1 = consumeOpenAiSseBuffer(partial1);
  assert.equal(r1.events.length, 1);
  assert.equal(r1.events[0].payload.choices[0].delta.content, 'Ec');

  const partial2 = r1.remainder + 'ls":[{"index":0,"id":"t1","function":{"name":"add_grade","arguments":"{\\"val"}}]}}]}\n\n';
  const r2 = consumeOpenAiSseBuffer(partial2);
  assert.equal(r2.events.length, 1);

  const partial3 = 'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"ue\\":7}"}}]}}]}\n\ndata: [DONE]\n\n';
  const r3 = consumeOpenAiSseBuffer(partial3);
  assert.equal(r3.events.length, 2);
  assert.equal(r3.events[1].done, true);

  const map = new Map();
  accumulateOpenAiToolCalls(map, r2.events[0].payload.choices[0].delta.tool_calls);
  accumulateOpenAiToolCalls(map, r3.events[0].payload.choices[0].delta.tool_calls);
  const tools = [...map.values()];
  assert.equal(tools.length, 1);
  assert.equal(tools[0].function.name, 'add_grade');
  assert.equal(tools[0].function.arguments, '{"value":7}');
});
