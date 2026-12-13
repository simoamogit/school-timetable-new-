export const MAX_AI_IMAGES = 3;
export const MAX_RAW_IMAGE_BYTES = 15 * 1024 * 1024;
export const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

export function validateImageFile(file) {
  if (!file) return { ok: false, error: 'File mancante' };
  const type = String(file.type || '').toLowerCase();
  const name = String(file.name || '').toLowerCase();
  const isImageByType = type.startsWith('image/');
  const isImageByExt = /\.(png|jpe?g|webp|gif)$/i.test(name);
  if (!isImageByType && !isImageByExt) {
    return { ok: false, error: 'Seleziona un file immagine (PNG, JPG, WebP o GIF).' };
  }
  if (typeof file.size === 'number' && file.size > MAX_RAW_IMAGE_BYTES) {
    return { ok: false, error: 'Immagine troppo grande (max 15 MB).' };
  }
  return { ok: true, error: null };
}

export function resizeDimensions(width, height, maxSide = 1600) {
  const w = Number(width) || 0;
  const h = Number(height) || 0;
  if (w <= 0 || h <= 0) return { width: maxSide, height: maxSide };
  const longest = Math.max(w, h);
  if (longest <= maxSide) return { width: w, height: h };
  const scale = maxSide / longest;
  return {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale)),
  };
}

export function extractBase64FromDataUrl(dataUrl) {
  const match = /^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(String(dataUrl || '').trim());
  if (!match) return null;
  let mimeType = match[1].toLowerCase();
  if (mimeType === 'image/jpg') mimeType = 'image/jpeg';
  return {
    mimeType,
    data: match[2].replace(/\s+/g, ''),
  };
}

function readBlobAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Impossibile leggere l’immagine.'));
    reader.readAsDataURL(file);
  });
}

function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Formato immagine non leggibile dal browser.'));
    img.src = src;
  });
}

export async function processImageFile(file, { maxSide = 1600, quality = 0.84 } = {}) {
  const check = validateImageFile(file);
  if (!check.ok) {
    throw new Error(check.error);
  }

  const rawDataUrl = await readBlobAsDataUrl(file);
  const extractedRaw = extractBase64FromDataUrl(rawDataUrl);

  let finalDataUrl = rawDataUrl;
  let mimeType = extractedRaw?.mimeType || String(file.type || 'image/jpeg').toLowerCase();
  let data = extractedRaw?.data || '';

  if (typeof document !== 'undefined' && mimeType !== 'image/gif') {
    try {
      const img = await loadImageElement(rawDataUrl);
      const { width, height } = resizeDimensions(img.naturalWidth || img.width, img.naturalHeight || img.height, maxSide);
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        const compressed = canvas.toDataURL('image/jpeg', quality);
        const parsed = extractBase64FromDataUrl(compressed);
        if (parsed && (parsed.data.length < data.length || !ALLOWED_IMAGE_MIME_TYPES.has(mimeType))) {
          finalDataUrl = compressed;
          mimeType = parsed.mimeType;
          data = parsed.data;
        }
      }
    } catch {
      // Fall back to raw data URL if canvas processing fails
    }
  }

  if (!ALLOWED_IMAGE_MIME_TYPES.has(mimeType) || !data) {
    throw new Error('Formato immagine non supportato (usa PNG, JPG, WebP o GIF).');
  }

  return {
    id: `img_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    name: String(file.name || 'Immagine'),
    mimeType,
    data,
    previewUrl: finalDataUrl,
  };
}

export function getSpeechRecognitionCtor(win = typeof window !== 'undefined' ? window : null) {
  if (!win) return null;
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

export function formatTranscriptAppend(currentText, spokenText) {
  const current = String(currentText || '');
  const spoken = String(spokenText || '').trim();
  if (!spoken) return current;
  if (!current.trim()) return spoken;
  return /[\s\n]$/.test(current) ? `${current}${spoken}` : `${current} ${spoken}`;
}
