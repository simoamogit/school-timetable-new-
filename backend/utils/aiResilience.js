const PRIMARY_GEMINI_MODEL = 'gemini-4-hydrogen';
const FALLBACK_GEMINI_MODEL = 'gemini-3.5-flash-lite';

function extractRawErrorDetails(err) {
  let rawMsg = String(err?.message || err || 'Errore nella comunicazione con il modello AI');
  let status = Number(err?.status || err?.code || 0) || 0;
  let apiStatus = String(err?.error?.status || '');

  // @google/genai sometimes embeds JSON inside err.message (e.g. "ApiError: {...}" or raw "{...}")
  const jsonStart = rawMsg.indexOf('{');
  if (jsonStart >= 0) {
    try {
      const parsed = JSON.parse(rawMsg.slice(jsonStart));
      if (parsed?.error) {
        if (parsed.error.message) rawMsg = String(parsed.error.message);
        if (!status && parsed.error.code) status = Number(parsed.error.code) || 0;
        if (!apiStatus && parsed.error.status) apiStatus = String(parsed.error.status);
      } else if (parsed?.message) {
        rawMsg = String(parsed.message);
      }
    } catch {
      // keep rawMsg as-is when embedded JSON isn't valid
    }
  }

  return { rawMsg, status, apiStatus };
}

function classifyAiError(err) {
  const { rawMsg, status, apiStatus } = extractRawErrorDetails(err);
  const lower = rawMsg.toLowerCase();
  const upperApiStatus = apiStatus.toUpperCase();

  const isAuthInvalid =
    status === 401
    || status === 403
    || upperApiStatus === 'PERMISSION_DENIED'
    || /api key not valid|api_key_invalid|permission_denied|unauthenticated/i.test(rawMsg);

  const isTimeout =
    err?.code === 'AI_TIMEOUT'
    || err?.name === 'TimeoutError'
    || upperApiStatus === 'DEADLINE_EXCEEDED'
    || status === 504
    || /timeout|timed out|deadline_exceeded|impiegando troppo tempo/i.test(lower);

  const isHighDemand =
    status === 503
    || upperApiStatus === 'UNAVAILABLE'
    || /high demand|overloaded|temporarily unavailable|spikes in demand|try again later|model is currently experiencing/i.test(lower);

  const isRateLimit =
    status === 429
    || upperApiStatus === 'RESOURCE_EXHAUSTED'
    || /resource_exhausted|rate limit|too many requests|quota/i.test(lower);

  const isServerTransient =
    status === 500
    || status === 502
    || upperApiStatus === 'INTERNAL'
    || /econnreset|etimedout|eai_again|socket hang up|fetch failed|network error|connection reset/i.test(lower);

  const isBadModel =
    status === 404
    || upperApiStatus === 'NOT_FOUND';

  const isRetryable = !isAuthInvalid && (isHighDemand || isRateLimit || isServerTransient || isTimeout || isBadModel);

  let httpStatus = 502;
  let friendlyMessage = rawMsg;

  if (isAuthInvalid) {
    httpStatus = 502;
    friendlyMessage = 'Chiave API Gemini non valida o mancante sul server. Verifica GEMINI_API_KEY o imposta LOCAL_LLM_URL.';
  } else if (isHighDemand) {
    httpStatus = 503;
    friendlyMessage = 'Il servizio AI è momentaneamente molto richiesto. Riprova tra qualche secondo.';
  } else if (isRateLimit) {
    httpStatus = 429;
    friendlyMessage = 'Limite temporaneo di richieste raggiunto sul modello AI. Attendi qualche secondo e riprova.';
  } else if (isTimeout) {
    httpStatus = 504;
    friendlyMessage = 'Il modello AI sta impiegando troppo tempo a rispondere. Riprova tra qualche secondo.';
  } else if (isServerTransient) {
    httpStatus = 502;
    friendlyMessage = 'Connessione temporaneamente instabile con il modello AI. Riprova tra qualche secondo.';
  }

  return {
    rawMsg,
    httpStatus,
    isAuthInvalid,
    isTimeout,
    isHighDemand,
    isRateLimit,
    isServerTransient,
    isBadModel,
    isRetryable,
    friendlyMessage,
  };
}

function sanitizeContentsForModelSwitch(contents) {
  if (!Array.isArray(contents)) return [];
  const cleaned = [];
  for (const turn of contents) {
    if (!turn || !Array.isArray(turn.parts)) continue;
    const nextParts = [];
    for (const part of turn.parts) {
      if (!part || part.thought) continue;
      if (Object.prototype.hasOwnProperty.call(part, 'thoughtSignature')) {
        const { thoughtSignature, ...rest } = part;
        nextParts.push(rest);
      } else {
        nextParts.push(part);
      }
    }
    if (nextParts.length > 0) {
      cleaned.push({ ...turn, parts: nextParts });
    }
  }
  return cleaned;
}

function createTimeoutError(message = 'Timeout nella risposta del modello AI') {
  const err = new Error(message);
  err.code = 'AI_TIMEOUT';
  err.name = 'TimeoutError';
  return err;
}

async function withTimeout(promiseOrValue, timeoutMs, message) {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return await promiseOrValue;
  }
  let timer = null;
  try {
    return await Promise.race([
      Promise.resolve(promiseOrValue),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(createTimeoutError(message)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function defaultSleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function executeWithModelFallback({
  models = [PRIMARY_GEMINI_MODEL, FALLBACK_GEMINI_MODEL],
  maxAttemptsPerModel = 2,
  baseDelayMs = 700,
  runAttempt,
  canRetryAfterError = () => true,
  onStatus = () => {},
  isAborted = () => false,
  sleepFn = defaultSleep,
}) {
  let lastErr = null;
  const modelList = Array.isArray(models) && models.length > 0 ? models : [PRIMARY_GEMINI_MODEL];

  for (let mIdx = 0; mIdx < modelList.length; mIdx++) {
    const model = modelList[mIdx];
    const isFallback = mIdx > 0;

    for (let attempt = 0; attempt < maxAttemptsPerModel; attempt++) {
      if (isAborted()) return null;
      try {
        return await runAttempt({ model, attempt, isFallback });
      } catch (err) {
        lastErr = err;
        if (isAborted()) return null;

        const info = classifyAiError(err);
        const allowRetry = info.isRetryable && canRetryAfterError(err, { model, attempt });
        if (!allowRetry) {
          throw err;
        }

        const hasMoreAttemptsThisModel = attempt + 1 < maxAttemptsPerModel;
        const hasFallbackModel = mIdx + 1 < modelList.length;

        if (hasMoreAttemptsThisModel) {
          onStatus(
            info.isHighDemand || info.isRateLimit
              ? 'Modello molto richiesto, riprovo...'
              : 'Connessione lenta, riprovo...'
          );
          const delayMs = Math.round(baseDelayMs * Math.pow(2, attempt));
          if (delayMs > 0) await sleepFn(delayMs);
          continue;
        }

        if (hasFallbackModel) {
          onStatus('Modello occupato, passo al modello veloce...');
          await sleepFn(Math.min(350, baseDelayMs));
          break;
        }

        throw err;
      }
    }
  }

  throw lastErr || new Error('Nessuna risposta ricevuta dal modello AI');
}

module.exports = {
  PRIMARY_GEMINI_MODEL,
  FALLBACK_GEMINI_MODEL,
  classifyAiError,
  sanitizeContentsForModelSwitch,
  createTimeoutError,
  withTimeout,
  executeWithModelFallback,
};
