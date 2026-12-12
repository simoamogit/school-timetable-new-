const express = require('express');
const auth = require('../middleware/auth');
const rateLimit = require('../middleware/rateLimit');
const { fetchTimetableBundle } = require('../utils/timetableData');
const { buildSystemInstruction, getToolSpecs, executeToolCall } = require('../utils/aiTools');
const {
  formatSseEvent,
  extractGeminiChunk,
  mergeStreamedModelParts,
  consumeOpenAiSseBuffer,
  accumulateOpenAiToolCalls,
} = require('../utils/aiStream');

const router = express.Router();
router.use(auth);

function toGeminiFunctionDeclarations(Type) {
  return getToolSpecs().map(spec => ({
    name: spec.name,
    description: spec.description,
    parameters: {
      type: Type.OBJECT,
      properties: Object.fromEntries(
        Object.entries(spec.parameters.properties).map(([k, v]) => [
          k,
          { type: Type[v.type] || Type.STRING, description: v.description },
        ])
      ),
      required: spec.parameters.required,
    },
  }));
}

function toOpenAiTools() {
  return getToolSpecs().map(spec => ({
    type: 'function',
    function: {
      name: spec.name,
      description: spec.description,
      parameters: {
        type: 'object',
        properties: Object.fromEntries(
          Object.entries(spec.parameters.properties).map(([k, v]) => [
            k,
            { type: v.type.toLowerCase(), description: v.description },
          ])
        ),
        required: spec.parameters.required,
      },
    },
  }));
}

async function runGeminiAssistant({ userId, message, history, bundle }) {
  const { GoogleGenAI, Type } = await import('@google/genai');
  const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const systemInstruction = buildSystemInstruction(bundle);
  const functionDeclarations = toGeminiFunctionDeclarations(Type);

  const contents = [];
  for (const h of history.slice(-10)) {
    if (!h?.text) continue;
    contents.push({
      role: h.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: String(h.text).slice(0, 2000) }],
    });
  }
  contents.push({ role: 'user', parts: [{ text: message }] });

  const actions = [];
  let mutated = false;

  for (let round = 0; round < 4; round++) {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents,
      config: {
        systemInstruction,
        tools: [{ functionDeclarations }],
      },
    });

    const calls = response.functionCalls;
    const candidateContent = response.candidates?.[0]?.content;

    if (!calls || calls.length === 0) {
      return {
        reply: (response.text || '').trim() || (actions.length ? actions.join(' · ') : 'Fatto.'),
        actions,
        mutated,
        provider: 'gemini',
      };
    }

    if (candidateContent) {
      contents.push(candidateContent);
    }

    const responseParts = [];
    for (const call of calls) {
      const result = await executeToolCall(userId, call.name, call.args || {});
      if (result.mutated) mutated = true;
      if (result.summary) actions.push(result.summary);
      responseParts.push({
        functionResponse: {
          id: call.id,
          name: call.name,
          response: result,
        },
      });
    }

    contents.push({ role: 'user', parts: responseParts });
  }

  return {
    reply: actions.length ? `Fatto: ${actions.join('. ')}` : 'Operazione completata.',
    actions,
    mutated,
    provider: 'gemini',
  };
}

async function runGeminiAssistantStream({ userId, message, history, bundle, emit, isAborted }) {
  const { GoogleGenAI, Type } = await import('@google/genai');
  const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const systemInstruction = buildSystemInstruction(bundle);
  const functionDeclarations = toGeminiFunctionDeclarations(Type);

  const contents = [];
  for (const h of history.slice(-10)) {
    if (!h?.text) continue;
    contents.push({
      role: h.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: String(h.text).slice(0, 2000) }],
    });
  }
  contents.push({ role: 'user', parts: [{ text: message }] });

  const actions = [];
  let mutated = false;
  let fullReply = '';

  emit('status', { phase: 'thinking', label: 'Sto pensando...' });

  for (let round = 0; round < 4; round++) {
    if (isAborted()) return null;

    const stream = await ai.models.generateContentStream({
      model: 'gemini-4-hydrogen',
      contents,
      config: {
        systemInstruction,
        tools: [{ functionDeclarations }],
      },
    });

    let roundText = '';
    let collectedModelParts = [];
    const calls = [];
    let emittedThinking = false;

    for await (const chunk of stream) {
      if (isAborted()) return null;
      const extracted = extractGeminiChunk(chunk);
      if (extracted.parts.length > 0) {
        collectedModelParts = mergeStreamedModelParts(collectedModelParts, extracted.parts);
      }
      if (extracted.thinkingText) {
        if (!emittedThinking) {
          emittedThinking = true;
          emit('status', { phase: 'thinking', label: 'Ragionamento in corso...' });
        }
        emit('thinking', { delta: extracted.thinkingText });
      }
      if (extracted.visibleText) {
        roundText += extracted.visibleText;
        fullReply += extracted.visibleText;
        emit('delta', { delta: extracted.visibleText });
      }
      if (extracted.functionCalls.length > 0) {
        calls.push(...extracted.functionCalls);
      }
    }

    if (calls.length === 0) {
      const finalReply = fullReply.trim() || roundText.trim() || (actions.length ? actions.join(' · ') : 'Fatto.');
      return {
        reply: finalReply,
        actions,
        mutated,
        provider: 'gemini',
      };
    }

    if (collectedModelParts.length > 0) {
      contents.push({ role: 'model', parts: collectedModelParts });
    } else {
      contents.push({
        role: 'model',
        parts: calls.map(c => ({ functionCall: c })),
      });
    }

    emit('status', { phase: 'tool', label: 'Aggiorno i dati...' });
    const responseParts = [];
    for (const call of calls) {
      const result = await executeToolCall(userId, call.name, call.args || {});
      if (result.mutated) mutated = true;
      if (result.summary) {
        actions.push(result.summary);
        emit('action', { summary: result.summary });
      }
      responseParts.push({
        functionResponse: {
          id: call.id,
          name: call.name,
          response: result,
        },
      });
    }

    contents.push({ role: 'user', parts: responseParts });
    emit('status', { phase: 'writing', label: 'Scrivo la risposta...' });
  }

  return {
    reply: fullReply.trim() || (actions.length ? `Fatto: ${actions.join('. ')}` : 'Operazione completata.'),
    actions,
    mutated,
    provider: 'gemini',
  };
}

async function runLocalLlmAssistant({ userId, message, history, bundle }) {
  const baseUrl = String(process.env.LOCAL_LLM_URL || '').replace(/\/+$/, '');
  const model = process.env.LOCAL_LLM_MODEL || 'qwen2.5:7b';
  const systemInstruction = buildSystemInstruction(bundle);
  const tools = toOpenAiTools();

  const messages = [{ role: 'system', content: systemInstruction }];
  for (const h of history.slice(-10)) {
    if (!h?.text) continue;
    messages.push({
      role: h.role === 'assistant' ? 'assistant' : 'user',
      content: String(h.text).slice(0, 2000),
    });
  }
  messages.push({ role: 'user', content: message });

  const actions = [];
  let mutated = false;

  for (let round = 0; round < 4; round++) {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(process.env.LOCAL_LLM_API_KEY ? { Authorization: `Bearer ${process.env.LOCAL_LLM_API_KEY}` } : {}),
      },
      body: JSON.stringify({
        model,
        messages,
        tools,
        temperature: 0.2,
      }),
    });

    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Modello locale HTTP ${res.status}: ${txt.slice(0, 200)}`);
    }

    const data = await res.json();
    const msg = data.choices?.[0]?.message;
    if (!msg) break;

    const calls = msg.tool_calls;
    if (!calls || calls.length === 0) {
      return {
        reply: String(msg.content || '').trim() || (actions.length ? actions.join(' · ') : 'Fatto.'),
        actions,
        mutated,
        provider: 'local',
      };
    }

    messages.push(msg);
    for (const call of calls) {
      let args = {};
      try {
        args = typeof call.function?.arguments === 'string'
          ? JSON.parse(call.function.arguments)
          : (call.function?.arguments || {});
      } catch {
        args = {};
      }
      const result = await executeToolCall(userId, call.function?.name, args);
      if (result.mutated) mutated = true;
      if (result.summary) actions.push(result.summary);
      messages.push({
        role: 'tool',
        tool_call_id: call.id,
        content: JSON.stringify(result),
      });
    }
  }

  return {
    reply: actions.length ? `Fatto: ${actions.join('. ')}` : 'Operazione completata.',
    actions,
    mutated,
    provider: 'local',
  };
}

async function runLocalLlmAssistantStream({ userId, message, history, bundle, emit, isAborted }) {
  const baseUrl = String(process.env.LOCAL_LLM_URL || '').replace(/\/+$/, '');
  const model = process.env.LOCAL_LLM_MODEL || 'qwen2.5:7b';
  const systemInstruction = buildSystemInstruction(bundle);
  const tools = toOpenAiTools();

  const messages = [{ role: 'system', content: systemInstruction }];
  for (const h of history.slice(-10)) {
    if (!h?.text) continue;
    messages.push({
      role: h.role === 'assistant' ? 'assistant' : 'user',
      content: String(h.text).slice(0, 2000),
    });
  }
  messages.push({ role: 'user', content: message });

  const actions = [];
  let mutated = false;
  let fullReply = '';

  emit('status', { phase: 'thinking', label: 'Sto pensando...' });

  for (let round = 0; round < 4; round++) {
    if (isAborted()) return null;

    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(process.env.LOCAL_LLM_API_KEY ? { Authorization: `Bearer ${process.env.LOCAL_LLM_API_KEY}` } : {}),
      },
      body: JSON.stringify({
        model,
        messages,
        tools,
        temperature: 0.2,
        stream: true,
      }),
    });

    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Modello locale HTTP ${res.status}: ${txt.slice(0, 200)}`);
    }

    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('text/event-stream') || !res.body) {
      const data = await res.json();
      const msg = data.choices?.[0]?.message;
      const calls = msg?.tool_calls;
      if (!calls || calls.length === 0) {
        const text = String(msg?.content || '').trim();
        if (text) {
          fullReply += text;
          emit('delta', { delta: text });
        }
        return {
          reply: fullReply.trim() || (actions.length ? actions.join(' · ') : 'Fatto.'),
          actions,
          mutated,
          provider: 'local',
        };
      }
      messages.push(msg);
      emit('status', { phase: 'tool', label: 'Aggiorno i dati...' });
      for (const call of calls) {
        let args = {};
        try {
          args = typeof call.function?.arguments === 'string'
            ? JSON.parse(call.function.arguments)
            : (call.function?.arguments || {});
        } catch {
          args = {};
        }
        const result = await executeToolCall(userId, call.function?.name, args);
        if (result.mutated) mutated = true;
        if (result.summary) {
          actions.push(result.summary);
          emit('action', { summary: result.summary });
        }
        messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result) });
      }
      continue;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let sseBuffer = '';
    let roundText = '';
    const toolMap = new Map();

    while (true) {
      if (isAborted()) {
        reader.cancel().catch(() => {});
        return null;
      }
      const { value, done } = await reader.read();
      if (done) break;
      sseBuffer += decoder.decode(value, { stream: true });
      const { events, remainder } = consumeOpenAiSseBuffer(sseBuffer);
      sseBuffer = remainder;

      for (const evt of events) {
        if (evt.done) break;
        const delta = evt.payload?.choices?.[0]?.delta;
        if (!delta) continue;
        if (typeof delta.content === 'string' && delta.content.length > 0) {
          roundText += delta.content;
          fullReply += delta.content;
          emit('delta', { delta: delta.content });
        }
        if (Array.isArray(delta.tool_calls) && delta.tool_calls.length > 0) {
          accumulateOpenAiToolCalls(toolMap, delta.tool_calls);
        }
      }
    }

    const calls = [...toolMap.values()];
    if (calls.length === 0) {
      return {
        reply: fullReply.trim() || (actions.length ? actions.join(' · ') : 'Fatto.'),
        actions,
        mutated,
        provider: 'local',
      };
    }

    messages.push({ role: 'assistant', content: roundText || null, tool_calls: calls });
    emit('status', { phase: 'tool', label: 'Aggiorno i dati...' });
    for (const call of calls) {
      let args = {};
      try {
        args = typeof call.function?.arguments === 'string'
          ? JSON.parse(call.function.arguments)
          : (call.function?.arguments || {});
      } catch {
        args = {};
      }
      const result = await executeToolCall(userId, call.function?.name, args);
      if (result.mutated) mutated = true;
      if (result.summary) {
        actions.push(result.summary);
        emit('action', { summary: result.summary });
      }
      messages.push({
        role: 'tool',
        tool_call_id: call.id,
        content: JSON.stringify(result),
      });
    }
    emit('status', { phase: 'writing', label: 'Scrivo la risposta...' });
  }

  return {
    reply: fullReply.trim() || (actions.length ? `Fatto: ${actions.join('. ')}` : 'Operazione completata.'),
    actions,
    mutated,
    provider: 'local',
  };
}

function formatAiError(err) {
  let rawMsg = String(err?.message || 'Errore nella comunicazione con il modello AI');
  try {
    const parsed = JSON.parse(rawMsg);
    if (parsed?.error?.message) {
      rawMsg = parsed.error.message;
    }
  } catch {
    // keep rawMsg as-is when not JSON
  }
  const status = err?.status === 429 ? 429 : 502;
  const friendly = /API key not valid|API_KEY_INVALID/i.test(rawMsg)
    ? 'Chiave API Gemini non valida o mancante sul server. Verifica GEMINI_API_KEY o imposta LOCAL_LLM_URL.'
    : rawMsg;
  return { status, friendly };
}

const aiMinuteLimit = rateLimit({
  windowMs: 60_000,
  max: 12,
  keyGenerator: req => `ai-m:${req.user?.id || req.ip}`,
});
const aiHourlyLimit = rateLimit({
  windowMs: 60 * 60_000,
  max: 80,
  keyGenerator: req => `ai-h:${req.user?.id || req.ip}`,
});

router.post('/chat', aiMinuteLimit, aiHourlyLimit, async (req, res) => {
  const message = String(req.body?.message || '').trim();
  const history = Array.isArray(req.body?.history) ? req.body.history : [];

  if (!message) {
    return res.status(400).json({ error: 'Messaggio vuoto' });
  }
  if (message.length > 2000) {
    return res.status(400).json({ error: 'Messaggio troppo lungo (max 2000 caratteri)' });
  }

  const hasLocal = Boolean(process.env.LOCAL_LLM_URL);
  const hasGemini = Boolean(process.env.GEMINI_API_KEY);

  if (!hasLocal && !hasGemini) {
    return res.status(503).json({
      error: 'Assistente AI non configurato sul server. Imposta GEMINI_API_KEY (o LOCAL_LLM_URL per un PC locale con Ollama) nelle variabili d’ambiente.',
    });
  }

  try {
    const bundle = await fetchTimetableBundle(req.user.id, { runCleanupInBackground: false });
    const out = hasLocal
      ? await runLocalLlmAssistant({ userId: req.user.id, message, history, bundle })
      : await runGeminiAssistant({ userId: req.user.id, message, history, bundle });

    let updatedBundle = null;
    if (out.mutated) {
      updatedBundle = await fetchTimetableBundle(req.user.id, { runCleanupInBackground: false });
    }

    res.json({
      reply: out.reply,
      actions: out.actions,
      mutated: out.mutated,
      provider: out.provider,
      timetableData: updatedBundle,
    });
  } catch (err) {
    console.error('AI assistant error:', err);
    const { status, friendly } = formatAiError(err);
    res.status(status).json({ error: friendly });
  }
});

router.post('/chat/stream', aiMinuteLimit, aiHourlyLimit, async (req, res) => {
  const message = String(req.body?.message || '').trim();
  const history = Array.isArray(req.body?.history) ? req.body.history : [];

  if (!message) {
    return res.status(400).json({ error: 'Messaggio vuoto' });
  }
  if (message.length > 2000) {
    return res.status(400).json({ error: 'Messaggio troppo lungo (max 2000 caratteri)' });
  }

  const hasLocal = Boolean(process.env.LOCAL_LLM_URL);
  const hasGemini = Boolean(process.env.GEMINI_API_KEY);

  if (!hasLocal && !hasGemini) {
    return res.status(503).json({
      error: 'Assistente AI non configurato sul server. Imposta GEMINI_API_KEY (o LOCAL_LLM_URL per un PC locale con Ollama) nelle variabili d’ambiente.',
    });
  }

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') {
    res.flushHeaders();
  }

  let aborted = false;
  req.on('close', () => {
    aborted = true;
  });
  const isAborted = () => aborted || res.writableEnded;
  const emit = (event, data) => {
    if (isAborted()) return;
    res.write(formatSseEvent(event, data));
  };

  try {
    const bundle = await fetchTimetableBundle(req.user.id, { runCleanupInBackground: false });
    const out = hasLocal
      ? await runLocalLlmAssistantStream({ userId: req.user.id, message, history, bundle, emit, isAborted })
      : await runGeminiAssistantStream({ userId: req.user.id, message, history, bundle, emit, isAborted });

    if (!out || isAborted()) {
      if (!res.writableEnded) res.end();
      return;
    }

    let updatedBundle = null;
    if (out.mutated) {
      updatedBundle = await fetchTimetableBundle(req.user.id, { runCleanupInBackground: false });
    }

    emit('done', {
      reply: out.reply,
      actions: out.actions,
      mutated: out.mutated,
      provider: out.provider,
      timetableData: updatedBundle,
    });
    if (!res.writableEnded) res.end();
  } catch (err) {
    console.error('AI stream error:', err);
    const { friendly } = formatAiError(err);
    emit('error', { error: friendly });
    if (!res.writableEnded) res.end();
  }
});

module.exports = router;
