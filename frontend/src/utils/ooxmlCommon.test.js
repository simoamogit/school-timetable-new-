import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyExcelTint,
  colIndexFromRef,
  colIndexToLetter,
  formatChartTick,
  formatExcelNumber,
  parseCellRef,
  resolveZipPath,
} from './ooxmlCommon.js';

test('colIndexFromRef, colIndexToLetter, and parseCellRef handle single and multi-letter columns', () => {
  assert.equal(colIndexFromRef('A1'), 0);
  assert.equal(colIndexFromRef('Z12'), 25);
  assert.equal(colIndexFromRef('AA3'), 26);
  assert.equal(colIndexToLetter(0), 'A');
  assert.equal(colIndexToLetter(25), 'Z');
  assert.equal(colIndexToLetter(26), 'AA');
  assert.deepEqual(parseCellRef('C5'), { col: 2, row: 4 });
  assert.equal(parseCellRef('invalid'), null);
});

test('resolveZipPath normalizes relative OOXML relationship paths', () => {
  assert.equal(resolveZipPath('ppt/slides', '../charts/chart1.xml'), 'ppt/charts/chart1.xml');
  assert.equal(resolveZipPath('xl/worksheets', '../drawings/drawing1.xml'), 'xl/drawings/drawing1.xml');
  assert.equal(resolveZipPath('ppt/slides', '/ppt/media/image1.png'), 'ppt/media/image1.png');
});

test('applyExcelTint lightens and darkens hex colors accurately', () => {
  assert.equal(applyExcelTint('#000000', 0.5).toLowerCase(), '#808080');
  assert.equal(applyExcelTint('#ffffff', -0.5).toLowerCase(), '#808080');
  assert.equal(applyExcelTint('#4472c4', 0), '#4472c4');
});

test('formatExcelNumber formats percentages, dates, currency, and decimals cleanly', () => {
  assert.equal(formatExcelNumber('0.45', 9, null), '45%');
  assert.equal(formatExcelNumber('0.456', 10, null), '45,60%');
  assert.equal(formatExcelNumber('45658', 14, null), '01/01/2025');
  assert.equal(formatExcelNumber('1234.5', 0, '#,##0.00 "€"'), '1.234,50 €');
  assert.equal(formatExcelNumber('42', 0, 'General'), '42');
});

test('formatChartTick formats percentages and large numbers compactly', () => {
  assert.equal(formatChartTick(0.25, '0%'), '25%');
  assert.equal(formatChartTick(1500000), '1.5M');
  assert.equal(formatChartTick(12500), '12.5k');
  assert.equal(formatChartTick(8), '8');
});
