// Pure Excel formula expansion & evaluation helpers powered by fast-formula-parser (MIT).
// Handles shared formulas, relative/absolute ($A$1) reference shifting, cross-sheet refs,
// recursive dependency resolution with cycle detection, and graceful cached-value fallback.
import { colIndexFromRef, colIndexToLetter } from './ooxmlCommon.js';

const CELL_REF_RE = /(\$?)([A-Z]{1,3})(\$?)(\d+)/g;

/**
 * Shift relative cell references inside an Excel formula by (dRow, dCol),
 * leaving absolute ($-prefixed) axes and quoted string literals untouched.
 */
export function shiftFormulaReferences(formula, dRow, dCol) {
  const src = String(formula || '');
  if (!src || (dRow === 0 && dCol === 0)) return src;

  // Split by quoted strings and single-quoted sheet names so we never shift literal text
  let out = '';
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let j = i + 1;
      while (j < src.length) {
        if (src[j] === quote) {
          if (src[j + 1] === quote) { j += 2; continue; }
          j += 1;
          break;
        }
        j += 1;
      }
      out += src.slice(i, j);
      i = j;
      continue;
    }

    // Grab non-quote segment up to next quote
    let j = i;
    while (j < src.length && src[j] !== '"' && src[j] !== "'") j += 1;
    const seg = src.slice(i, j);

    out += seg.replace(CELL_REF_RE, (match, absCol, colStr, absRow, rowStr, offset, full) => {
      // Skip function names or identifiers immediately before/after (e.g. LOG10, A1B2)
      const prev = offset > 0 ? full[offset - 1] : '';
      const next = offset + match.length < full.length ? full[offset + match.length] : '';
      if (/[A-Za-z0-9_.]/.test(prev) || /[A-Za-z0-9_(]/.test(next)) return match;

      const cIdx = colIndexFromRef(colStr);
      const rNum = Number(rowStr);
      if (cIdx < 0 || !Number.isInteger(rNum) || rNum <= 0) return match;

      const nextCol = absCol ? cIdx : Math.max(0, cIdx + dCol);
      const nextRow = absRow ? rNum : Math.max(1, rNum + dRow);
      return `${absCol}${colIndexToLetter(nextCol)}${absRow}${nextRow}`;
    });

    i = j;
  }

  return out;
}

function isFormulaErrorValue(val) {
  return Boolean(val && typeof val === 'object' && typeof val.error === 'string');
}

function normalizeFormulaResult(val) {
  if (val === undefined || val === null) return '';
  if (typeof val === 'object') {
    if (typeof val.error === 'string') return { error: val.error };
    if (val instanceof Date && !Number.isNaN(val.getTime())) {
      // Convert JS Date to Excel serial number
      return val.getTime() / 86400000 + 25569;
    }
    return String(val);
  }
  return val;
}

function coercePrimitive(raw, isNumericHint) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number' || typeof raw === 'boolean') return raw;
  const s = String(raw);
  if (s === '') return null;
  if (isNumericHint) {
    const n = Number(s);
    if (Number.isFinite(n)) return n;
  }
  return s;
}

/**
 * Evaluate all formulas across all sheets in a workbook using fast-formula-parser.
 *
 * Each sheet entry has:
 *   { name: string, cells: Map<"r:c", { rawValue, cachedValue, formula, isNumeric, isBoolean, isString }> }
 *
 * Returns Map<sheetName, Map<"r:c", { value, isNumeric, isBoolean, isError }>>
 */
export function evaluateWorkbookWithParser(sheetModels, FormulaParserCtor) {
  const byName = new Map();
  const byLowerName = new Map();
  for (const sm of sheetModels) {
    byName.set(sm.name, sm);
    byLowerName.set(sm.name.toLowerCase(), sm);
  }

  const getSheetModel = (name) => {
    if (!name) return null;
    const clean = String(name).replace(/^'|'$/g, '').replace(/''/g, "'");
    return byName.get(clean) || byLowerName.get(clean.toLowerCase()) || null;
  };

  const cache = new Map(); // "sheetName!r:c" -> evaluated primitive or { error }
  const visiting = new Set();

  let parser = null;

  const resolveCell = (sheetName, row1, col1) => {
    const sm = getSheetModel(sheetName);
    if (!sm) return null;
    const r = row1 - 1;
    const c = col1 - 1;
    if (r < 0 || c < 0) return null;
    const key = `${sm.name}!${r}:${c}`;
    if (cache.has(key)) {
      const v = cache.get(key);
      return isFormulaErrorValue(v) ? v : v;
    }

    const cell = sm.cells.get(`${r}:${c}`);
    if (!cell) return null;

    if (!cell.formula) {
      if (cell.isBoolean) return cell.rawValue === true || cell.rawValue === '1' || cell.rawValue === 'VERO';
      if (cell.isNumeric) return coercePrimitive(cell.rawValue, true);
      if (cell.isString) return cell.rawValue ?? '';
      return coercePrimitive(cell.rawValue, true);
    }

    if (visiting.has(key)) {
      return { error: '#REF!' };
    }

    visiting.add(key);
    let computed;
    try {
      const expr = String(cell.formula).replace(/^=/, '').trim();
      const rawOut = parser.parse(expr, { sheet: sm.name, row: row1, col: col1 });
      computed = normalizeFormulaResult(rawOut);
    } catch {
      computed = { error: '#VALUE!' };
    } finally {
      visiting.delete(key);
    }

    // Fall back to Excel's saved cached value when parser doesn't support a niche function
    if (isFormulaErrorValue(computed) && cell.cachedValue !== '' && cell.cachedValue !== null && cell.cachedValue !== undefined) {
      const fallback = coercePrimitive(cell.cachedValue, !cell.isString && !cell.isBoolean);
      cache.set(key, fallback);
      return fallback;
    }

    cache.set(key, computed);
    return computed;
  };

  parser = new FormulaParserCtor({
    onCell: ({ sheet, row, col }) => resolveCell(sheet, row, col),
    onRange: ({ sheet, from, to }) => {
      const out = [];
      const rStart = Math.max(1, from.row);
      const rEnd = Math.min(rStart + 2000, to.row);
      const cStart = Math.max(1, from.col);
      const cEnd = Math.min(cStart + 100, to.col);
      for (let r = rStart; r <= rEnd; r += 1) {
        const rowArr = [];
        for (let c = cStart; c <= cEnd; c += 1) {
          rowArr.push(resolveCell(sheet, r, c));
        }
        out.push(rowArr);
      }
      return out;
    },
  });

  const results = new Map();
  for (const sm of sheetModels) {
    const outMap = new Map();
    for (const [rcKey, cell] of sm.cells.entries()) {
      if (!cell.formula) continue;
      const [rStr, cStr] = rcKey.split(':');
      const r = Number(rStr);
      const c = Number(cStr);
      const val = resolveCell(sm.name, r + 1, c + 1);
      if (isFormulaErrorValue(val)) {
        outMap.set(rcKey, { value: val.error, isNumeric: false, isBoolean: false, isError: true });
      } else if (typeof val === 'boolean') {
        outMap.set(rcKey, { value: val ? 'VERO' : 'FALSO', isNumeric: false, isBoolean: true, isError: false });
      } else if (typeof val === 'number' && Number.isFinite(val)) {
        outMap.set(rcKey, { value: val, isNumeric: true, isBoolean: false, isError: false });
      } else {
        outMap.set(rcKey, { value: val ?? '', isNumeric: false, isBoolean: false, isError: false });
      }
    }
    results.set(sm.name, outMap);
  }

  return results;
}

export async function evaluateWorkbookFormulas(sheetModels) {
  const hasAnyFormula = sheetModels.some(sm => {
    for (const cell of sm.cells.values()) {
      if (cell.formula) return true;
    }
    return false;
  });
  if (!hasAnyFormula) return new Map();

  const mod = await import('fast-formula-parser');
  const FormulaParserCtor = mod.default || mod.FormulaParser || mod;
  return evaluateWorkbookWithParser(sheetModels, FormulaParserCtor);
}
