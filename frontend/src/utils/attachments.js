// Pure frontend helpers for task/note file attachments, validation, compression, and previews.

export const MAX_FILE_BYTES = 30 * 1024 * 1024; // 30 MB
export const MAX_FILES_PER_NOTE = 15;
export const RETENTION_DAYS = 10;
export const STORAGE_WARNING_BYTES = 8 * 1000 * 1000 * 1000; // 8 GB
export const STORAGE_LIMIT_BYTES = 10 * 1000 * 1000 * 1000; // 10 GB
export const COMPRESS_THRESHOLD_BYTES = 650 * 1024; // ~650 KB
export const COMPRESS_MAX_DIM = 1920;

export const EXT_TO_MIME = {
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

export const ALLOWED_EXTENSIONS = Object.keys(EXT_TO_MIME);
export const ACCEPT_ATTR = [
  ...ALLOWED_EXTENSIONS.map(ext => `.${ext}`),
  'image/*',
  'application/pdf',
].join(',');

const IMAGE_PREVIEW_EXTS = new Set(['jpg', 'jpeg', 'jfif', 'png', 'webp', 'gif', 'avif', 'bmp', 'svg']);
const COMPRESSIBLE_EXTS = new Set(['jpg', 'jpeg', 'jfif', 'png', 'webp', 'bmp']);
const TEXT_PREVIEW_EXTS = new Set(['txt', 'md', 'json']);

export function getExtension(filename) {
  const clean = String(filename || '').trim().split(/[\\/]/).pop() || '';
  const idx = clean.lastIndexOf('.');
  if (idx <= 0 || idx === clean.length - 1) return '';
  return clean.slice(idx + 1).toLowerCase();
}

export function normalizeMimeType(filename, rawMime) {
  const ext = getExtension(filename);
  if (ext && EXT_TO_MIME[ext]) return EXT_TO_MIME[ext];
  const mime = String(rawMime || '').split(';')[0].trim().toLowerCase();
  if (mime === 'image/jpg' || mime === 'image/pjpeg' || mime === 'image/jfif') {
    return 'image/jpeg';
  }
  return mime || 'application/octet-stream';
}

export function getPreviewKind(filename, mimeType = '') {
  const ext = getExtension(filename);
  if (IMAGE_PREVIEW_EXTS.has(ext)) return 'image';
  if (ext === 'pdf') return 'pdf';
  if (ext === 'docx') return 'docx';
  if (ext === 'xlsx') return 'xlsx';
  if (ext === 'csv') return 'csv';
  if (ext === 'pptx') return 'pptx';
  if (TEXT_PREVIEW_EXTS.has(ext)) return 'text';

  const mime = normalizeMimeType(filename, mimeType);
  if (mime.startsWith('image/') && mime !== 'image/heic' && mime !== 'image/heif') return 'image';
  if (mime === 'application/pdf') return 'pdf';
  if (mime.includes('wordprocessingml')) return 'docx';
  if (mime.includes('spreadsheetml')) return 'xlsx';
  if (mime === 'text/csv') return 'csv';
  if (mime.includes('presentationml')) return 'pptx';
  if (mime.startsWith('text/') || mime === 'application/json') return 'text';
  return 'other';
}

export function getAttachmentIcon(filename, mimeType = '') {
  const kind = getPreviewKind(filename, mimeType);
  if (kind === 'image') return 'image';
  if (kind === 'pdf') return 'picture_as_pdf';
  if (kind === 'docx') return 'description';
  if (kind === 'xlsx' || kind === 'csv') return 'table_chart';
  if (kind === 'pptx') return 'slideshow';
  if (kind === 'text') return 'article';
  const ext = getExtension(filename);
  if (ext === 'xls') return 'table_chart';
  return 'attach_file';
}

export function getFriendlyFileLabel(filename, mimeType = '') {
  const ext = getExtension(filename);
  const byExt = {
    jpg: 'Immagine JPEG',
    jpeg: 'Immagine JPEG',
    jfif: 'Immagine JFIF',
    png: 'Immagine PNG',
    webp: 'Immagine WebP',
    gif: 'Immagine GIF',
    avif: 'Immagine AVIF',
    bmp: 'Immagine BMP',
    svg: 'Immagine SVG',
    heic: 'Foto HEIC',
    heif: 'Foto HEIF',
    pdf: 'Documento PDF',
    docx: 'Word (.docx)',
    xlsx: 'Excel (.xlsx)',
    xls: 'Excel (.xls)',
    pptx: 'PowerPoint (.pptx)',
    csv: 'Tabella CSV',
    txt: 'File di testo',
    md: 'Markdown (.md)',
    json: 'File JSON',
  };
  if (ext && byExt[ext]) return byExt[ext];

  const mime = normalizeMimeType(filename, mimeType);
  if (mime === 'image/jpeg') return 'Immagine JPEG';
  if (mime.startsWith('image/')) return `Immagine ${mime.slice(6).toUpperCase()}`;
  if (mime === 'application/pdf') return 'Documento PDF';
  if (mime.includes('wordprocessingml')) return 'Word (.docx)';
  if (mime.includes('spreadsheetml')) return 'Excel (.xlsx)';
  if (mime.includes('presentationml')) return 'PowerPoint (.pptx)';
  if (mime === 'text/csv') return 'Tabella CSV';
  if (mime.startsWith('text/')) return 'File di testo';
  return 'Allegato';
}

export function formatFileSize(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatStorageGB(bytes) {
  const n = Math.max(0, Number(bytes) || 0);
  if (n === 0) return '0 MB';
  if (n < 1000 * 1000 * 1000) {
    const mb = n / (1000 * 1000);
    return mb < 1 ? `${Math.max(0.01, mb).toFixed(2)} MB` : `${mb.toFixed(mb < 10 ? 1 : 0)} MB`;
  }
  return `${(n / (1000 * 1000 * 1000)).toFixed(2)} GB`;
}

export function validateAttachmentFile(file, existingCount = 0) {
  if (!file) return { ok: false, error: 'Nessun file selezionato.' };
  const ext = getExtension(file.name);
  if (!ext || !EXT_TO_MIME[ext]) {
    return {
      ok: false,
      error: `Formato .${ext || '?'} non supportato. Formati ammessi: foto, PDF, Word, PowerPoint, Excel, CSV, testo.`,
    };
  }
  if (file.size <= 0) {
    return { ok: false, error: 'Il file selezionato è vuoto.' };
  }
  if (file.size > MAX_FILE_BYTES) {
    return { ok: false, error: `File troppo grande (max ${formatFileSize(MAX_FILE_BYTES)}).` };
  }
  if (existingCount >= MAX_FILES_PER_NOTE) {
    return { ok: false, error: `Massimo ${MAX_FILES_PER_NOTE} allegati per attività.` };
  }
  return { ok: true, ext, mimeType: normalizeMimeType(file.name, file.type) };
}

export function groupAttachmentsByNote(attachments = []) {
  const map = new Map();
  for (const att of attachments) {
    if (!att || att.note_id === undefined || att.note_id === null) continue;
    const key = Number(att.note_id);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(att);
  }
  return map;
}

/**
 * Compresses large photos client-side (keeping us well inside Cloudflare R2's 10 GB free tier).
 * Skips GIF, SVG, AVIF, HEIC, non-images, and already small images.
 */
export async function compressImageIfNeeded(file) {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return file;
  const ext = getExtension(file?.name);
  if (!COMPRESSIBLE_EXTS.has(ext) || file.size < COMPRESS_THRESHOLD_BYTES) {
    return file;
  }

  let objectUrl = null;
  try {
    objectUrl = URL.createObjectURL(file);
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Impossibile decodificare l\'immagine'));
      el.src = objectUrl;
    });

    const maxSide = Math.max(img.naturalWidth || 0, img.naturalHeight || 0);
    if (!maxSide) return file;

    const scale = maxSide > COMPRESS_MAX_DIM ? COMPRESS_MAX_DIM / maxSide : 1;
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(img, 0, 0, width, height);

    const targetMime = ext === 'png' && scale === 1 ? 'image/webp' : 'image/webp';
    const blob = await new Promise(resolve => {
      canvas.toBlob(b => resolve(b), targetMime, 0.82);
    });

    if (!blob || blob.size >= file.size * 0.92) {
      // Fallback JPEG if WebP isn't smaller or unsupported
      const jpgBlob = await new Promise(resolve => {
        canvas.toBlob(b => resolve(b), 'image/jpeg', 0.82);
      });
      if (!jpgBlob || jpgBlob.size >= file.size * 0.92) return file;
      const base = file.name.replace(/\.[^.]+$/, '');
      return new File([jpgBlob], `${base}.jpg`, { type: 'image/jpeg' });
    }

    const base = file.name.replace(/\.[^.]+$/, '');
    return new File([blob], `${base}.webp`, { type: 'image/webp' });
  } catch {
    return file;
  } finally {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Pure RFC-4180 CSV parser returning rows of string cells (safe for React rendering).
 */
export function parseCsvText(text, maxRows = 300, maxCols = 40) {
  const input = String(text || '').replace(/^\uFEFF/, '');
  if (!input.trim()) return [];

  // Detect semicolon vs comma delimiter from first line
  const firstLine = input.split(/\r?\n/, 1)[0] || '';
  const semicolons = (firstLine.match(/;/g) || []).length;
  const commas = (firstLine.match(/,/g) || []).length;
  const tabs = (firstLine.match(/\t/g) || []).length;
  const delimiter = tabs > commas && tabs > semicolons ? '\t' : (semicolons > commas ? ';' : ',');

  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    const next = input[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      if (row.length < maxCols) row.push(cell);
      cell = '';
    } else if (ch === '\r' && next === '\n') {
      if (row.length < maxCols) row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i += 1;
      if (rows.length >= maxRows) break;
    } else if (ch === '\n' || ch === '\r') {
      if (row.length < maxCols) row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      if (rows.length >= maxRows) break;
    } else {
      cell += ch;
    }
  }

  if (rows.length < maxRows && (cell.length > 0 || row.length > 0)) {
    if (row.length < maxCols) row.push(cell);
    rows.push(row);
  }
  return rows;
}
