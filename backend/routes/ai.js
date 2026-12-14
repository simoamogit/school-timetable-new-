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
const {
  PRIMARY_GEMINI_MODEL,
  FALLBACK_GEMINI_MODEL,
  classifyAiError,
  sanitizeContentsForModelSwitch,
  withTimeout,
  executeWithModelFallback,
} = require('../utils/aiResilience');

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

const ALLOWED_IMAGE_MIME = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

function sanitizeImages(rawImages) {
  if (!Array.isArray(rawImages)) return [];
  const cleaned = [];
  for (const item of rawImages.slice(0, 3)) {
    if (!item || typeof item !== 'object') continue;
    let mimeType = String(item.mimeType || '').trim().toLowerCase();
    let data = String(item.data || '').trim();
    const dataUrlMatch = /^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(data);
    if (dataUrlMatch) {
      mimeType = dataUrlMatch[1].toLowerCase();
      data = dataUrlMatch[2];
    }
    if (mimeType === 'image/jpg') mimeType = 'image/jpeg';
    if (!ALLOWED_IMAGE_MIME.has(mimeType)) continue;
    data = data.replace(/\s+/g, '');
    if (!data || data.length > 5_600_000 || !/^[A-Za-z0-9+/=]+$/.test(data)) continue;
    cleaned.push({ mimeType, data });
  }
  return cleaned;
}

function buildGeminiContents(history, message, images = []) {
  const rawTurns = [];
  for (const h of (Array.isArray(history) ? history : []).slice(-10)) {
    const text = String(h?.text || '').trim();
    if (!text) continue;
    rawTurns.push({
      role: h.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: text.slice(0, 2000) }],
    });
  }

  const finalParts = [];
  if (message) {
    finalParts.push({ text: message });
  }
  for (const img of images) {
    finalParts.push({
      inlineData: {
        mimeType: img.mimeType,
        data: img.data,
      },
    });
  }
  rawTurns.push({ role: 'user', parts: finalParts });

  // Gemini expects the conversation to start with 'user' and prefers alternating roles
  while (rawTurns.length > 1 && rawTurns[0].role === 'model') {
    rawTurns.shift();
  }

  const contents = [];
  for (const turn of rawTurns) {
    const prev = contents[contents.length - 1];
    if (prev && prev.role === turn.role) {
      prev.parts.push(...turn.parts);
    } else {
      contents.push({ role: turn.role, parts: [...turn.parts] });
    }
  }
  return contents;
}

function buildOpenAiMessages(systemInstruction, history, message, images = []) {
  const messages = [{ role: 'system', content: systemInstruction }];
  for (const h of (Array.isArray(history) ? history : []).slice(-10)) {
    if (!h?.text) continue;
    messages.push({
      role: h.role === 'assistant' ? 'assistant' : 'user',
      content: String(h.text).slice(0, 2000),
    });
  }
  if (images.length > 0) {
    const parts = [];
    if (message) {
      parts.push({ type: 'text', text: message });
    }
    for (const img of images) {
      parts.push({
        type: 'image_url',
        image_url: { url: `data:${img.mimeType};base64,${img.data}` },
      });
    }
    messages.push({ role: 'user', content: parts });
  } else {
    messages.push({ role: 'user', content: message });
  }
  return messages;
}

function buildGeminiConfig({ model, systemInstruction, functionDeclarations, ThinkingLevel }) {
  const config = {
    systemInstruction,
    tools: [{ functionDeclarations }],
  };
  if (model === PRIMARY_GEMINI_MODEL && ThinkingLevel?.MEDIUM) {
    config.thinkingConfig = { thinkingLevel: ThinkingLevel.MEDIUM };
  }
  return config;
}

const GEMINI_STREAM_OPEN_TIMEOUT_MS = 25_000;
const GEMINI_STREAM_CHUNK_TIMEOUT_MS = 35_000;
const GEMINI_NON_STREAM_TIMEOUT_MS = 45_000;

async function runGeminiAssistant({ userId, message, images = [], history, bundle }) {
  const { GoogleGenAI, Type, ThinkingLevel } = await import('@google/genai');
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

  let contents = buildGeminiContents(history, message, images);
  let activeModels = [PRIMARY_GEMINI_MODEL, FALLBACK_GEMINI_MODEL];

  const actions = [];
  let mutated = false;

  for (let round = 0; round < 10; round++) {
    const response = await executeWithModelFallback({
      models: activeModels,
      maxAttemptsPerModel: 2,
      baseDelayMs: 700,
      runAttempt: async ({ model, isFallback }) => {
        if (isFallback) {
          activeModels = [model];
          contents = sanitizeContentsForModelSwitch(contents);
        }
        return await withTimeout(
          ai.models.generateContent({
            model,
            contents,
            config: buildGeminiConfig({ model, systemInstruction, functionDeclarations, ThinkingLevel }),
          }),
          GEMINI_NON_STREAM_TIMEOUT_MS,
          'Il modello AI sta impiegando troppo tempo a rispondere. Riprova.'
        );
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

async function runGeminiAssistantStream({ userId, message, images = [], history, bundle, emit, isAborted }) {
  const { GoogleGenAI, Type, ThinkingLevel } = await import('@google/genai');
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

  let contents = buildGeminiContents(history, message, images);
  let activeModels = [PRIMARY_GEMINI_MODEL, FALLBACK_GEMINI_MODEL];

  const actions = [];
  let mutated = false;
  let fullReply = '';

  emit('status', { phase: 'thinking', label: images.length ? 'Analizzo l’immagine...' : 'Sto pensando...' });

  for (let round = 0; round < 10; round++) {
    if (isAborted()) return null;

    let roundEmittedVisibleOrCalls = false;

    const roundOutcome = await executeWithModelFallback({
      models: activeModels,
      maxAttemptsPerModel: 2,
      baseDelayMs: 700,
      isAborted,
      canRetryAfterError: () => !roundEmittedVisibleOrCalls,
      onStatus: label => emit('status', { phase: 'thinking', label }),
      runAttempt: async ({ model, isFallback }) => {
        if (isFallback) {
          activeModels = [model];
          contents = sanitizeContentsForModelSwitch(contents);
        }

        const stream = await withTimeout(
          ai.models.generateContentStream({
            model,
            contents,
            config: buildGeminiConfig({ model, systemInstruction, functionDeclarations, ThinkingLevel }),
          }),
          GEMINI_STREAM_OPEN_TIMEOUT_MS,
          'Il modello AI sta impiegando troppo tempo a rispondere.'
        );

        let roundText = '';
        let collectedModelParts = [];
        const calls = [];
        let emittedThinking = false;

        const iterator = stream[Symbol.asyncIterator]();
        try {
          while (true) {
            if (isAborted()) return null;
            const step = await withTimeout(
              iterator.next(),
              GEMINI_STREAM_CHUNK_TIMEOUT_MS,
              'Il modello AI ha smesso di rispondere. Riprova tra qualche secondo.'
            );
            if (step.done) break;
            if (isAborted()) return null;

            const chunk = step.value;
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
              roundEmittedVisibleOrCalls = true;
              roundText += extracted.visibleText;
              fullReply += extracted.visibleText;
              emit('delta', { delta: extracted.visibleText });
            }
            if (extracted.functionCalls.length > 0) {
              roundEmittedVisibleOrCalls = true;
              calls.push(...extracted.functionCalls);
            }
          }
        } finally {
          if (typeof iterator.return === 'function') {
            iterator.return().catch(() => {});
          }
        }

        return { roundText, collectedModelParts, calls };
      },
    });

    if (!roundOutcome || isAborted()) return null;
    const { roundText, collectedModelParts, calls } = roundOutcome;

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

async function runLocalLlmAssistant({ userId, message, images = [], history, bundle }) {
  const baseUrl = String(process.env.LOCAL_LLM_URL || '').replace(/\/+$/, '');
  const model = process.env.LOCAL_LLM_MODEL || 'qwen2.5:7b';
  const systemInstruction = buildSystemInstruction(bundle);
  const tools = toOpenAiTools();

  const messages = buildOpenAiMessages(systemInstruction, history, message, images);

  const actions = [];
  let mutated = false;

  for (let round = 0; round < 10; round++) {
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

async function runLocalLlmAssistantStream({ userId, message, images = [], history, bundle, emit, isAborted }) {
  const baseUrl = String(process.env.LOCAL_LLM_URL || '').replace(/\/+$/, '');
  const model = process.env.LOCAL_LLM_MODEL || 'qwen2.5:7b';
  const systemInstruction = buildSystemInstruction(bundle);
  const tools = toOpenAiTools();

  const messages = buildOpenAiMessages(systemInstruction, history, message, images);

  const actions = [];
  let mutated = false;
  let fullReply = '';

  emit('status', { phase: 'thinking', label: images.length ? 'Analizzo l’immagine...' : 'Sto pensando...' });

  for (let round = 0; round < 10; round++) {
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
  const info = classifyAiError(err);
  return { status: info.httpStatus, friendly: info.friendlyMessage };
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

const DEFAULT_IMAGE_PROMPT = 'Analizza questa immagine e aiuta lo studente con il suo orario, compiti, verifiche o voti.';

router.post('/chat', aiMinuteLimit, aiHourlyLimit, async (req, res) => {
  const rawMessage = String(req.body?.message || '').trim();
  const rawImages = req.body?.images;
  const images = sanitizeImages(rawImages);
  const history = Array.isArray(req.body?.history) ? req.body.history : [];

  if (Array.isArray(rawImages) && rawImages.length > 0 && images.length === 0) {
    return res.status(400).json({ error: 'Formato immagine non valido o file troppo grande' });
  }
  if (!rawMessage && images.length === 0) {
    return res.status(400).json({ error: 'Messaggio vuoto' });
  }
  if (rawMessage.length > 2000) {
    return res.status(400).json({ error: 'Messaggio troppo lungo (max 2000 caratteri)' });
  }
  const message = rawMessage || DEFAULT_IMAGE_PROMPT;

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
      ? await runLocalLlmAssistant({ userId: req.user.id, message, images, history, bundle })
      : await runGeminiAssistant({ userId: req.user.id, message, images, history, bundle });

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
      ...(out.mutated ? { undoSnapshot: bundle } : {}),
    });
  } catch (err) {
    console.error('AI assistant error:', err);
    const { status, friendly } = formatAiError(err);
    res.status(status).json({ error: friendly });
  }
});

router.post('/chat/stream', aiMinuteLimit, aiHourlyLimit, async (req, res) => {
  const rawMessage = String(req.body?.message || '').trim();
  const rawImages = req.body?.images;
  const images = sanitizeImages(rawImages);
  const history = Array.isArray(req.body?.history) ? req.body.history : [];

  if (Array.isArray(rawImages) && rawImages.length > 0 && images.length === 0) {
    return res.status(400).json({ error: 'Formato immagine non valido o file troppo grande' });
  }
  if (!rawMessage && images.length === 0) {
    return res.status(400).json({ error: 'Messaggio vuoto' });
  }
  if (rawMessage.length > 2000) {
    return res.status(400).json({ error: 'Messaggio troppo lungo (max 2000 caratteri)' });
  }
  const message = rawMessage || DEFAULT_IMAGE_PROMPT;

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

  // Keep proxies and mobile cellular links alive while the model thinks
  const heartbeat = setInterval(() => {
    if (isAborted()) return;
    try {
      res.write(': ping\n\n');
    } catch {
      aborted = true;
    }
  }, 4000);

  try {
    const bundle = await fetchTimetableBundle(req.user.id, { runCleanupInBackground: false });
    const out = hasLocal
      ? await runLocalLlmAssistantStream({ userId: req.user.id, message, images, history, bundle, emit, isAborted })
      : await runGeminiAssistantStream({ userId: req.user.id, message, images, history, bundle, emit, isAborted });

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
      ...(out.mutated ? { undoSnapshot: bundle } : {}),
    });
    if (!res.writableEnded) res.end();
  } catch (err) {
    console.error('AI stream error:', err);
    const { friendly } = formatAiError(err);
    emit('error', { error: friendly });
    if (!res.writableEnded) res.end();
  } finally {
    clearInterval(heartbeat);
  }
});

router.post('/undo', async (req, res) => {
  const snapshot = req.body?.snapshot;
  if (
    !snapshot
    || typeof snapshot !== 'object'
    || !snapshot.settings
    || !Array.isArray(snapshot.slots)
    || !Array.isArray(snapshot.notes)
    || !Array.isArray(snapshot.substitutions)
  ) {
    return res.status(400).json({ error: 'Snapshot non valido per il ripristino' });
  }

  const s = snapshot.settings;
  const userId = req.user.id;
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    await client.query(
      'UPDATE user_settings SET school_days=$1, hours_per_day=$2, setup_complete=1 WHERE user_id=$3',
      [JSON.stringify(Array.isArray(s.schoolDays) ? s.schoolDays : []), Number(s.hoursPerDay) || 6, userId]
    );
    await client.query(
      'UPDATE user_settings SET hidden_hours=$1 WHERE user_id=$2',
      [JSON.stringify(Array.isArray(s.hiddenHours) ? s.hiddenHours : []), userId]
    );
    await client.query('UPDATE user_settings SET locked=$1 WHERE user_id=$2', [s.locked ? 1 : 0, userId]);
    if (s.theme === 'dark' || s.theme === 'light') {
      await client.query('UPDATE user_settings SET theme=$1 WHERE user_id=$2', [s.theme, userId]);
    }
    if (s.avatarColor) {
      await client.query('UPDATE user_settings SET avatar_color=$1 WHERE user_id=$2', [s.avatarColor, userId]);
    }
    if (s.bellSchedule !== undefined) {
      await client.query(
        'UPDATE user_settings SET bell_schedule=$1 WHERE user_id=$2',
        [JSON.stringify(s.bellSchedule || { default: [], byDay: {} }), userId]
      );
    }
    if (Number.isInteger(Number(s.maxAbsences)) && Number(s.maxAbsences) >= 1) {
      await client.query('UPDATE user_settings SET max_absences=$1 WHERE user_id=$2', [Number(s.maxAbsences), userId]);
    }

    await client.query('DELETE FROM packed_items WHERE user_id=$1', [userId]);
    await client.query('DELETE FROM materials WHERE user_id=$1', [userId]);
    await client.query('DELETE FROM slots WHERE user_id=$1', [userId]);
    await client.query('DELETE FROM notes WHERE user_id=$1', [userId]);
    await client.query('DELETE FROM substitutions WHERE user_id=$1', [userId]);
    await client.query('DELETE FROM vacations WHERE user_id=$1', [userId]);
    await client.query('DELETE FROM grades WHERE user_id=$1', [userId]);
    await client.query('DELETE FROM absences WHERE user_id=$1', [userId]);
    await client.query('DELETE FROM share_tokens WHERE user_id=$1', [userId]);

    for (const sl of snapshot.slots) {
      await client.query(
        `INSERT INTO slots (user_id, day, hour, subject, color, slot_type, room) VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (user_id, day, hour) DO UPDATE SET subject=EXCLUDED.subject, color=EXCLUDED.color, slot_type=EXCLUDED.slot_type, room=EXCLUDED.room`,
        [userId, sl.day, sl.hour, sl.subject || '', sl.color || '#2563eb', sl.slot_type || 'subject', sl.room || '']
      );
    }

    for (const n of snapshot.notes) {
      await client.query(
        'INSERT INTO notes (user_id, day, hour, content, note_date, kind, done, subject) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id',
        [userId, n.day, n.hour, n.content, n.note_date || null, n.kind || 'note', Boolean(n.done), n.subject || null]
      );
    }

    for (const sub of snapshot.substitutions) {
      await client.query(
        'INSERT INTO substitutions (user_id, day, hour, hour_to, substitute, sub_date, note) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id',
        [userId, sub.day, sub.hour, sub.hour_to || sub.hour, sub.substitute, sub.sub_date, sub.note || '']
      );
    }

    if (Array.isArray(snapshot.vacations)) {
      for (const v of snapshot.vacations) {
        await client.query(
          'INSERT INTO vacations (user_id, name, start_date, end_date, color) VALUES ($1,$2,$3,$4,$5) RETURNING id',
          [userId, v.name, v.start_date, v.end_date, v.color || '#7c3aed']
        );
      }
    }

    const materialIdMap = new Map();
    if (Array.isArray(snapshot.materials)) {
      for (const m of snapshot.materials) {
        const ins = await client.query(
          'INSERT INTO materials (user_id, subject, item, day, hour) VALUES ($1,$2,$3,$4,$5) RETURNING id',
          [userId, m.subject, m.item, m.day || null, m.hour ?? null]
        );
        if (m.id !== undefined && ins.rows[0]?.id !== undefined) {
          materialIdMap.set(Number(m.id), Number(ins.rows[0].id));
        }
      }
    }

    if (Array.isArray(snapshot.packedItems)) {
      for (const p of snapshot.packedItems) {
        const mappedMatId = materialIdMap.get(Number(p.material_id));
        if (!mappedMatId) continue;
        await client.query(
          `INSERT INTO packed_items (user_id, material_id, pack_date, packed) VALUES ($1,$2,$3,$4)
           ON CONFLICT (user_id, material_id, pack_date) DO UPDATE SET packed=EXCLUDED.packed`,
          [userId, mappedMatId, p.pack_date, Boolean(p.packed)]
        );
      }
    }

    if (Array.isArray(snapshot.grades)) {
      for (const g of snapshot.grades) {
        await client.query(
          'INSERT INTO grades (user_id, subject, value, weight, kind, grade_date, period, note) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *',
          [
            userId,
            g.subject,
            Number(g.value),
            Number(g.weight ?? 1),
            g.kind || 'scritto',
            g.grade_date,
            Number(g.period ?? 1),
            g.note || '',
          ]
        );
      }
    }

    if (Array.isArray(snapshot.absences)) {
      for (const a of snapshot.absences) {
        await client.query(
          'INSERT INTO absences (user_id, kind, absence_date, hours, subject, justified, note) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *',
          [
            userId,
            a.kind || 'absence',
            a.absence_date,
            Number(a.hours ?? 1),
            a.subject || '',
            Boolean(a.justified),
            a.note || '',
          ]
        );
      }
    }

    if (snapshot.shareToken && /^[a-f0-9]{16,64}$/.test(String(snapshot.shareToken))) {
      await client.query('INSERT INTO share_tokens (user_id, token) VALUES ($1, $2)', [userId, snapshot.shareToken]);
    }

    await client.query('COMMIT');
    const timetableData = await fetchTimetableBundle(userId, { runCleanupInBackground: false });
    res.json({ ok: true, timetableData });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('AI undo error:', err);
    res.status(500).json({ error: 'Impossibile ripristinare lo stato precedente' });
  } finally {
    client.release();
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
      ...(m?.isError ? { isError: true } : {}),
      ...(Number.isInteger(Number(m?.imageCount)) && Number(m.imageCount) > 0
        ? { imageCount: Math.min(3, Number(m.imageCount)) }
        : {}),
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
  const firstUserMsg = cleanMessages.find(m => m.role === 'user' && (m.text || m.imageCount))?.text || '';
  const rawTitle = String(req.body?.title || firstUserMsg || 'Foto allegata').trim();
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
