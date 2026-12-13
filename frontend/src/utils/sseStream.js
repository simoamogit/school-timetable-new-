export function parseSseBuffer(buffer) {
  const normalized = String(buffer || '').replace(/\r\n/g, '\n');
  const parts = normalized.split('\n\n');
  const remainder = parts.pop() ?? '';
  const events = [];

  for (const block of parts) {
    const trimmed = block.trim();
    if (!trimmed) continue;
    let event = 'message';
    const dataLines = [];

    for (const line of trimmed.split('\n')) {
      if (line.startsWith('event:')) {
        event = line.slice(6).trim() || 'message';
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }

    if (dataLines.length === 0) continue;
    const rawData = dataLines.join('\n');
    try {
      events.push({ event, data: JSON.parse(rawData) });
    } catch {
      events.push({ event, data: rawData });
    }
  }

  return { events, remainder };
}

export async function streamAssistantChat({
  baseUrl,
  token,
  message,
  images = [],
  history,
  signal,
  onEvent,
  onUnauthorized,
  fetchImpl = globalThis.fetch,
}) {
  const payload = { message, history };
  if (Array.isArray(images) && images.length > 0) {
    payload.images = images.map(img => ({ mimeType: img.mimeType, data: img.data }));
  }

  const res = await fetchImpl(`${baseUrl}/ai/chat/stream`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(payload),
    signal,
  });

  if (res.status === 401) {
    onUnauthorized?.();
    throw new Error('Sessione scaduta. Effettua nuovamente l’accesso.');
  }

  if (!res.ok) {
    let errMsg = 'Impossibile contattare l’assistente AI.';
    try {
      const json = await res.json();
      if (json?.error) errMsg = json.error;
    } catch {
      // keep default error
    }
    throw new Error(errMsg);
  }

  if (!res.body || typeof res.body.getReader !== 'function') {
    const json = await res.json();
    onEvent?.({ event: 'done', data: json });
    return json;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finalDonePayload = null;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const { events, remainder } = parseSseBuffer(buffer);
    buffer = remainder;

    for (const evt of events) {
      if (evt.event === 'error') {
        throw new Error(evt.data?.error || 'Errore durante la generazione della risposta.');
      }
      if (evt.event === 'done') {
        finalDonePayload = evt.data;
      }
      onEvent?.(evt);
    }
  }

  if (buffer.trim()) {
    const { events } = parseSseBuffer(`${buffer}\n\n`);
    for (const evt of events) {
      if (evt.event === 'error') {
        throw new Error(evt.data?.error || 'Errore durante la generazione della risposta.');
      }
      if (evt.event === 'done') {
        finalDonePayload = evt.data;
      }
      onEvent?.(evt);
    }
  }

  return finalDonePayload;
}
