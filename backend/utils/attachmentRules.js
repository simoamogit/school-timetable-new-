// Shared attachment validation & header helpers for Express backend and Cloudflare Worker.

const MAX_FILE_BYTES = 30 * 1024 * 1024; // 30 MB per file (safe ceiling for Worker Free 128 MB RAM with multipart)
const MAX_FILES_PER_NOTE = 15;
const MAX_USER_STORAGE_BYTES = 500 * 1024 * 1024; // 500 MB per account
const RETENTION_DAYS = 10; // Auto-delete completed tasks and their attachments after 10 days
// Use decimal GB (10^9) matching cloud billing units so the 8 GB warning triggers conservatively before 10 GiB too.
const STORAGE_WARNING_BYTES = 8 * 1000 * 1000 * 1000; // 8 GB warning threshold
const STORAGE_LIMIT_BYTES = 10 * 1000 * 1000 * 1000; // 10 GB free-tier hard cap

const EXT_TO_MIME = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  jfif: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  heic: 'image/heic',
  heif: 'image/heif',
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  csv: 'text/csv',
  txt: 'text/plain',
  md: 'text/markdown',
  json: 'application/json',
};

const ALLOWED_EXTENSIONS = Object.keys(EXT_TO_MIME);

const INLINE_SAFE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
  'image/bmp',
  'application/pdf',
]);

function getExtension(filename) {
  const clean = String(filename || '').trim().split(/[\\/]/).pop() || '';
  const idx = clean.lastIndexOf('.');
  if (idx <= 0 || idx === clean.length - 1) return '';
  return clean.slice(idx + 1).toLowerCase();
}

function sanitizeFilename(rawName) {
  const base = String(rawName || 'allegato')
    .replace(/[\r\n\0]/g, '')
    .split(/[\\/]/)
    .pop() || 'allegato';
  const cleaned = base.replace(/["<>:|?*]/g, '_').trim();
  if (!cleaned) return 'allegato';
  if (cleaned.length <= 140) return cleaned;
  const ext = getExtension(cleaned);
  if (ext) {
    const suffix = `.${ext}`;
    return cleaned.slice(0, Math.max(1, 140 - suffix.length)) + suffix;
  }
  return cleaned.slice(0, 140);
}

function normalizeMimeType(filename, rawMime) {
  const ext = getExtension(filename);
  if (ext && EXT_TO_MIME[ext]) {
    return EXT_TO_MIME[ext];
  }
  const mime = String(rawMime || '').split(';')[0].trim().toLowerCase();
  if (mime === 'image/jpg' || mime === 'image/pjpeg' || mime === 'image/jfif') {
    return 'image/jpeg';
  }
  return mime || 'application/octet-stream';
}

function buildStorageStats(totalBytes) {
  const used = Math.max(0, Number(totalBytes) || 0);
  return {
    totalBytes: used,
    warningBytes: STORAGE_WARNING_BYTES,
    limitBytes: STORAGE_LIMIT_BYTES,
    retentionDays: RETENTION_DAYS,
    percent: Math.min(100, Math.round((used / STORAGE_LIMIT_BYTES) * 1000) / 10),
    isWarning: used >= STORAGE_WARNING_BYTES,
    isLimitReached: used >= STORAGE_LIMIT_BYTES,
  };
}

function validateAttachmentMeta({
  filename,
  mimeType,
  sizeBytes,
  existingNoteCount = 0,
  existingUserBytes = 0,
  existingTotalBytes = 0,
}) {
  const safeName = sanitizeFilename(filename);
  const ext = getExtension(safeName);
  if (!ext || !EXT_TO_MIME[ext]) {
    return {
      ok: false,
      error: `Formato file non supportato (.${ext || '?'}). Formati ammessi: foto, PDF, Word (docx), PowerPoint (pptx), Excel (xlsx/csv), testo.`,
    };
  }
  const size = Number(sizeBytes);
  if (!Number.isFinite(size) || size <= 0) {
    return { ok: false, error: 'File vuoto o non valido.' };
  }
  if (size > MAX_FILE_BYTES) {
    return { ok: false, error: 'File troppo grande (massimo 30 MB per allegato).' };
  }
  if (existingNoteCount >= MAX_FILES_PER_NOTE) {
    return { ok: false, error: `Puoi allegare al massimo ${MAX_FILES_PER_NOTE} file per attività.` };
  }
  if (existingUserBytes + size > MAX_USER_STORAGE_BYTES) {
    return { ok: false, error: 'Spazio allegati account esaurito (max 500 MB).' };
  }
  if (Number(existingTotalBytes || 0) + size > STORAGE_LIMIT_BYTES) {
    return {
      ok: false,
      status: 507,
      code: 'STORAGE_LIMIT_REACHED',
      error: 'Limite gratuito Cloudflare R2 raggiunto (10 GB). Elimina qualche allegato o segna come completate le attività vecchie (rimosse dopo 10 giorni).',
    };
  }
  return {
    ok: true,
    filename: safeName,
    ext,
    mimeType: normalizeMimeType(safeName, mimeType),
    sizeBytes: Math.round(size),
  };
}

function safeContentDisposition(filename, mimeType) {
  const safeName = sanitizeFilename(filename);
  const asciiFallback = safeName.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_');
  const encoded = encodeURIComponent(safeName).replace(/['()*]/g, ch =>
    `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
  );
  const disposition = INLINE_SAFE_MIMES.has(mimeType) ? 'inline' : 'attachment';
  return `${disposition}; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

function toPublicAttachment(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    note_id: Number(row.note_id),
    filename: row.filename,
    mime_type: row.mime_type,
    size_bytes: Number(row.size_bytes),
    created_at: row.created_at,
  };
}

module.exports = {
  MAX_FILE_BYTES,
  MAX_FILES_PER_NOTE,
  MAX_USER_STORAGE_BYTES,
  RETENTION_DAYS,
  STORAGE_WARNING_BYTES,
  STORAGE_LIMIT_BYTES,
  EXT_TO_MIME,
  ALLOWED_EXTENSIONS,
  INLINE_SAFE_MIMES,
  getExtension,
  sanitizeFilename,
  normalizeMimeType,
  buildStorageStats,
  validateAttachmentMeta,
  safeContentDisposition,
  toPublicAttachment,
};
