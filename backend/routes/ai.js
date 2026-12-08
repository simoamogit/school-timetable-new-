const express = require('express');
const auth = require('../middleware/auth');
const rateLimit = require('../middleware/rateLimit');
const { fetchTimetableBundle } = require('../utils/timetableData');
const { buildSystemInstruction, getToolSpecs, executeToolCall } = require('../utils/aiTools');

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
    res.status(status).json({ error: friendly });
  }
});

module.exports = router;
