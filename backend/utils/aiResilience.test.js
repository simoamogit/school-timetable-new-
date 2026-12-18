const test = require('node:test');
const assert = require('node:assert/strict');
const {
  PRIMARY_GEMINI_MODEL,
  FALLBACK_GEMINI_MODEL,
  classifyAiError,
  sanitizeContentsForModelSwitch,
  withTimeout,
  executeWithModelFallback,
} = require('./aiResilience');

test('classifyAiError detects 503 high demand JSON errors and formats Italian message', () => {
  const apiErr = new Error(
    'ApiError: {"error":{"code":503,"message":"This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.","status":"UNAVAILABLE"}}'
  );
  const info = classifyAiError(apiErr);
  assert.equal(info.isHighDemand, true);
  assert.equal(info.isRetryable, true);
  assert.equal(info.httpStatus, 503);
  assert.match(info.friendlyMessage, /molto richiesto/i);
  assert.doesNotMatch(info.friendlyMessage, /high demand/i);
});

test('classifyAiError does not retry invalid API key errors', () => {
  const err = new Error('{"error":{"code":400,"message":"API_KEY_INVALID: API key not valid"}}');
  const info = classifyAiError(err);
  assert.equal(info.isAuthInvalid, true);
  assert.equal(info.isRetryable, false);
  assert.match(info.friendlyMessage, /Chiave API Gemini/);
});

test('executeWithModelFallback retries transient high demand and falls back from fast primary to fallback model', async () => {
  assert.equal(PRIMARY_GEMINI_MODEL, 'gemini-3.5-flash-lite');
  assert.equal(FALLBACK_GEMINI_MODEL, 'gemini-helium');

  const seen = [];
  const statuses = [];
  const highDemandErr = Object.assign(
    new Error('This model is currently experiencing high demand.'),
    { status: 503 }
  );

  const result = await executeWithModelFallback({
    models: [PRIMARY_GEMINI_MODEL, FALLBACK_GEMINI_MODEL],
    maxAttemptsPerModel: 2,
    baseDelayMs: 1,
    sleepFn: async () => {},
    onStatus: s => statuses.push(s),
    runAttempt: async ({ model, attempt }) => {
      seen.push(`${model}:${attempt}`);
      if (model === PRIMARY_GEMINI_MODEL) throw highDemandErr;
      return `ok-from-${model}`;
    },
  });

  assert.equal(result, `ok-from-${FALLBACK_GEMINI_MODEL}`);
  assert.deepEqual(seen, [
    `${PRIMARY_GEMINI_MODEL}:0`,
    `${PRIMARY_GEMINI_MODEL}:1`,
    `${FALLBACK_GEMINI_MODEL}:0`,
  ]);
  assert.equal(statuses.length, 2);
  assert.match(statuses[1], /riserva/i);
});

test('executeWithModelFallback stops immediately when canRetryAfterError returns false', async () => {
  let calls = 0;
  await assert.rejects(
    () =>
      executeWithModelFallback({
        maxAttemptsPerModel: 3,
        baseDelayMs: 1,
        sleepFn: async () => {},
        canRetryAfterError: () => false,
        runAttempt: async () => {
          calls += 1;
          throw Object.assign(new Error('This model is currently experiencing high demand.'), { status: 503 });
        },
      }),
    /high demand/i
  );
  assert.equal(calls, 1);
});

test('withTimeout rejects hanging promises with AI_TIMEOUT', async () => {
  const never = new Promise(() => {});
  await assert.rejects(
    () => withTimeout(never, 20, 'Timeout test'),
    err => err.code === 'AI_TIMEOUT' && /Timeout test/.test(err.message)
  );
});

test('sanitizeContentsForModelSwitch strips thought parts and thoughtSignature before fallback model', () => {
  const contents = [
    { role: 'user', parts: [{ text: 'Ciao' }] },
    {
      role: 'model',
      parts: [
        { text: 'Sto pensando...', thought: true },
        { functionCall: { name: 'add_task', args: {} }, thoughtSignature: 'sig_abc' },
      ],
    },
  ];
  const cleaned = sanitizeContentsForModelSwitch(contents);
  assert.equal(cleaned.length, 2);
  assert.equal(cleaned[1].parts.length, 1);
  assert.equal(cleaned[1].parts[0].functionCall.name, 'add_task');
  assert.equal('thoughtSignature' in cleaned[1].parts[0], false);
});
