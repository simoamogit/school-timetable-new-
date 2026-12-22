import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import {
  formatFileSize,
  formatStorageGB,
  getAttachmentIcon,
  getExtension,
  getFriendlyFileLabel,
  getPreviewKind,
  groupAttachmentsByNote,
  MAX_FILE_BYTES,
  MAX_FILES_PER_NOTE,
  normalizeMimeType,
  parseCsvText,
  RETENTION_DAYS,
  STORAGE_LIMIT_BYTES,
  STORAGE_WARNING_BYTES,
  validateAttachmentFile,
} from './attachments.js';

const require = createRequire(import.meta.url);
const backendRules = require('../../../backend/utils/attachmentRules.js');

test('getExtension handles mixed case, paths, and missing extension', () => {
  assert.equal(getExtension('appunti.JFIF'), 'jfif');
  assert.equal(getExtension('folder/sub/tesina.final.docx'), 'docx');
  assert.equal(getExtension('README'), '');
  assert.equal(getExtension('.hidden'), '');
});

test('normalizeMimeType maps jfif and common office formats cleanly', () => {
  assert.equal(normalizeMimeType('foto.jfif', 'application/octet-stream'), 'image/jpeg');
  assert.equal(normalizeMimeType('slide.pptx', ''), 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
  assert.equal(normalizeMimeType('tabella.xlsx', ''), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  assert.equal(normalizeMimeType('ricerca.docx', ''), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  assert.equal(normalizeMimeType('vettore.svg', ''), 'image/svg+xml');
});

test('getPreviewKind classifies all popular image and document formats', () => {
  assert.equal(getPreviewKind('a.jpg'), 'image');
  assert.equal(getPreviewKind('a.jpeg'), 'image');
  assert.equal(getPreviewKind('a.png'), 'image');
  assert.equal(getPreviewKind('a.webp'), 'image');
  assert.equal(getPreviewKind('a.jfif'), 'image');
  assert.equal(getPreviewKind('a.svg'), 'image');
  assert.equal(getPreviewKind('a.pdf'), 'pdf');
  assert.equal(getPreviewKind('a.docx'), 'docx');
  assert.equal(getPreviewKind('a.xlsx'), 'xlsx');
  assert.equal(getPreviewKind('a.csv'), 'csv');
  assert.equal(getPreviewKind('a.pptx'), 'pptx');
  assert.equal(getPreviewKind('a.txt'), 'text');
  assert.equal(getPreviewKind('a.xls'), 'other');
});

test('getAttachmentIcon maps preview kinds to Material Symbols', () => {
  assert.equal(getAttachmentIcon('img.jfif'), 'image');
  assert.equal(getAttachmentIcon('doc.pdf'), 'picture_as_pdf');
  assert.equal(getAttachmentIcon('doc.docx'), 'description');
  assert.equal(getAttachmentIcon('sheet.xlsx'), 'table_chart');
  assert.equal(getAttachmentIcon('deck.pptx'), 'slideshow');
});

test('getFriendlyFileLabel returns concise Italian labels', () => {
  assert.equal(getFriendlyFileLabel('lavagna.jfif', 'image/jpeg'), 'Immagine JFIF');
  assert.equal(getFriendlyFileLabel('voti.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'), 'Excel (.xlsx)');
  assert.equal(getFriendlyFileLabel('fisica.pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'), 'PowerPoint (.pptx)');
  assert.equal(getFriendlyFileLabel('storia.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'), 'Word (.docx)');
  assert.equal(getFriendlyFileLabel('es.pdf', 'application/pdf'), 'Documento PDF');
});

test('formatFileSize formats bytes, KB, and MB cleanly', () => {
  assert.equal(formatFileSize(0), '0 B');
  assert.equal(formatFileSize(512), '512 B');
  assert.equal(formatFileSize(2048), '2.0 KB');
  assert.equal(formatFileSize(51200), '50 KB');
  assert.equal(formatFileSize(2.5 * 1024 * 1024), '2.5 MB');
});

test('validateAttachmentFile enforces allowlist, size limit, and per-note limit', () => {
  assert.equal(validateAttachmentFile({ name: 'foto.jfif', size: 1024, type: '' }, 0).ok, true);
  assert.equal(validateAttachmentFile({ name: 'malware.exe', size: 1024, type: '' }, 0).ok, false);
  assert.equal(validateAttachmentFile({ name: 'vuoto.pdf', size: 0, type: 'application/pdf' }, 0).ok, false);
  assert.equal(validateAttachmentFile({ name: 'huge.pdf', size: MAX_FILE_BYTES + 1, type: 'application/pdf' }, 0).ok, false);
  assert.equal(validateAttachmentFile({ name: 'extra.png', size: 500, type: 'image/png' }, MAX_FILES_PER_NOTE).ok, false);
});

test('parseCsvText handles commas, Italian semicolons, and quoted fields', () => {
  assert.deepEqual(parseCsvText('Materia;Voto;Nota\nMatematica;8,5;"Buon lavoro"'), [
    ['Materia', 'Voto', 'Nota'],
    ['Matematica', '8,5', 'Buon lavoro'],
  ]);
  assert.deepEqual(parseCsvText('A,B\n"1,2",3'), [
    ['A', 'B'],
    ['1,2', '3'],
  ]);
});

test('groupAttachmentsByNote groups by numeric note_id', () => {
  const map = groupAttachmentsByNote([
    { id: 1, note_id: 10, filename: 'a.pdf' },
    { id: 2, note_id: '10', filename: 'b.png' },
    { id: 3, note_id: 20, filename: 'c.docx' },
  ]);
  assert.equal(map.get(10).length, 2);
  assert.equal(map.get(20).length, 1);
  assert.equal(map.get(99), undefined);
});

test('backend attachmentRules enforces safe Content-Disposition for svg and office files', () => {
  assert.match(backendRules.safeContentDisposition('foto.jfif', 'image/jpeg'), /^inline;/);
  assert.match(backendRules.safeContentDisposition('doc.pdf', 'application/pdf'), /^inline;/);
  assert.match(backendRules.safeContentDisposition('evil.svg', 'image/svg+xml'), /^attachment;/);
  assert.match(backendRules.safeContentDisposition('deck.pptx', backendRules.EXT_TO_MIME.pptx), /^attachment;/);
  assert.equal(backendRules.sanitizeFilename('../../etc/passwd.png'), 'passwd.png');
  assert.equal(backendRules.sanitizeFilename('nome\r\n"brutto".jpg'), 'nome_brutto_.jpg');
  assert.equal(
    backendRules.toPublicAttachment({ id: 1, note_id: 2, filename: 'a.png', mime_type: 'image/png', size_bytes: 50, storage_key: 'secret/key', created_at: 'now' }).storage_key,
    undefined
  );
});

test('retention is 10 days and R2 storage warning/cap trigger at 8 GB / 10 GB', () => {
  assert.equal(RETENTION_DAYS, 10);
  assert.equal(backendRules.RETENTION_DAYS, 10);
  assert.equal(STORAGE_WARNING_BYTES, 8 * 1000 * 1000 * 1000);
  assert.equal(STORAGE_LIMIT_BYTES, 10 * 1000 * 1000 * 1000);

  const below = backendRules.buildStorageStats(7.9 * 1000 * 1000 * 1000);
  assert.equal(below.isWarning, false);
  assert.equal(below.isLimitReached, false);

  const warning = backendRules.buildStorageStats(8 * 1000 * 1000 * 1000);
  assert.equal(warning.isWarning, true);
  assert.equal(warning.isLimitReached, false);
  assert.equal(warning.percent, 80);

  const limit = backendRules.buildStorageStats(10 * 1000 * 1000 * 1000);
  assert.equal(limit.isWarning, true);
  assert.equal(limit.isLimitReached, true);

  const blocked = backendRules.validateAttachmentMeta({
    filename: 'foto.jpg',
    mimeType: 'image/jpeg',
    sizeBytes: 1024,
    existingNoteCount: 0,
    existingUserBytes: 0,
    existingTotalBytes: 10 * 1000 * 1000 * 1000,
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.status, 507);

  assert.equal(formatStorageGB(0), '0 MB');
  assert.equal(formatStorageGB(5 * 1000 * 1000), '5.0 MB');
  assert.equal(formatStorageGB(8.25 * 1000 * 1000 * 1000), '8.25 GB');
});
