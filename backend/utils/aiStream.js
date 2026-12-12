function formatSseEvent(event, payload) {
  return `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
}

function extractGeminiChunk(chunk) {
  const parts = Array.isArray(chunk?.candidates?.[0]?.content?.parts)
    ? chunk.candidates[0].content.parts
    : [];

  let visibleText = '';
  let thinkingText = '';
  const functionCalls = [];

  for (const part of parts) {
    if (!part) continue;
    if (typeof part.text === 'string' && part.text.length > 0) {
      if (part.thought) {
        thinkingText += part.text;
      } else {
        visibleText += part.text;
      }
    }
    if (part.functionCall && part.functionCall.name) {
      functionCalls.push(part.functionCall);
    }
  }

  if (parts.length === 0) {
    if (typeof chunk?.text === 'string' && chunk.text.length > 0) {
      visibleText += chunk.text;
    }
    if (Array.isArray(chunk?.functionCalls)) {
      for (const fc of chunk.functionCalls) {
        if (fc?.name) functionCalls.push(fc);
      }
    }
  }

  return {
    visibleText,
    thinkingText,
    functionCalls,
    parts,
  };
}

function mergeStreamedModelParts(existingParts, chunkParts) {
  const out = [...existingParts];
  for (const part of chunkParts || []) {
    if (!part) continue;
    const isPlainText = typeof part.text === 'string' && !part.functionCall && !part.thoughtSignature;
    const prev = out[out.length - 1];
    if (
      isPlainText &&
      prev &&
      typeof prev.text === 'string' &&
      !prev.functionCall &&
      !prev.thoughtSignature &&
      Boolean(prev.thought) === Boolean(part.thought)
    ) {
      out[out.length - 1] = { ...prev, text: prev.text + part.text };
    } else {
      out.push(part);
    }
  }
  return out;
}

function consumeOpenAiSseBuffer(buffer) {
  const normalized = String(buffer || '').replace(/\r\n/g, '\n');
  const lastNewline = normalized.lastIndexOf('\n');
  if (lastNewline < 0) {
    return { events: [], remainder: normalized };
  }

  const complete = normalized.slice(0, lastNewline);
  const remainder = normalized.slice(lastNewline + 1);
  const events = [];

  for (const rawLine of complete.split('\n')) {
    const line = rawLine.trim();
    if (!line.startsWith('data:')) continue;
    const dataStr = line.slice(5).trim();
    if (!dataStr) continue;
    if (dataStr === '[DONE]') {
      events.push({ done: true });
      continue;
    }
    try {
      events.push({ done: false, payload: JSON.parse(dataStr) });
    } catch {
      // ignore malformed keepalive/partial lines
    }
  }

  return { events, remainder };
}

function accumulateOpenAiToolCalls(map, deltaToolCalls) {
  for (const tc of deltaToolCalls || []) {
    const idx = Number.isFinite(tc?.index) ? tc.index : 0;
    if (!map.has(idx)) {
      map.set(idx, {
        id: tc.id || `call_${idx}`,
        type: 'function',
        function: { name: '', arguments: '' },
      });
    }
    const entry = map.get(idx);
    if (tc.id) entry.id = tc.id;
    if (tc.function?.name) entry.function.name += tc.function.name;
    if (typeof tc.function?.arguments === 'string') {
      entry.function.arguments += tc.function.arguments;
    }
  }
}

module.exports = {
  formatSseEvent,
  extractGeminiChunk,
  mergeStreamedModelParts,
  consumeOpenAiSseBuffer,
  accumulateOpenAiToolCalls,
};
