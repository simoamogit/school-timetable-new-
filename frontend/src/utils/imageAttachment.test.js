import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateImageFile,
  resizeDimensions,
  extractBase64FromDataUrl,
  formatTranscriptAppend,
  getSpeechRecognitionCtor,
} from './imageAttachment.js';

test('validateImageFile enforces image MIME/extension and max byte limit', () => {
  assert.equal(validateImageFile({ type: 'image/png', name: 'orario.png', size: 1024 }).ok, true);
  assert.equal(validateImageFile({ type: '', name: 'lavagna.JPG', size: 1024 }).ok, true);
  assert.equal(validateImageFile({ type: 'application/pdf', name: 'doc.pdf', size: 1024 }).ok, false);
  assert.equal(validateImageFile({ type: 'image/png', name: 'huge.png', size: 20 * 1024 * 1024 }).ok, false);
});

test('resizeDimensions scales down preserving aspect ratio without upscaling', () => {
  assert.deepEqual(resizeDimensions(3200, 1600, 1600), { width: 1600, height: 800 });
  assert.deepEqual(resizeDimensions(1200, 900, 1600), { width: 1200, height: 900 });
});

test('extractBase64FromDataUrl normalizes jpg MIME and strips whitespace', () => {
  const parsed = extractBase64FromDataUrl('data:image/jpg;base64,QUJD RA==');
  assert.deepEqual(parsed, { mimeType: 'image/jpeg', data: 'QUJDRA==' });
  assert.equal(extractBase64FromDataUrl('not-a-data-url'), null);
});

test('formatTranscriptAppend and getSpeechRecognitionCtor behave cleanly', () => {
  assert.equal(formatTranscriptAppend('', 'compito di matematica'), 'compito di matematica');
  assert.equal(formatTranscriptAppend('Aggiungi', 'compito per venerdì'), 'Aggiungi compito per venerdì');
  assert.equal(formatTranscriptAppend('Aggiungi ', 'verifica'), 'Aggiungi verifica');
  assert.equal(formatTranscriptAppend('Aggiungi\n', 'nota'), 'Aggiungi\nnota');

  const FakeSpeech = function Fake() {};
  assert.equal(getSpeechRecognitionCtor({ webkitSpeechRecognition: FakeSpeech }), FakeSpeech);
  assert.equal(getSpeechRecognitionCtor({}), null);
});
