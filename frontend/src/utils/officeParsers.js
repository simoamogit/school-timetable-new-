// High-fidelity browser parsers for .xlsx and .pptx built on jszip + DOMParser.
// Zero raw HTML injection — all output is plain structured data rendered safely by React JSX/SVG.
import JSZip from 'jszip';
import {
  DEFAULT_THEME_COLORS,
  EMU_PER_PIXEL,
  EXCEL_INDEXED_COLORS,
  applyExcelTint,
  colIndexFromRef,
  extractFillColor,
  firstByLocalName,
  firstDirectChild,
  formatExcelNumber,
  getAttr,
  getByLocalName,
  getDirectChildrenByLocalName,
  getRIdAttr,
  getZipFileCaseInsensitive,
  loadRelsMap,
  mediaMimeForPath,
  parseCellRef,
  parseOoxmlChartXml,
  parseThemeXml,
  parseXml,
  resolveDrawingColor,
  resolveFontFamily,
} from './ooxmlCommon.js';
import { evaluateWorkbookFormulas, shiftFormulaReferences } from './excelFormulas.js';

const MAX_SHEETS = 25;
const MAX_ROWS = 300;
const MAX_COLS = 40;
const MAX_SLIDES = 100;
const MAX_MEDIA_BYTES = 20 * 1024 * 1024;

// =============================================================================
// EXCEL (.xlsx) PARSER — Styles, widths, heights, merges, number formats, charts
// =============================================================================

function resolveExcelColor(node, themeColors) {
  if (!node) return null;
  const auto = getAttr(node, 'auto');
  if (auto === '1') return null;

  let base = null;
  const rgb = getAttr(node, 'rgb');
  const theme = getAttr(node, 'theme');
  const indexed = getAttr(node, 'indexed');
  const tint = getAttr(node, 'tint');

  if (rgb) {
    const clean = rgb.trim();
    if (clean.length === 8) {
      const alpha = parseInt(clean.slice(0, 2), 16);
      if (alpha === 0) return null;
      base = `#${clean.slice(2)}`;
    } else if (clean.length === 6) {
      base = `#${clean}`;
    }
  } else if (theme !== '') {
    // Excel's theme color index order swaps dk1/lt1 and dk2/lt2 compared to DrawingML
    const themeOrder = ['lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'];
    const key = themeOrder[Number(theme)];
    if (key) base = themeColors[key] || DEFAULT_THEME_COLORS[key] || null;
  } else if (indexed !== '') {
    const idx = Number(indexed);
    if (idx === 64) return null; // system foreground/auto
    base = EXCEL_INDEXED_COLORS[idx] || null;
  }

  if (!base) return null;
  if (tint !== '') return applyExcelTint(base, Number(tint));
  return base;
}

function excelBorderSideCss(sideEl, themeColors) {
  if (!sideEl) return null;
  const style = getAttr(sideEl, 'style');
  if (!style || style === 'none') return null;
  const clrEl = firstDirectChild(sideEl, 'color');
  const color = resolveExcelColor(clrEl, themeColors) || '#334155';
  switch (style) {
    case 'thin':
    case 'hair':
      return `1px solid ${color}`;
    case 'medium':
      return `2px solid ${color}`;
    case 'thick':
      return `3px solid ${color}`;
    case 'double':
      return `3px double ${color}`;
    case 'dashed':
    case 'mediumDashed':
    case 'dashDot':
    case 'mediumDashDot':
    case 'dashDotDot':
      return `1px dashed ${color}`;
    case 'dotted':
      return `1px dotted ${color}`;
    default:
      return `1px solid ${color}`;
  }
}

function parseExcelStyles(xmlText, themeColors) {
  const numFmts = new Map();
  const fonts = [];
  const fills = [];
  const borders = [];
  const cellXfs = [];

  if (!xmlText) return { numFmts, fonts, fills, borders, cellXfs };
  const doc = parseXml(xmlText);

  for (const nf of getByLocalName(doc, 'numFmt')) {
    const id = Number(getAttr(nf, 'numFmtId'));
    const code = getAttr(nf, 'formatCode');
    if (Number.isFinite(id) && code) numFmts.set(id, code);
  }

  const fontsEl = firstByLocalName(doc, 'fonts');
  if (fontsEl) {
    for (const f of getDirectChildrenByLocalName(fontsEl, 'font')) {
      const sz = firstDirectChild(f, 'sz');
      const name = firstDirectChild(f, 'name');
      const clr = firstDirectChild(f, 'color');
      const b = firstDirectChild(f, 'b');
      const i = firstDirectChild(f, 'i');
      const u = firstDirectChild(f, 'u');
      const strike = firstDirectChild(f, 'strike');
      fonts.push({
        size: sz ? Number(getAttr(sz, 'val')) : null,
        family: name ? getAttr(name, 'val') : null,
        color: resolveExcelColor(clr, themeColors),
        bold: Boolean(b && getAttr(b, 'val') !== '0'),
        italic: Boolean(i && getAttr(i, 'val') !== '0'),
        underline: Boolean(u && getAttr(u, 'val') !== 'none'),
        strike: Boolean(strike && getAttr(strike, 'val') !== '0'),
      });
    }
  }

  const fillsEl = firstByLocalName(doc, 'fills');
  if (fillsEl) {
    for (const fl of getDirectChildrenByLocalName(fillsEl, 'fill')) {
      const pat = firstDirectChild(fl, 'patternFill');
      let bg = null;
      if (pat) {
        const pt = getAttr(pat, 'patternType');
        if (pt && pt !== 'none') {
          const fg = firstDirectChild(pat, 'fgColor');
          bg = resolveExcelColor(fg, themeColors);
          if (!bg) {
            const bgNode = firstDirectChild(pat, 'bgColor');
            bg = resolveExcelColor(bgNode, themeColors);
          }
        }
      }
      fills.push(bg);
    }
  }

  const bordersEl = firstByLocalName(doc, 'borders');
  if (bordersEl) {
    for (const bd of getDirectChildrenByLocalName(bordersEl, 'border')) {
      borders.push({
        left: excelBorderSideCss(firstDirectChild(bd, 'left'), themeColors),
        right: excelBorderSideCss(firstDirectChild(bd, 'right'), themeColors),
        top: excelBorderSideCss(firstDirectChild(bd, 'top'), themeColors),
        bottom: excelBorderSideCss(firstDirectChild(bd, 'bottom'), themeColors),
      });
    }
  }

  const xfsEl = firstByLocalName(doc, 'cellXfs');
  if (xfsEl) {
    for (const xf of getDirectChildrenByLocalName(xfsEl, 'xf')) {
      const align = firstDirectChild(xf, 'alignment');
      cellXfs.push({
        numFmtId: Number(getAttr(xf, 'numFmtId')) || 0,
        fontId: Number(getAttr(xf, 'fontId')) || 0,
        fillId: Number(getAttr(xf, 'fillId')) || 0,
        borderId: Number(getAttr(xf, 'borderId')) || 0,
        hAlign: align ? getAttr(align, 'horizontal') : '',
        vAlign: align ? getAttr(align, 'vertical') : '',
        wrapText: Boolean(align && getAttr(align, 'wrapText') === '1'),
      });
    }
  }

  return { numFmts, fonts, fills, borders, cellXfs };
}

function parseSharedStrings(xmlText) {
  const doc = parseXml(xmlText);
  return getByLocalName(doc, 'si').map(si =>
    getByLocalName(si, 't')
      .filter(t => !t.parentNode || t.parentNode.localName !== 'rPh')
      .map(t => t.textContent || '')
      .join('')
  );
}

async function extractExcelDrawingAssets(zip, sheetPath, themeColors, createdUrls, mediaState) {
  const charts = [];
  const images = [];
  const { map: sheetRels } = await loadRelsMap(zip, sheetPath);
  for (const [, targetPath] of sheetRels.entries()) {
    if (!/\/drawings\/drawing\d*\.xml$/i.test(targetPath) && !/drawings\//i.test(targetPath)) continue;
    const drawingFile = getZipFileCaseInsensitive(zip, targetPath);
    if (!drawingFile) continue;
    const drawingDoc = parseXml(await drawingFile.async('text'));
    const { map: drawRels } = await loadRelsMap(zip, targetPath);

    // Embedded charts inside Excel drawing
    for (const chRef of getByLocalName(drawingDoc, 'chart')) {
      const rId = getRIdAttr(chRef);
      const chartPath = drawRels.get(rId);
      if (!chartPath) continue;
      const chartFile = getZipFileCaseInsensitive(zip, chartPath);
      if (!chartFile) continue;
      const parsedChart = parseOoxmlChartXml(await chartFile.async('text'), themeColors);
      if (parsedChart) charts.push(parsedChart);
    }

    // Embedded pictures inside Excel drawing
    for (const blip of getByLocalName(drawingDoc, 'blip')) {
      if (mediaState.bytes >= MAX_MEDIA_BYTES) break;
      const rId = getRIdAttr(blip);
      const mediaPath = drawRels.get(rId);
      const mime = mediaMimeForPath(mediaPath);
      if (!mediaPath || !mime) continue;
      const mediaFile = getZipFileCaseInsensitive(zip, mediaPath);
      if (!mediaFile) continue;
      const bytes = await mediaFile.async('uint8array');
      if (mediaState.bytes + bytes.byteLength > MAX_MEDIA_BYTES) continue;
      mediaState.bytes += bytes.byteLength;
      const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
      createdUrls.push(url);
      images.push({ url, alt: `Immagine ${images.length + 1}` });
    }
  }
  return { charts, images };
}

function buildCellStyle(xf, styles) {
  if (!xf) return null;
  const font = styles.fonts[xf.fontId];
  const fill = styles.fills[xf.fillId];
  const border = styles.borders[xf.borderId];
  const out = {};

  if (fill) out.backgroundColor = fill;
  if (font) {
    if (font.color) out.color = font.color;
    if (font.bold) out.fontWeight = 700;
    if (font.italic) out.fontStyle = 'italic';
    if (font.underline && font.strike) out.textDecoration = 'underline line-through';
    else if (font.underline) out.textDecoration = 'underline';
    else if (font.strike) out.textDecoration = 'line-through';
    if (font.size && Number.isFinite(font.size)) {
      out.fontSize = `${Math.max(9, Math.min(28, font.size * 1.2)).toFixed(1)}px`;
    }
    if (font.family) out.fontFamily = `"${font.family}", Calibri, system-ui, sans-serif`;
  }
  if (border) {
    if (border.top) out.borderTop = border.top;
    if (border.right) out.borderRight = border.right;
    if (border.bottom) out.borderBottom = border.bottom;
    if (border.left) out.borderLeft = border.left;
  }
  if (xf.hAlign) {
    const alignMap = { left: 'left', center: 'center', right: 'right', justify: 'justify', centerContinuous: 'center' };
    if (alignMap[xf.hAlign]) out.textAlign = alignMap[xf.hAlign];
  }
  if (xf.vAlign) {
    const vMap = { top: 'top', center: 'middle', bottom: 'bottom' };
    if (vMap[xf.vAlign]) out.verticalAlign = vMap[xf.vAlign];
  }
  if (xf.wrapText) out.whiteSpace = 'pre-wrap';

  return Object.keys(out).length > 0 ? out : null;
}

export async function parseXlsxBuffer(arrayBuffer) {
  const zip = await JSZip.loadAsync(arrayBuffer);
  const createdUrls = [];
  const mediaState = { bytes: 0 };

  const dispose = () => {
    for (const url of createdUrls) {
      try { URL.revokeObjectURL(url); } catch { /* ignore */ }
    }
    createdUrls.length = 0;
  };

  try {
    let themeColors = { ...DEFAULT_THEME_COLORS };
    const themeFile = getZipFileCaseInsensitive(zip, 'xl/theme/theme1.xml');
    if (themeFile) {
      themeColors = parseThemeXml(await themeFile.async('text')).colors;
    }

    const stylesFile = getZipFileCaseInsensitive(zip, 'xl/styles.xml');
    const styles = parseExcelStyles(stylesFile ? await stylesFile.async('text') : '', themeColors);

    let sharedStrings = [];
    const ssFile = getZipFileCaseInsensitive(zip, 'xl/sharedStrings.xml');
    if (ssFile) {
      sharedStrings = parseSharedStrings(await ssFile.async('text'));
    }

    const { map: relMap } = await loadRelsMap(zip, 'xl/workbook.xml');

    const sheetDefs = [];
    const wbFile = getZipFileCaseInsensitive(zip, 'xl/workbook.xml');
    if (wbFile) {
      const wbDoc = parseXml(await wbFile.async('text'));
      for (const sh of getByLocalName(wbDoc, 'sheet')) {
        if (getAttr(sh, 'state') === 'hidden' || getAttr(sh, 'state') === 'veryHidden') continue;
        const name = getAttr(sh, 'name') || `Foglio ${sheetDefs.length + 1}`;
        const rId = getRIdAttr(sh);
        const path = relMap.get(rId) || '';
        if (path && getZipFileCaseInsensitive(zip, path)) {
          sheetDefs.push({ name, path });
        }
        if (sheetDefs.length >= MAX_SHEETS) break;
      }
    }

    if (sheetDefs.length === 0) {
      const fallbackPaths = Object.keys(zip.files)
        .filter(k => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
        .slice(0, MAX_SHEETS);
      fallbackPaths.forEach((path, idx) => {
        sheetDefs.push({ name: `Foglio ${idx + 1}`, path });
      });
    }

    const sheets = [];
    const formulaModels = [];

    for (const def of sheetDefs) {
      const sheetFile = getZipFileCaseInsensitive(zip, def.path);
      if (!sheetFile) continue;
      const doc = parseXml(await sheetFile.async('text'));

      // Column widths
      const colWidths = [];
      for (const colEl of getByLocalName(doc, 'col')) {
        const min = Number(getAttr(colEl, 'min'));
        const max = Number(getAttr(colEl, 'max'));
        const width = Number(getAttr(colEl, 'width'));
        if (!Number.isFinite(min) || !Number.isFinite(max) || !Number.isFinite(width)) continue;
        const px = Math.max(36, Math.min(420, Math.round(width * 7.6 + 6)));
        for (let c = min - 1; c <= Math.min(max - 1, MAX_COLS - 1); c += 1) {
          if (c >= 0) colWidths[c] = px;
        }
      }

      // Parse rows by real Excel row number (1-indexed `r` attr)
      const rowNodes = getByLocalName(doc, 'row');
      const rowMap = new Map();
      const rowHeights = new Map();
      const sharedFormulas = new Map(); // si -> { row, col, formula }
      const modelCells = new Map();
      const cellXfsByKey = new Map();
      let maxRowIdx = -1;
      let maxColFound = 0;

      for (const rNode of rowNodes) {
        const rAttr = Number(getAttr(rNode, 'r'));
        const rIdx = Number.isInteger(rAttr) && rAttr > 0 ? rAttr - 1 : maxRowIdx + 1;
        if (rIdx >= 2000) continue; // cap memory while still evaluating deep ranges
        const isVisibleRow = rIdx < MAX_ROWS;
        if (isVisibleRow && rIdx > maxRowIdx) maxRowIdx = rIdx;

        if (isVisibleRow) {
          const htAttr = Number(getAttr(rNode, 'ht'));
          if (Number.isFinite(htAttr) && htAttr > 0) {
            rowHeights.set(rIdx, Math.max(18, Math.min(260, Math.round(htAttr * 1.333))));
          }
        }

        const cells = isVisibleRow ? [] : null;
        let autoCol = 0;
        for (const cNode of getDirectChildrenByLocalName(rNode, 'c')) {
          const ref = getAttr(cNode, 'r');
          const cIdx = ref ? colIndexFromRef(ref) : autoCol;
          const idx = cIdx >= 0 ? cIdx : autoCol;
          autoCol = idx + 1;
          if (idx >= 100) continue;

          const t = getAttr(cNode, 't');
          const sIdxAttr = getAttr(cNode, 's');
          const xf = sIdxAttr !== '' ? styles.cellXfs[Number(sIdxAttr)] : null;
          const vNode = firstDirectChild(cNode, 'v');
          const rawV = vNode?.textContent ?? '';

          // Extract formula (including Excel shared formula expansion)
          let formula = '';
          const fNode = firstDirectChild(cNode, 'f');
          if (fNode) {
            const fType = getAttr(fNode, 't');
            const si = getAttr(fNode, 'si');
            const directFormula = (fNode.textContent || '').trim();
            if (fType === 'shared' && si !== '') {
              if (directFormula) {
                formula = directFormula;
                sharedFormulas.set(si, { row: rIdx, col: idx, formula: directFormula });
              } else if (sharedFormulas.has(si)) {
                const master = sharedFormulas.get(si);
                formula = shiftFormulaReferences(master.formula, rIdx - master.row, idx - master.col);
              }
            } else if (directFormula) {
              formula = directFormula;
            }
          }

          let value = '';
          let isNumeric = false;
          let isBoolean = false;
          let isString = false;
          let modelRawValue = '';

          if (t === 's') {
            isString = true;
            const sIdx = Number(rawV);
            value = Number.isInteger(sIdx) && sharedStrings[sIdx] !== undefined ? sharedStrings[sIdx] : '';
            modelRawValue = value;
          } else if (t === 'inlineStr') {
            isString = true;
            value = getByLocalName(cNode, 't').map(el => el.textContent || '').join('');
            modelRawValue = value;
          } else if (t === 'b') {
            isBoolean = true;
            value = rawV === '1' ? 'VERO' : 'FALSO';
            modelRawValue = rawV === '1';
          } else if (t === 'str' || t === 'e') {
            isString = t === 'str';
            value = rawV;
            modelRawValue = rawV;
          } else {
            modelRawValue = rawV;
            if (rawV !== '' && Number.isFinite(Number(rawV))) {
              isNumeric = true;
              const fmtCode = xf ? styles.numFmts.get(xf.numFmtId) : null;
              value = formatExcelNumber(rawV, xf?.numFmtId || 0, fmtCode);
            } else {
              value = rawV;
            }
          }

          if (formula || modelRawValue !== '') {
            modelCells.set(`${rIdx}:${idx}`, {
              rawValue: modelRawValue,
              cachedValue: rawV !== '' ? (t === 's' ? modelRawValue : rawV) : '',
              formula,
              isNumeric,
              isBoolean,
              isString,
            });
          }

          if (isVisibleRow && idx < MAX_COLS) {
            const style = buildCellStyle(xf, styles);
            if (value !== '' || formula || style) {
              while (cells.length < idx) cells.push(null);
              cells[idx] = {
                value,
                style,
                isNumeric,
                formula: formula ? `=${formula.replace(/^=/, '')}` : null,
              };
              if (xf) cellXfsByKey.set(`${rIdx}:${idx}`, xf);
              if (idx + 1 > maxColFound) maxColFound = idx + 1;
            }
          }
        }
        if (isVisibleRow) rowMap.set(rIdx, cells);
      }

      formulaModels.push({ name: def.name, cells: modelCells });

      // Merged cells
      const mergeMap = new Map();
      const hiddenCells = new Set();
      for (const mc of getByLocalName(doc, 'mergeCell')) {
        const ref = getAttr(mc, 'ref');
        const [startRef, endRef] = ref.split(':');
        const s = parseCellRef(startRef);
        const e = parseCellRef(endRef || startRef);
        if (!s || !e) continue;
        if (s.row >= MAX_ROWS || s.col >= MAX_COLS) continue;
        const rEnd = Math.min(e.row, MAX_ROWS - 1);
        const cEnd = Math.min(e.col, MAX_COLS - 1);
        if (rEnd > maxRowIdx) maxRowIdx = rEnd;
        if (cEnd + 1 > maxColFound) maxColFound = cEnd + 1;
        mergeMap.set(`${s.row}:${s.col}`, {
          rowSpan: rEnd - s.row + 1,
          colSpan: cEnd - s.col + 1,
        });
        for (let r = s.row; r <= rEnd; r += 1) {
          for (let c = s.col; c <= cEnd; c += 1) {
            if (r !== s.row || c !== s.col) hiddenCells.add(`${r}:${c}`);
          }
        }
      }

      const rowCount = Math.max(0, maxRowIdx + 1);
      const colCount = Math.min(Math.max(maxColFound, 0), MAX_COLS);
      const rows = [];
      const heights = [];
      for (let r = 0; r < rowCount; r += 1) {
        const src = rowMap.get(r) || [];
        const normalized = [];
        for (let c = 0; c < colCount; c += 1) {
          normalized.push(src[c] || { value: '', style: null, isNumeric: false, formula: null });
        }
        rows.push(normalized);
        heights.push(rowHeights.get(r) || null);
      }

      const normalizedColWidths = [];
      for (let c = 0; c < colCount; c += 1) {
        normalizedColWidths.push(colWidths[c] || 104);
      }

      // Extract embedded charts and images from sheet drawing
      const { charts, images } = await extractExcelDrawingAssets(
        zip,
        def.path,
        themeColors,
        createdUrls,
        mediaState
      );

      const truncated = rowNodes.length > MAX_ROWS;
      sheets.push({
        name: def.name,
        rows,
        colWidths: normalizedColWidths,
        rowHeights: heights,
        merges: Object.fromEntries(mergeMap),
        hiddenCells: Array.from(hiddenCells),
        charts,
        images,
        truncated,
        _cellXfsByKey: cellXfsByKey,
      });
    }

    // Evaluate all formulas across all sheets using fast-formula-parser
    try {
      const evaluated = await evaluateWorkbookFormulas(formulaModels);
      for (const sh of sheets) {
        const sheetRes = evaluated.get(sh.name);
        if (sheetRes) {
          for (const [rcKey, ev] of sheetRes.entries()) {
            const [rStr, cStr] = rcKey.split(':');
            const r = Number(rStr);
            const c = Number(cStr);
            if (!sh.rows[r] || !sh.rows[r][c]) continue;
            const cell = sh.rows[r][c];
            const xf = sh._cellXfsByKey.get(rcKey);
            if (ev.isNumeric) {
              const fmtCode = xf ? styles.numFmts.get(xf.numFmtId) : null;
              cell.value = formatExcelNumber(ev.value, xf?.numFmtId || 0, fmtCode);
              cell.isNumeric = true;
            } else {
              cell.value = String(ev.value ?? '');
              cell.isNumeric = false;
            }
            if (ev.isError) cell.isError = true;
          }
        }
        delete sh._cellXfsByKey;
      }
    } catch {
      for (const sh of sheets) delete sh._cellXfsByKey;
    }

    return { sheets, dispose };
  } catch (err) {
    dispose();
    throw err;
  }
}

// =============================================================================
// POWERPOINT (.pptx) PARSER — Theme, master/layout bg, shapes, tables, charts
// =============================================================================

function parseXfrm(node, fallback = null) {
  const xfrm = node ? firstByLocalName(node, 'xfrm') : null;
  if (!xfrm) return fallback;
  const off = firstDirectChild(xfrm, 'off');
  const ext = firstDirectChild(xfrm, 'ext');
  if (!off && !ext) return fallback;
  const x = off ? Number(getAttr(off, 'x')) / EMU_PER_PIXEL : (fallback?.x || 0);
  const y = off ? Number(getAttr(off, 'y')) / EMU_PER_PIXEL : (fallback?.y || 0);
  const w = ext ? Number(getAttr(ext, 'cx')) / EMU_PER_PIXEL : (fallback?.w || 0);
  const h = ext ? Number(getAttr(ext, 'cy')) / EMU_PER_PIXEL : (fallback?.h || 0);
  const rotRaw = Number(getAttr(xfrm, 'rot'));
  const rot = Number.isFinite(rotRaw) ? rotRaw / 60000 : 0;
  const flipH = getAttr(xfrm, 'flipH') === '1';
  const flipV = getAttr(xfrm, 'flipV') === '1';
  const chOff = firstDirectChild(xfrm, 'chOff');
  const chExt = firstDirectChild(xfrm, 'chExt');
  return {
    x: Number.isFinite(x) ? x : 0,
    y: Number.isFinite(y) ? y : 0,
    w: Number.isFinite(w) ? Math.max(0, w) : 0,
    h: Number.isFinite(h) ? Math.max(0, h) : 0,
    rot,
    flipH,
    flipV,
    chOff: chOff ? { x: Number(getAttr(chOff, 'x')) / EMU_PER_PIXEL, y: Number(getAttr(chOff, 'y')) / EMU_PER_PIXEL } : null,
    chExt: chExt ? { w: Number(getAttr(chExt, 'cx')) / EMU_PER_PIXEL, h: Number(getAttr(chExt, 'cy')) / EMU_PER_PIXEL } : null,
  };
}

function mapChildTransform(box, parentTransform) {
  if (!parentTransform) return box;
  const { sx, sy, ox, oy, chx, chy } = parentTransform;
  return {
    ...box,
    x: ox + (box.x - chx) * sx,
    y: oy + (box.y - chy) * sy,
    w: box.w * sx,
    h: box.h * sy,
  };
}

function extractLineStyle(spPr, themeColors, colorMap) {
  if (!spPr) return null;
  const ln = firstDirectChild(spPr, 'ln');
  if (!ln) return null;
  if (firstDirectChild(ln, 'noFill')) return null;
  const color = extractFillColor(ln, themeColors, colorMap);
  if (!color || color === 'none') return null;
  const wRaw = Number(getAttr(ln, 'w'));
  const width = Number.isFinite(wRaw) && wRaw > 0 ? Math.max(0.75, wRaw / EMU_PER_PIXEL) : 1;
  const prstDash = firstDirectChild(ln, 'prstDash');
  const dashVal = prstDash ? getAttr(prstDash, 'val') : '';
  const style = /dash/i.test(dashVal) ? 'dashed' : /dot/i.test(dashVal) ? 'dotted' : 'solid';
  return { width, color, style };
}

function extractRunStyle(rPr, defaultRPr, theme, colorMap) {
  const src = rPr || {};
  const szRaw = (rPr && getAttr(rPr, 'sz')) || (defaultRPr && getAttr(defaultRPr, 'sz')) || '';
  const fontSizePt = szRaw ? Number(szRaw) / 100 : null;
  const boldAttr = rPr && getAttr(rPr, 'b');
  const defBold = defaultRPr && getAttr(defaultRPr, 'b');
  const bold = boldAttr === '1' || (boldAttr !== '0' && defBold === '1');

  const italicAttr = rPr && getAttr(rPr, 'i');
  const defItalic = defaultRPr && getAttr(defaultRPr, 'i');
  const italic = italicAttr === '1' || (italicAttr !== '0' && defItalic === '1');

  const uAttr = (rPr && getAttr(rPr, 'u')) || '';
  const underline = Boolean(uAttr && uAttr !== 'none');

  const strikeAttr = (rPr && getAttr(rPr, 'strike')) || '';
  const strike = Boolean(strikeAttr && strikeAttr !== 'noStrike');

  let color = rPr ? extractFillColor(rPr, theme.colors, colorMap) : null;
  if ((!color || color === 'none') && defaultRPr) {
    color = extractFillColor(defaultRPr, theme.colors, colorMap);
  }
  if (color === 'none') color = null;

  const latin = (src && firstDirectChild(src, 'latin')) || (defaultRPr && firstDirectChild(defaultRPr, 'latin'));
  const rawTypeface = latin ? getAttr(latin, 'typeface') : '';
  const fontFamily = resolveFontFamily(rawTypeface, theme);

  return {
    fontSizePt: fontSizePt && Number.isFinite(fontSizePt) ? fontSizePt : null,
    bold,
    italic,
    underline,
    strike,
    color,
    fontFamily: fontFamily || '',
  };
}

function extractRichParagraphs(txBody, theme, colorMap, placeholderDefaults = null) {
  if (!txBody) return { paragraphs: [], anchor: 't', pad: [5, 9, 5, 9] };
  const bodyPr = firstDirectChild(txBody, 'bodyPr');
  const anchor = (bodyPr && getAttr(bodyPr, 'anchor')) || placeholderDefaults?.anchor || 't';
  const lIns = bodyPr && getAttr(bodyPr, 'lIns') !== '' ? Number(getAttr(bodyPr, 'lIns')) / EMU_PER_PIXEL : 9;
  const rIns = bodyPr && getAttr(bodyPr, 'rIns') !== '' ? Number(getAttr(bodyPr, 'rIns')) / EMU_PER_PIXEL : 9;
  const tIns = bodyPr && getAttr(bodyPr, 'tIns') !== '' ? Number(getAttr(bodyPr, 'tIns')) / EMU_PER_PIXEL : 5;
  const bIns = bodyPr && getAttr(bodyPr, 'bIns') !== '' ? Number(getAttr(bodyPr, 'bIns')) / EMU_PER_PIXEL : 5;

  const paragraphs = [];
  let autoNumCounter = 1;

  for (const p of getDirectChildrenByLocalName(txBody, 'p')) {
    const pPr = firstDirectChild(p, 'pPr');
    const lvlRaw = pPr ? Number(getAttr(pPr, 'lvl')) : 0;
    const level = Number.isInteger(lvlRaw) && lvlRaw > 0 ? Math.min(lvlRaw, 4) : 0;
    const align = (pPr && getAttr(pPr, 'algn')) || placeholderDefaults?.align || 'l';
    const defRPr = (pPr && firstDirectChild(pPr, 'defRPr')) || placeholderDefaults?.defRPr || null;

    const buNone = pPr && firstDirectChild(pPr, 'buNone');
    const buChar = pPr && firstDirectChild(pPr, 'buChar');
    const buAutoNum = pPr && firstDirectChild(pPr, 'buAutoNum');
    let bullet = null;
    if (!buNone && buChar) {
      bullet = getAttr(buChar, 'char') || '•';
      autoNumCounter = 1;
    } else if (!buNone && buAutoNum) {
      bullet = `${autoNumCounter}.`;
      autoNumCounter += 1;
    } else if (!buNone && !placeholderDefaults?.noBullet && level > 0) {
      bullet = '•';
    } else {
      autoNumCounter = 1;
    }

    const runs = [];
    for (const child of Array.from(p.childNodes)) {
      if (child.nodeType !== 1) continue;
      if (child.localName === 'r') {
        const rPr = firstDirectChild(child, 'rPr');
        const t = firstDirectChild(child, 't');
        const text = t?.textContent || '';
        if (!text) continue;
        runs.push({ text, style: extractRunStyle(rPr, defRPr, theme, colorMap) });
      } else if (child.localName === 'fld') {
        const rPr = firstDirectChild(child, 'rPr');
        const t = firstDirectChild(child, 't');
        const text = t?.textContent || '';
        if (!text) continue;
        runs.push({ text, style: extractRunStyle(rPr, defRPr, theme, colorMap) });
      } else if (child.localName === 'br') {
        runs.push({ text: '\n', style: {} });
      }
    }

    if (runs.length === 0) continue;
    paragraphs.push({
      runs,
      align,
      level,
      bullet,
      spaceAfterPx: (() => {
        const spcAft = pPr ? firstDirectChild(pPr, 'spcAft') : null;
        const pts = spcAft ? firstDirectChild(spcAft, 'spcPts') : null;
        return pts ? (Number(getAttr(pts, 'val')) / 100) * 1.333 : 0;
      })(),
    });
  }

  return {
    paragraphs,
    anchor,
    pad: [tIns, rIns, bIns, lIns],
  };
}

function parseColorMap(doc) {
  const clrMap = firstByLocalName(doc, 'clrMap');
  if (!clrMap) return null;
  const map = {};
  for (const attr of Array.from(clrMap.attributes || [])) {
    map[attr.localName] = attr.value;
  }
  return Object.keys(map).length > 0 ? map : null;
}

async function resolveBackground(zip, doc, relsMap, themeColors, colorMap, createdUrls, mediaState) {
  const cSld = firstByLocalName(doc, 'cSld');
  const bg = cSld ? firstDirectChild(cSld, 'bg') : null;
  if (!bg) return null;

  const bgPr = firstDirectChild(bg, 'bgPr');
  if (bgPr) {
    const blip = firstByLocalName(bgPr, 'blip');
    if (blip && mediaState.bytes < MAX_MEDIA_BYTES) {
      const rId = getRIdAttr(blip);
      const mediaPath = relsMap.get(rId);
      const mime = mediaMimeForPath(mediaPath);
      const mediaFile = mediaPath ? getZipFileCaseInsensitive(zip, mediaPath) : null;
      if (mediaFile && mime) {
        const bytes = await mediaFile.async('uint8array');
        if (mediaState.bytes + bytes.byteLength <= MAX_MEDIA_BYTES) {
          mediaState.bytes += bytes.byteLength;
          const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
          createdUrls.push(url);
          return { type: 'image', value: url };
        }
      }
    }
    const fill = extractFillColor(bgPr, themeColors, colorMap);
    if (fill && fill !== 'none') return { type: 'fill', value: fill };
  }

  const bgRef = firstDirectChild(bg, 'bgRef');
  if (bgRef) {
    const clrNode = Array.from(bgRef.childNodes).find(n => n.nodeType === 1);
    const clr = resolveDrawingColor(clrNode, themeColors, colorMap);
    if (clr) return { type: 'fill', value: clr };
  }

  return null;
}

function placeholderStyleHint(phType, isMasterOrLayout = false) {
  if (phType === 'ctrTitle') return { defaultSizePt: 40, bold: true, align: 'ctr', anchor: 'b', noBullet: true };
  if (phType === 'title') return { defaultSizePt: 28, bold: true, align: 'l', anchor: 'ctr', noBullet: true };
  if (phType === 'subTitle') return { defaultSizePt: 20, bold: false, align: 'ctr', anchor: 't', noBullet: true };
  if (isMasterOrLayout) return { defaultSizePt: 14, bold: false, align: 'l', anchor: 't', noBullet: false };
  return { defaultSizePt: 16, bold: false, align: 'l', anchor: 't', noBullet: false };
}

async function parsePptxTable(tblNode, box, theme, colorMap) {
  const tblGrid = firstDirectChild(tblNode, 'tblGrid');
  const rawColWidths = tblGrid
    ? getDirectChildrenByLocalName(tblGrid, 'gridCol').map(gc => Number(getAttr(gc, 'w')) / EMU_PER_PIXEL)
    : [];
  const totalGridW = rawColWidths.reduce((s, w) => s + (Number.isFinite(w) ? w : 0), 0);
  const colWidths = totalGridW > 0 && box.w > 0
    ? rawColWidths.map(w => (w / totalGridW) * box.w)
    : rawColWidths;

  const rows = [];
  for (const tr of getDirectChildrenByLocalName(tblNode, 'tr').slice(0, 50)) {
    const hRaw = Number(getAttr(tr, 'h'));
    const heightPx = Number.isFinite(hRaw) && hRaw > 0 ? hRaw / EMU_PER_PIXEL : null;
    const cells = [];
    for (const tc of getDirectChildrenByLocalName(tr, 'tc').slice(0, 20)) {
      const hMerge = getAttr(tc, 'hMerge') === '1';
      const vMerge = getAttr(tc, 'vMerge') === '1';
      if (hMerge || vMerge) continue;
      const colSpan = Number(getAttr(tc, 'gridSpan')) || 1;
      const rowSpan = Number(getAttr(tc, 'rowSpan')) || 1;
      const tcPr = firstDirectChild(tc, 'tcPr');
      const fill = tcPr ? extractFillColor(tcPr, theme.colors, colorMap) : null;
      const txBody = firstDirectChild(tc, 'txBody');
      const { paragraphs } = extractRichParagraphs(txBody, theme, colorMap, { noBullet: true });
      cells.push({
        colSpan,
        rowSpan,
        fill: fill && fill !== 'none' ? fill : null,
        paragraphs,
      });
    }
    rows.push({ heightPx, cells });
  }
  return { colWidths, rows };
}

async function walkSpTree(
  spTree,
  { zip, relsMap, theme, colorMap, createdUrls, mediaState, parentTransform = null, fromMaster = false }
) {
  const elements = [];
  if (!spTree) return elements;

  for (const node of Array.from(spTree.childNodes)) {
    if (node.nodeType !== 1) continue;
    const tag = node.localName;

    if (tag === 'grpSp') {
      const grpSpPr = firstDirectChild(node, 'grpSpPr');
      const rawBox = parseXfrm(grpSpPr, null);
      let nextTransform = parentTransform;
      if (rawBox && rawBox.chExt && rawBox.chExt.w > 0 && rawBox.chExt.h > 0) {
        const mapped = mapChildTransform(rawBox, parentTransform);
        nextTransform = {
          ox: mapped.x,
          oy: mapped.y,
          sx: mapped.w / rawBox.chExt.w,
          sy: mapped.h / rawBox.chExt.h,
          chx: rawBox.chOff?.x || 0,
          chy: rawBox.chOff?.y || 0,
        };
      }
      const children = await walkSpTree(node, {
        zip, relsMap, theme, colorMap, createdUrls, mediaState, parentTransform: nextTransform, fromMaster,
      });
      elements.push(...children);
      continue;
    }

    if (tag === 'sp' || tag === 'cxnSp') {
      const nvSpPr = firstDirectChild(node, 'nvSpPr') || firstDirectChild(node, 'nvCxnSpPr');
      const ph = nvSpPr ? firstByLocalName(nvSpPr, 'ph') : null;
      const phType = ph ? getAttr(ph, 'type') : '';
      // Skip master/layout placeholder text boxes (we only want decorative master shapes)
      if (fromMaster && ph) continue;

      const spPr = firstDirectChild(node, 'spPr');
      const rawBox = parseXfrm(spPr, null);
      if (!rawBox || (rawBox.w <= 0 && rawBox.h <= 0)) continue;
      const box = mapChildTransform(rawBox, parentTransform);

      const prstGeom = spPr ? firstDirectChild(spPr, 'prstGeom') : null;
      const geom = prstGeom ? getAttr(prstGeom, 'prst') : (tag === 'cxnSp' ? 'line' : 'rect');

      let fill = extractFillColor(spPr, theme.colors, colorMap);
      if (fill === null) {
        const styleEl = firstDirectChild(node, 'style');
        const fillRef = styleEl ? firstDirectChild(styleEl, 'fillRef') : null;
        if (fillRef && Number(getAttr(fillRef, 'idx')) > 0) {
          const clrNode = Array.from(fillRef.childNodes).find(n => n.nodeType === 1);
          fill = resolveDrawingColor(clrNode, theme.colors, colorMap);
        }
      }
      if (fill === 'none') fill = null;

      let line = extractLineStyle(spPr, theme.colors, colorMap);
      if (!line && tag === 'cxnSp') {
        const styleEl = firstDirectChild(node, 'style');
        const lnRef = styleEl ? firstDirectChild(styleEl, 'lnRef') : null;
        if (lnRef) {
          const clrNode = Array.from(lnRef.childNodes).find(n => n.nodeType === 1);
          const clr = resolveDrawingColor(clrNode, theme.colors, colorMap);
          if (clr) line = { width: 1.5, color: clr, style: 'solid' };
        }
      }

      const txBody = firstDirectChild(node, 'txBody');
      const hint = ph ? placeholderStyleHint(phType, fromMaster) : { defaultSizePt: 14, bold: false, align: 'l', anchor: 't', noBullet: false };
      const rich = txBody ? extractRichParagraphs(txBody, theme, colorMap, hint) : { paragraphs: [], anchor: 't', pad: [4, 8, 4, 8] };

      // Skip totally invisible placeholder boxes
      if (!fill && !line && rich.paragraphs.length === 0) continue;

      elements.push({
        kind: tag === 'cxnSp' ? 'line' : 'shape',
        geom,
        box,
        fill,
        line,
        paragraphs: rich.paragraphs,
        anchor: rich.anchor,
        pad: rich.pad,
        defaultSizePt: hint.defaultSizePt,
        defaultBold: hint.bold,
        isTitle: phType === 'title' || phType === 'ctrTitle',
      });
      continue;
    }

    if (tag === 'pic') {
      const spPr = firstDirectChild(node, 'spPr');
      const rawBox = parseXfrm(spPr, null);
      if (!rawBox || rawBox.w <= 0 || rawBox.h <= 0) continue;
      const box = mapChildTransform(rawBox, parentTransform);

      const blip = firstByLocalName(node, 'blip');
      const rId = blip ? getRIdAttr(blip) : '';
      const mediaPath = relsMap.get(rId);
      const mime = mediaMimeForPath(mediaPath);
      if (!mediaPath || !mime || mediaState.bytes >= MAX_MEDIA_BYTES) continue;
      const mediaFile = getZipFileCaseInsensitive(zip, mediaPath);
      if (!mediaFile) continue;
      const bytes = await mediaFile.async('uint8array');
      if (mediaState.bytes + bytes.byteLength > MAX_MEDIA_BYTES) continue;
      mediaState.bytes += bytes.byteLength;
      const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
      createdUrls.push(url);
      const line = extractLineStyle(spPr, theme.colors, colorMap);

      elements.push({
        kind: 'image',
        box,
        url,
        line,
        alt: `Immagine slide`,
      });
      continue;
    }

    if (tag === 'graphicFrame') {
      const rawBox = parseXfrm(node, null);
      if (!rawBox || rawBox.w <= 0 || rawBox.h <= 0) continue;
      const box = mapChildTransform(rawBox, parentTransform);

      // 1. Embedded Chart (<c:chart r:id="..."/>)
      const chartRef = firstByLocalName(node, 'chart');
      if (chartRef) {
        const rId = getRIdAttr(chartRef);
        const chartPath = relsMap.get(rId);
        const chartFile = chartPath ? getZipFileCaseInsensitive(zip, chartPath) : null;
        if (chartFile) {
          const chartData = parseOoxmlChartXml(await chartFile.async('text'), theme.colors);
          if (chartData) {
            elements.push({ kind: 'chart', box, chart: chartData });
            continue;
          }
        }
      }

      // 2. Embedded Table (<a:tbl>)
      const tblNode = firstByLocalName(node, 'tbl');
      if (tblNode) {
        const tableData = await parsePptxTable(tblNode, box, theme, colorMap);
        if (tableData.rows.length > 0) {
          elements.push({ kind: 'table', box, table: tableData });
        }
      }
    }
  }

  return elements;
}

export async function parsePptxBuffer(arrayBuffer) {
  const zip = await JSZip.loadAsync(arrayBuffer);
  const createdUrls = [];
  const mediaState = { bytes: 0 };

  const dispose = () => {
    for (const url of createdUrls) {
      try { URL.revokeObjectURL(url); } catch { /* ignore */ }
    }
    createdUrls.length = 0;
  };

  try {
    // Load theme
    let theme = { colors: { ...DEFAULT_THEME_COLORS }, majorFont: 'Calibri', minorFont: 'Calibri' };
    const themePath = Object.keys(zip.files).find(k => /^ppt\/theme\/theme\d*\.xml$/i.test(k));
    if (themePath) {
      const themeFile = getZipFileCaseInsensitive(zip, themePath);
      if (themeFile) theme = parseThemeXml(await themeFile.async('text'));
    }

    const { map: presRelMap } = await loadRelsMap(zip, 'ppt/presentation.xml');
    let slideW = 960;
    let slideH = 540;
    const slidePaths = [];

    const presFile = getZipFileCaseInsensitive(zip, 'ppt/presentation.xml');
    if (presFile) {
      const doc = parseXml(await presFile.async('text'));
      const sldSz = firstByLocalName(doc, 'sldSz');
      if (sldSz) {
        const cx = Number(getAttr(sldSz, 'cx'));
        const cy = Number(getAttr(sldSz, 'cy'));
        if (Number.isFinite(cx) && cx > 0 && Number.isFinite(cy) && cy > 0) {
          slideW = Math.round(cx / EMU_PER_PIXEL);
          slideH = Math.round(cy / EMU_PER_PIXEL);
        }
      }
      for (const sldId of getByLocalName(doc, 'sldId')) {
        const rId = getRIdAttr(sldId);
        const path = presRelMap.get(rId);
        if (path && getZipFileCaseInsensitive(zip, path)) slidePaths.push(path);
        if (slidePaths.length >= MAX_SLIDES) break;
      }
    }

    if (slidePaths.length === 0) {
      const found = Object.keys(zip.files)
        .filter(k => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
        .slice(0, MAX_SLIDES);
      slidePaths.push(...found);
    }

    // Cache master/layout docs
    const layoutCache = new Map();
    const getLayoutInfo = async (layoutPath) => {
      if (!layoutPath) return null;
      if (layoutCache.has(layoutPath)) return layoutCache.get(layoutPath);
      const file = getZipFileCaseInsensitive(zip, layoutPath);
      if (!file) return null;
      const doc = parseXml(await file.async('text'));
      const { map: rels, typeMap } = await loadRelsMap(zip, layoutPath);
      let masterPath = null;
      for (const [, info] of typeMap.entries()) {
        if (/slideMaster/i.test(info.type) || /slideMasters\//i.test(info.path)) {
          masterPath = info.path;
          break;
        }
      }
      const entry = { doc, rels, masterPath };
      layoutCache.set(layoutPath, entry);
      return entry;
    };

    const slides = [];
    for (let i = 0; i < slidePaths.length; i += 1) {
      const slidePath = slidePaths[i];
      const slideFile = getZipFileCaseInsensitive(zip, slidePath);
      if (!slideFile) continue;

      const doc = parseXml(await slideFile.async('text'));
      const { map: slideRels, typeMap } = await loadRelsMap(zip, slidePath);

      let layoutPath = null;
      for (const [, info] of typeMap.entries()) {
        if (/slideLayout/i.test(info.type) || /slideLayouts\//i.test(info.path)) {
          layoutPath = info.path;
          break;
        }
      }

      const layoutInfo = await getLayoutInfo(layoutPath);
      const masterInfo = layoutInfo?.masterPath ? await getLayoutInfo(layoutInfo.masterPath) : null;
      const colorMap = masterInfo ? parseColorMap(masterInfo.doc) : null;

      // Background inheritance: slide -> layout -> master -> white
      let background = await resolveBackground(zip, doc, slideRels, theme.colors, colorMap, createdUrls, mediaState);
      if (!background && layoutInfo) {
        background = await resolveBackground(zip, layoutInfo.doc, layoutInfo.rels, theme.colors, colorMap, createdUrls, mediaState);
      }
      if (!background && masterInfo) {
        background = await resolveBackground(zip, masterInfo.doc, masterInfo.rels, theme.colors, colorMap, createdUrls, mediaState);
      }
      if (!background) background = { type: 'fill', value: '#FFFFFF' };

      const showMasterSp = getAttr(doc.documentElement, 'showMasterSp') !== '0';
      const elements = [];

      // Decorative shapes from master/layout
      if (showMasterSp && masterInfo) {
        const masterTree = firstByLocalName(masterInfo.doc, 'spTree');
        const masterEls = await walkSpTree(masterTree, {
          zip, relsMap: masterInfo.rels, theme, colorMap, createdUrls, mediaState, fromMaster: true,
        });
        elements.push(...masterEls);
      }
      if (showMasterSp && layoutInfo) {
        const layoutTree = firstByLocalName(layoutInfo.doc, 'spTree');
        const layoutEls = await walkSpTree(layoutTree, {
          zip, relsMap: layoutInfo.rels, theme, colorMap, createdUrls, mediaState, fromMaster: true,
        });
        elements.push(...layoutEls);
      }

      // Slide elements
      const spTree = firstByLocalName(doc, 'spTree');
      const slideEls = await walkSpTree(spTree, {
        zip, relsMap: slideRels, theme, colorMap, createdUrls, mediaState, fromMaster: false,
      });
      elements.push(...slideEls);

      const chartCount = slideEls.filter(e => e.kind === 'chart').length;

      slides.push({
        index: i + 1,
        width: slideW,
        height: slideH,
        background,
        elements,
        chartCount,
      });
    }

    return { slides, width: slideW, height: slideH, dispose };
  } catch (err) {
    dispose();
    throw err;
  }
}
