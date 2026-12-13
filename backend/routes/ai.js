const express = require('express');
const auth = require('../middleware/auth');
const rateLimit = require('../middleware/rateLimit');
const { pool } = require('../db/database');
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

function toGeminiSchema(Type, schema = {}) {
  const typeKey = String(schema.type || 'STRING').toUpperCase();
  const out = {
    type: Type[typeKey] || Type.STRING,
    ...(schema.description ? { description: schema.description } : {}),
  };
  if (typeKey === 'ARRAY' && schema.items) {
    out.items = toGeminiSchema(Type, schema.items);
  }
  if (typeKey === 'OBJECT' && schema.properties) {
    out.properties = Object.fromEntries(
      Object.entries(schema.properties).map(([k, v]) => [k, toGeminiSchema(Type, v)])
    );
    if (Array.isArray(schema.required) && schema.required.length > 0) {
      out.required = schema.required;
    }
  }
  return out;
}

function toGeminiFunctionDeclarations(Type) {
  return getToolSpecs().map(spec => ({
    name: spec.name,
    description: spec.description,
    parameters: toGeminiSchema(Type, spec.parameters),
  }));
}

function toOpenAiSchema(schema = {}) {
  const typeKey = String(schema.type || 'STRING').toLowerCase();
  const out = {
    type: typeKey,
    ...(schema.description ? { description: schema.description } : {}),
  };
  if (typeKey === 'array' && schema.items) {
    out.items = toOpenAiSchema(schema.items);
  }
  if (typeKey === 'object' && schema.properties) {
    out.properties = Object.fromEntries(
      Object.entries(schema.properties).map(([k, v]) => [k, toOpenAiSchema(v)])
    );
    if (Array.isArray(schema.required) && schema.required.length > 0) {
      out.required = schema.required;
    }
  }
  return out;
}

function toOpenAiTools() {
  return getToolSpecs().map(spec => ({
    type: 'function',
    function: {
      name: spec.name,
      description: spec.description,
      parameters: toOpenAiSchema(spec.parameters),
    },
  }));
}

function buildGeminiContents(history, message) {
  const rawTurns = [];
  for (const h of (Array.isArray(history) ? history : []).slice(-10)) {
    const text = String(h?.text || '').trim();
    if (!text) continue;
    rawTurns.push({
      role: h.role === 'assistant' ? 'model' : 'user',
      text: text.slice(0, 2000),
    });
  }
  rawTurns.push({ role: 'user', text: message });

  // Gemini expects the conversation to start with 'user' and prefers alternating roles
  while (rawTurns.length > 1 && rawTurns[0].role === 'model') {
    rawTurns.shift();
  }

  const contents = [];
  for (const turn of rawTurns) {
    const prev = contents[contents.length - 1];
    if (prev && prev.role === turn.role) {
      prev.parts.push({ text: turn.text });
    } else {
      contents.push({ role: turn.role, parts: [{ text: turn.text }] });
    }
  }
  return contents;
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

  const contents = buildGeminiContents(history, message);

  const actions = [];
  let mutated = false;

  for (let round = 0; round < 6; round++) {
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

  const contents = buildGeminiContents(history, message);

  const actions = [];
  let mutated = false;
  let fullReply = '';

  emit('status', { phase: 'thinking', label: 'Sto pensando...' });

  for (let round = 0; round < 6; round++) {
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

  for (let round = 0; round < 6; round++) {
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

  for (let round = 0; round < 6; round++) {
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
  req.on('aborted', () => {
    aborted = true;
  });
  res.on('close', () => {
    if (!res.writableFinished && !res.writableEnded) {
      aborted = true;
    }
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

    if (isAborted()) {
      if (!res.writableEnded) res.end();
      return;
    }
    if (!out) {
      emit('error', { error: 'Nessuna risposta ricevuta dal modello AI. Riprova.' });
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

// ── Saved AI Chat Conversations ──────────────────────────────────────────────
const CHAT_ID_RE = /^[a-zA-Z0-9_-]{4,80}$/;

function parseStoredMessages(raw) {
  try {
    const arr = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(arr)) return [];
    return arr.slice(-60).map(m => ({
      id: String(m?.id || ''),
      role: m?.role === 'user' ? 'user' : 'assistant',
      text: String(m?.text || '').slice(0, 8000),
      ...(m?.thinkingText ? { thinkingText: String(m.thinkingText).slice(0, 3000) } : {}),
      ...(Array.isArray(m?.actions) && m.actions.length > 0
        ? { actions: m.actions.slice(0, 20).map(a => String(a).slice(0, 300)) }
        : {}),
    }));
  } catch {
    return [];
  }
}

router.get('/chats', async (req, res) => {
  try {
    const r = await pool.query(
      'SELECT id, title, messages, updated_at, created_at FROM ai_chats WHERE user_id=$1 ORDER BY updated_at DESC LIMIT 40',
      [req.user.id]
    );
    res.json({
      chats: r.rows.map(row => ({
        id: row.id,
        title: row.title || 'Chat',
        messages: parseStoredMessages(row.messages),
        updatedAt: row.updated_at,
        createdAt: row.created_at,
      })),
    });
  } catch (err) {
    console.error('GET /ai/chats error:', err);
    res.status(500).json({ error: 'Impossibile caricare le chat salvate' });
  }
});

router.put('/chats/:id', async (req, res) => {
  const id = String(req.params.id || '').trim();
  if (!CHAT_ID_RE.test(id)) {
    return res.status(400).json({ error: 'ID chat non valido' });
  }
  const cleanMessages = parseStoredMessages(req.body?.messages);
  const firstUserMsg = cleanMessages.find(m => m.role === 'user' && m.text)?.text || '';
  const rawTitle = String(req.body?.title || firstUserMsg || 'Nuova chat').trim();
  const title = (rawTitle.slice(0, 80) || 'Nuova chat');

  try {
    const r = await pool.query(
      `INSERT INTO ai_chats (id, user_id, title, messages)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (id) DO UPDATE
         SET title = EXCLUDED.title,
             messages = EXCLUDED.messages,
             updated_at = NOW()
         WHERE ai_chats.user_id = EXCLUDED.user_id
       RETURNING id, title, messages, updated_at, created_at`,
      [id, req.user.id, title, JSON.stringify(cleanMessages)]
    );
    if (!r.rows[0]) {
      return res.status(404).json({ error: 'Chat non trovata' });
    }
    const row = r.rows[0];
    res.json({
      chat: {
        id: row.id,
        title: row.title,
        messages: parseStoredMessages(row.messages),
        updatedAt: row.updated_at,
        createdAt: row.created_at,
      },
    });
  } catch (err) {
    console.error('PUT /ai/chats error:', err);
    res.status(500).json({ error: 'Impossibile salvare la chat' });
  }
});

router.delete('/chats/:id', async (req, res) => {
  const id = String(req.params.id || '').trim();
  if (!CHAT_ID_RE.test(id)) {
    return res.status(400).json({ error: 'ID chat non valido' });
  }
  try {
    await pool.query('DELETE FROM ai_chats WHERE id=$1 AND user_id=$2 RETURNING id', [id, req.user.id]);
    res.json({ ok: true });
  } catch (err) {
    console.error('DELETE /ai/chats error:', err);
    res.status(500).json({ error: 'Impossibile eliminare la chat' });
  }
});

module.exports = router;
