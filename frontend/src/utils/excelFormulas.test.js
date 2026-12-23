import test from 'node:test';
import assert from 'node:assert/strict';
import FormulaParser from '../../node_modules/fast-formula-parser/index.js';
import { evaluateWorkbookWithParser, shiftFormulaReferences } from './excelFormulas.js';

test('shiftFormulaReferences shifts relative refs and preserves absolute refs and strings', () => {
  assert.equal(shiftFormulaReferences('A2+B2', 1, 0), 'A3+B3');
  assert.equal(shiftFormulaReferences('$A$1*B2', 2, 1), '$A$1*C4');
  assert.equal(shiftFormulaReferences('SUM($B$2:B5)', 1, 0), 'SUM($B$2:B6)');
  assert.equal(shiftFormulaReferences('IF(A1>0,"A1 ok","B2 no")', 3, 0), 'IF(A4>0,"A1 ok","B2 no")');
  assert.equal(shiftFormulaReferences('Foglio2!A1+C2', 1, 0), 'Foglio2!A2+C3');
});

test('evaluateWorkbookWithParser evaluates chained, cross-sheet, and conditional Excel formulas', () => {
  const sheet1Cells = new Map([
    ['0:0', { rawValue: '10', isNumeric: true }],
    ['0:1', { rawValue: '20', isNumeric: true }],
    ['0:2', { formula: 'SUM(A1:B1)', cachedValue: '' }],
    ['1:0', { rawValue: '30', isNumeric: true }],
    ['1:1', { rawValue: '40', isNumeric: true }],
    ['1:2', { formula: 'A2+B2', cachedValue: '' }],
    ['2:2', { formula: 'AVERAGE(C1:C2)', cachedValue: '' }],
    ['3:2', { formula: 'IF(C3>40,"Alto","Basso")', cachedValue: '' }],
    ['4:2', { formula: 'VLOOKUP("B",Foglio2!A1:B2,2,FALSE)', cachedValue: '' }],
    ['5:2', { formula: 'COUNTIF(A1:B2,">15")', cachedValue: '' }],
    ['6:2', { formula: 'IFERROR(1/0,"N/D")', cachedValue: '' }],
    ['7:2', { formula: 'SUMIF(A1:A2,">15",B1:B2)', cachedValue: '' }],
  ]);

  const sheet2Cells = new Map([
    ['0:0', { rawValue: 'A', isString: true }],
    ['0:1', { rawValue: '100', isNumeric: true }],
    ['1:0', { rawValue: 'B', isString: true }],
    ['1:1', { rawValue: '250', isNumeric: true }],
  ]);

  const res = evaluateWorkbookWithParser([
    { name: 'Foglio1', cells: sheet1Cells },
    { name: 'Foglio2', cells: sheet2Cells },
  ], FormulaParser);

  const s1 = res.get('Foglio1');
  assert.equal(s1.get('0:2').value, 30);
  assert.equal(s1.get('1:2').value, 70);
  assert.equal(s1.get('2:2').value, 50);
  assert.equal(s1.get('3:2').value, 'Alto');
  assert.equal(s1.get('4:2').value, 250);
  assert.equal(s1.get('5:2').value, 3);
  assert.equal(s1.get('6:2').value, 'N/D');
  assert.equal(s1.get('7:2').value, 40);
});

test('evaluateWorkbookWithParser falls back to cached Excel value on unsupported functions or cycles', () => {
  const cells = new Map([
    ['0:0', { formula: 'UNKNOWNFUNC(1,2)', cachedValue: '99' }],
    ['1:0', { formula: 'A2+1', cachedValue: '7' }],
  ]);
  const res = evaluateWorkbookWithParser([{ name: 'S1', cells }], FormulaParser);
  assert.equal(res.get('S1').get('0:0').value, 99);
  assert.equal(res.get('S1').get('1:0').value, 7);
});
