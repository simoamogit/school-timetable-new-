// Shared pure OOXML helpers for PowerPoint (.pptx) and Excel (.xlsx) parsers.
// Zero raw HTML injection; safe for both browser DOMParser and unit tests (when passed parsed XML docs).

export const EMU_PER_PIXEL = 9525; // 914400 EMU/inch / 96 px/inch

export const DEFAULT_THEME_COLORS = {
  dk1: '#000000',
  lt1: '#FFFFFF',
  dk2: '#1F497D',
  lt2: '#EEECE1',
  accent1: '#4472C4',
  accent2: '#ED7D31',
  accent3: '#A5A5A5',
  accent4: '#FFC000',
  accent5: '#5B9BD5',
  accent6: '#70AD47',
  hlink: '#0563C1',
  folHlink: '#954F72',
  // PowerPoint aliases
  tx1: '#000000',
  bg1: '#FFFFFF',
  tx2: '#1F497D',
  bg2: '#EEECE1',
};

export const CHART_FALLBACK_PALETTE = [
  '#4472C4', '#ED7D31', '#A5A5A5', '#FFC000', '#5B9BD5', '#70AD47',
  '#264478', '#9E480E', '#636363', '#997300', '#255E91', '#43682B',
];

const PRESET_COLORS = {
  black: '#000000', white: '#FFFFFF', red: '#FF0000', green: '#008000', blue: '#0000FF',
  yellow: '#FFFF00', cyan: '#00FFFF', magenta: '#FF00FF', gray: '#808080', grey: '#808080',
  silver: '#C0C0C0', maroon: '#800000', olive: '#808000', lime: '#00FF00', aqua: '#00FFFF',
  teal: '#008080', navy: '#000080', purple: '#800080', orange: '#FFA500', pink: '#FFC0CB',
  brown: '#A52A2A', gold: '#FFD700', darkBlue: '#00008B', darkGreen: '#006400',
  darkRed: '#8B0000', darkGray: '#A9A9A9', lightGray: '#D3D3D3', lightBlue: '#ADD8E6',
  lightGreen: '#90EE90', skyBlue: '#87CEEB', slateGray: '#708090', coral: '#FF7F50',
  crimson: '#DC143C', indigo: '#4B0082', violet: '#EE82EE', beige: '#F5F5DC',
};

// OOXML standard indexed palette (used by older Excel files & default borders)
export const EXCEL_INDEXED_COLORS = [
  '#000000', '#FFFFFF', '#FF0000', '#00FF00', '#0000FF', '#FFFF00', '#FF00FF', '#00FFFF',
  '#000000', '#FFFFFF', '#FF0000', '#00FF00', '#0000FF', '#FFFF00', '#FF00FF', '#00FFFF',
  '#800000', '#008000', '#000080', '#808000', '#800080', '#008080', '#C0C0C0', '#808080',
  '#9999FF', '#993366', '#FFFFCC', '#CCFFFF', '#660066', '#FF8080', '#0066CC', '#CCCCFF',
  '#000080', '#FF00FF', '#FFFF00', '#00FFFF', '#800080', '#800000', '#008080', '#0000FF',
  '#00CCFF', '#CCFFFF', '#CCFFCC', '#FFFF99', '#99CCFF', '#FF99CC', '#CC99FF', '#FFCC99',
  '#3366FF', '#33CCCC', '#99CC00', '#FFCC00', '#FF9900', '#FF6600', '#666699', '#969696',
  '#003366', '#339966', '#003300', '#333300', '#993300', '#993366', '#333399', '#333333',
];

export function parseXml(xmlText) {
  const parser = new DOMParser();
  return parser.parseFromString(String(xmlText || ''), 'application/xml');
}

export function getByLocalName(root, localName) {
  if (!root || !root.getElementsByTagNameNS) return [];
  return Array.from(root.getElementsByTagNameNS('*', localName));
}

export function firstByLocalName(root, localName) {
  return getByLocalName(root, localName)[0] || null;
}

export function getDirectChildrenByLocalName(parent, localName) {
  if (!parent || !parent.childNodes) return [];
  const out = [];
  for (let i = 0; i < parent.childNodes.length; i += 1) {
    const n = parent.childNodes[i];
    if (n.nodeType === 1 && n.localName === localName) out.push(n);
  }
  return out;
}

export function firstDirectChild(parent, localName) {
  return getDirectChildrenByLocalName(parent, localName)[0] || null;
}

export function getAttr(el, name) {
  if (!el || !el.attributes) return '';
  const direct = el.getAttribute(name);
  if (direct !== null) return direct;
  for (let i = 0; i < el.attributes.length; i += 1) {
    const a = el.attributes[i];
    if (a.localName === name || a.name === name) return a.value;
  }
  return '';
}

export function getRIdAttr(el) {
  if (!el || !el.attributes) return '';
  for (let i = 0; i < el.attributes.length; i += 1) {
    const a = el.attributes[i];
    if (a.localName === 'id' && a.prefix) return a.value;
    if (a.localName === 'embed' || a.localName === 'link') return a.value;
  }
  return getAttr(el, 'id');
}

export function resolveZipPath(baseDir, target) {
  const cleanTarget = String(target || '').replace(/\\/g, '/').trim();
  if (!cleanTarget) return '';
  if (cleanTarget.startsWith('/')) return cleanTarget.replace(/^\/+/, '');
  const parts = baseDir.split('/').filter(Boolean);
  for (const seg of cleanTarget.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return parts.join('/');
}

export function getZipFileCaseInsensitive(zip, path) {
  if (!path || !zip?.files) return null;
  const direct = zip.file(path);
  if (direct) return direct;
  const lower = path.toLowerCase();
  const matchKey = Object.keys(zip.files).find(k => k.toLowerCase() === lower);
  return matchKey ? zip.file(matchKey) : null;
}

export function mediaMimeForPath(path) {
  const ext = String(path || '').split('.').pop()?.toLowerCase() || '';
  const map = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    jfif: 'image/jpeg',
    webp: 'image/webp',
    gif: 'image/gif',
    bmp: 'image/bmp',
    svg: 'image/svg+xml',
  };
  return map[ext] || null;
}

export async function loadRelsMap(zip, partPath) {
  const map = new Map();
  const typeMap = new Map();
  const clean = String(partPath || '').replace(/^\/+/, '');
  const slashIdx = clean.lastIndexOf('/');
  const baseDir = slashIdx >= 0 ? clean.slice(0, slashIdx) : '';
  const fileName = slashIdx >= 0 ? clean.slice(slashIdx + 1) : clean;
  const relsPath = baseDir ? `${baseDir}/_rels/${fileName}.rels` : `_rels/${fileName}.rels`;
  const file = getZipFileCaseInsensitive(zip, relsPath);
  if (!file) return { map, typeMap };
  const doc = parseXml(await file.async('text'));
  for (const rel of getByLocalName(doc, 'Relationship')) {
    const id = getAttr(rel, 'Id');
    const target = getAttr(rel, 'Target');
    const mode = getAttr(rel, 'TargetMode');
    const type = getAttr(rel, 'Type');
    if (!id || !target || mode === 'External') continue;
    const resolved = resolveZipPath(baseDir, target);
    map.set(id, resolved);
    typeMap.set(id, { path: resolved, type });
  }
  return { map, typeMap };
}

// --- Color Math ---
function clampByte(n) {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function hexToRgb(hex) {
  const clean = String(hex || '').replace('#', '').trim();
  const full = clean.length === 3
    ? clean.split('').map(c => c + c).join('')
    : clean.length === 8
      ? clean.slice(2)
      : clean;
  if (!/^[0-9a-f]{6}$/i.test(full)) return null;
  return {
    r: parseInt(full.slice(0, 2), 16),
    g: parseInt(full.slice(2, 4), 16),
    b: parseInt(full.slice(4, 6), 16),
  };
}

function rgbToHex({ r, g, b }) {
  const toH = v => clampByte(v).toString(16).padStart(2, '0');
  return `#${toH(r)}${toH(g)}${toH(b)}`;
}

function rgbToHsl({ r, g, b }) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return { h: h / 6, s, l };
}

function hslToRgb({ h, s, l }) {
  if (s === 0) {
    const v = clampByte(l * 255);
    return { r: v, g: v, b: v };
  }
  const hue2rgb = (p, q, t) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return {
    r: clampByte(hue2rgb(p, q, h + 1 / 3) * 255),
    g: clampByte(hue2rgb(p, q, h) * 255),
    b: clampByte(hue2rgb(p, q, h - 1 / 3) * 255),
  };
}

export function applyExcelTint(hex, tint) {
  const t = Number(tint);
  if (!Number.isFinite(t) || t === 0) return hex;
  const rgb = hexToRgb(hex);
  if (!rgb) return hex;
  const hsl = rgbToHsl(rgb);
  if (t < 0) {
    hsl.l = Math.max(0, hsl.l * (1 + t));
  } else {
    hsl.l = Math.min(1, hsl.l * (1 - t) + t);
  }
  return rgbToHex(hslToRgb(hsl));
}

function applyDrawingModifiers(hex, colorNode) {
  let rgb = hexToRgb(hex);
  if (!rgb) return hex;
  let alpha = 1;
  let hsl = rgbToHsl(rgb);
  let hslModified = false;

  for (let i = 0; i < colorNode.childNodes.length; i += 1) {
    const ch = colorNode.childNodes[i];
    if (ch.nodeType !== 1) continue;
    const val = Number(getAttr(ch, 'val'));
    if (!Number.isFinite(val)) continue;
    const f = val / 100000;
    switch (ch.localName) {
      case 'lumMod':
        hsl.l = Math.max(0, Math.min(1, hsl.l * f));
        hslModified = true;
        break;
      case 'lumOff':
        hsl.l = Math.max(0, Math.min(1, hsl.l + f));
        hslModified = true;
        break;
      case 'satMod':
        hsl.s = Math.max(0, Math.min(1, hsl.s * f));
        hslModified = true;
        break;
      case 'satOff':
        hsl.s = Math.max(0, Math.min(1, hsl.s + f));
        hslModified = true;
        break;
      case 'tint':
        if (hslModified) { rgb = hslToRgb(hsl); hslModified = false; }
        rgb = {
          r: rgb.r * f + 255 * (1 - f),
          g: rgb.g * f + 255 * (1 - f),
          b: rgb.b * f + 255 * (1 - f),
        };
        hsl = rgbToHsl(rgb);
        break;
      case 'shade':
        if (hslModified) { rgb = hslToRgb(hsl); hslModified = false; }
        rgb = { r: rgb.r * f, g: rgb.g * f, b: rgb.b * f };
        hsl = rgbToHsl(rgb);
        break;
      case 'alpha':
        alpha = Math.max(0, Math.min(1, f));
        break;
      default:
        break;
    }
  }

  if (hslModified) rgb = hslToRgb(hsl);
  if (alpha < 0.995) {
    return `rgba(${clampByte(rgb.r)}, ${clampByte(rgb.g)}, ${clampByte(rgb.b)}, ${alpha.toFixed(3)})`;
  }
  return rgbToHex(rgb);
}

export function resolveDrawingColor(colorNode, themeColors = DEFAULT_THEME_COLORS, colorMap = null) {
  if (!colorNode) return null;
  let base = null;
  const name = colorNode.localName;
  const val = getAttr(colorNode, 'val');
  if (name === 'srgbClr') {
    base = `#${val}`;
  } else if (name === 'schemeClr') {
    let key = val;
    if (colorMap && colorMap[key]) key = colorMap[key];
    if (key === 'phClr') key = 'accent1';
    base = themeColors[key] || DEFAULT_THEME_COLORS[key] || null;
  } else if (name === 'prstClr') {
    base = PRESET_COLORS[val] || null;
  } else if (name === 'sysClr') {
    const lastClr = getAttr(colorNode, 'lastClr');
    base = lastClr ? `#${lastClr}` : (val === 'windowText' ? '#000000' : '#FFFFFF');
  }
  if (!base) return null;
  return applyDrawingModifiers(base, colorNode);
}

export function extractFillColor(container, themeColors = DEFAULT_THEME_COLORS, colorMap = null) {
  if (!container) return null;
  if (firstDirectChild(container, 'noFill')) return 'none';

  const solid = firstDirectChild(container, 'solidFill');
  if (solid) {
    const clrNode = Array.from(solid.childNodes).find(n => n.nodeType === 1);
    return resolveDrawingColor(clrNode, themeColors, colorMap);
  }

  const grad = firstDirectChild(container, 'gradFill');
  if (grad) {
    const stops = getByLocalName(grad, 'gs').map(gs => {
      const pos = Number(getAttr(gs, 'pos')) / 1000;
      const clrNode = Array.from(gs.childNodes).find(n => n.nodeType === 1);
      const color = resolveDrawingColor(clrNode, themeColors, colorMap);
      return color ? { pos: Number.isFinite(pos) ? pos : 0, color } : null;
    }).filter(Boolean).sort((a, b) => a.pos - b.pos);
    if (stops.length >= 2) {
      const lin = firstByLocalName(grad, 'lin');
      const angRaw = lin ? Number(getAttr(lin, 'ang')) : 0;
      const cssAngle = Number.isFinite(angRaw) ? (angRaw / 60000 + 90) % 360 : 180;
      return `linear-gradient(${cssAngle.toFixed(1)}deg, ${stops.map(s => `${s.color} ${s.pos.toFixed(1)}%`).join(', ')})`;
    }
    if (stops.length === 1) return stops[0].color;
  }

  return null;
}

export function parseThemeXml(xmlText) {
  const colors = { ...DEFAULT_THEME_COLORS };
  let majorFont = 'Calibri';
  let minorFont = 'Calibri';
  if (!xmlText) return { colors, majorFont, minorFont };

  const doc = parseXml(xmlText);
  const clrScheme = firstByLocalName(doc, 'clrScheme');
  if (clrScheme) {
    for (const ch of Array.from(clrScheme.childNodes)) {
      if (ch.nodeType !== 1) continue;
      const srgb = firstDirectChild(ch, 'srgbClr');
      const sys = firstDirectChild(ch, 'sysClr');
      const hex = srgb
        ? `#${getAttr(srgb, 'val')}`
        : sys
          ? `#${getAttr(sys, 'lastClr') || (getAttr(sys, 'val') === 'windowText' ? '000000' : 'FFFFFF')}`
          : null;
      if (hex && /^#[0-9a-f]{6}$/i.test(hex)) {
        colors[ch.localName] = hex;
      }
    }
  }
  colors.tx1 = colors.dk1;
  colors.bg1 = colors.lt1;
  colors.tx2 = colors.dk2;
  colors.bg2 = colors.lt2;

  const fontScheme = firstByLocalName(doc, 'fontScheme');
  if (fontScheme) {
    const maj = firstDirectChild(fontScheme, 'majorFont');
    const min = firstDirectChild(fontScheme, 'minorFont');
    const majLat = maj ? firstDirectChild(maj, 'latin') : null;
    const minLat = min ? firstDirectChild(min, 'latin') : null;
    if (majLat && getAttr(majLat, 'typeface')) majorFont = getAttr(majLat, 'typeface');
    if (minLat && getAttr(minLat, 'typeface')) minorFont = getAttr(minLat, 'typeface');
  }
  return { colors, majorFont, minorFont };
}

export function resolveFontFamily(typeface, theme = { majorFont: 'Calibri', minorFont: 'Calibri' }) {
  if (!typeface) return '';
  if (typeface === '+mj-lt') return theme.majorFont;
  if (typeface === '+mn-lt') return theme.minorFont;
  return typeface;
}

export function extractChartPalette(themeColors = DEFAULT_THEME_COLORS) {
  const keys = ['accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6'];
  const colors = keys.map((k, idx) => themeColors[k] || CHART_FALLBACK_PALETTE[idx]);
  return [...colors, ...CHART_FALLBACK_PALETTE.slice(6)];
}

// --- OOXML Chart (<c:chartSpace>) Parser (Shared by PPTX & XLSX) ---
function extractTextFromRichOrRef(node) {
  if (!node) return '';
  const richTexts = getByLocalName(node, 't').map(el => el.textContent || '').join('').trim();
  if (richTexts) return richTexts;
  const v = firstByLocalName(node, 'v');
  return v ? (v.textContent || '').trim() : '';
}

function extractPointArray(cacheNode, isNumeric = false) {
  if (!cacheNode) return [];
  const pts = getDirectChildrenByLocalName(cacheNode, 'pt');
  if (pts.length === 0) return [];
  let maxIdx = -1;
  const parsed = [];
  for (const pt of pts) {
    const idx = Number(getAttr(pt, 'idx'));
    const vEl = firstDirectChild(pt, 'v');
    const raw = vEl ? (vEl.textContent || '').trim() : '';
    const value = isNumeric ? (raw === '' ? null : Number(raw)) : raw;
    if (Number.isInteger(idx) && idx >= 0) {
      if (idx > maxIdx) maxIdx = idx;
      parsed.push({ idx, value });
    }
  }
  const len = Math.max(parsed.length, maxIdx + 1);
  const out = new Array(len).fill(isNumeric ? null : '');
  for (const item of parsed) {
    if (item.idx < out.length) {
      out[item.idx] = isNumeric && !Number.isFinite(item.value) ? null : item.value;
    }
  }
  return out;
}

function extractSeriesCategories(ser) {
  const cat = firstDirectChild(ser, 'cat') || firstDirectChild(ser, 'xVal');
  if (!cat) return [];
  const strCache = firstByLocalName(cat, 'strCache');
  if (strCache) return extractPointArray(strCache, false);
  const numCache = firstByLocalName(cat, 'numCache');
  if (numCache) return extractPointArray(numCache, false);
  const multi = firstByLocalName(cat, 'multiLvlStrCache');
  if (multi) {
    const lvl = firstByLocalName(multi, 'lvl');
    if (lvl) return extractPointArray(lvl, false);
  }
  return [];
}

function extractSeriesValues(ser) {
  const val = firstDirectChild(ser, 'val') || firstDirectChild(ser, 'yVal');
  if (!val) return [];
  const numCache = firstByLocalName(val, 'numCache');
  if (numCache) return extractPointArray(numCache, true);
  return [];
}

function extractAxisTitle(plotArea, axisTagName) {
  const ax = firstDirectChild(plotArea, axisTagName);
  if (!ax) return '';
  const t = firstDirectChild(ax, 'title');
  return t ? extractTextFromRichOrRef(t) : '';
}

function extractNumFormat(chartEl) {
  const numFmt = firstByLocalName(chartEl, 'numFmt');
  return numFmt ? getAttr(numFmt, 'formatCode') : '';
}

export function parseOoxmlChartXml(xmlText, themeColors = DEFAULT_THEME_COLORS) {
  if (!xmlText) return null;
  const doc = parseXml(xmlText);
  const chartNode = firstByLocalName(doc, 'chart');
  if (!chartNode) return null;
  const plotArea = firstDirectChild(chartNode, 'plotArea');
  if (!plotArea) return null;

  const titleNode = firstDirectChild(chartNode, 'title');
  const title = titleNode ? extractTextFromRichOrRef(titleNode) : '';
  const legendNode = firstDirectChild(chartNode, 'legend');
  const legendPos = legendNode ? (getAttr(firstDirectChild(legendNode, 'legendPos'), 'val') || 'b') : null;

  const palette = extractChartPalette(themeColors);
  const chartTypeTags = [
    ['barChart', 'bar'],
    ['bar3DChart', 'bar'],
    ['lineChart', 'line'],
    ['line3DChart', 'line'],
    ['areaChart', 'area'],
    ['area3DChart', 'area'],
    ['pieChart', 'pie'],
    ['pie3DChart', 'pie'],
    ['doughnutChart', 'doughnut'],
    ['scatterChart', 'scatter'],
    ['radarChart', 'radar'],
  ];

  const series = [];
  let chartType = null;
  let barDir = 'col';
  let grouping = 'clustered';
  let categories = [];
  let hasDataLabels = false;
  let primaryNumFmt = '';

  for (const [tag, normalizedType] of chartTypeTags) {
    const els = getDirectChildrenByLocalName(plotArea, tag);
    for (const el of els) {
      if (!chartType) {
        chartType = normalizedType;
        if (normalizedType === 'bar') {
          barDir = getAttr(firstDirectChild(el, 'barDir'), 'val') || 'col';
        }
        const grp = firstDirectChild(el, 'grouping');
        if (grp) grouping = getAttr(grp, 'val') || 'clustered';
      }
      const typeDLbls = firstDirectChild(el, 'dLbls');
      if (typeDLbls) {
        const showVal = firstDirectChild(typeDLbls, 'showVal');
        if (showVal && getAttr(showVal, 'val') === '1') hasDataLabels = true;
      }

      const serNodes = getDirectChildrenByLocalName(el, 'ser');
      for (const ser of serNodes) {
        const idx = series.length;
        const tx = firstDirectChild(ser, 'tx');
        const name = tx ? extractTextFromRichOrRef(tx) : `Serie ${idx + 1}`;
        const spPr = firstDirectChild(ser, 'spPr');
        const linePr = spPr ? firstDirectChild(spPr, 'ln') : null;
        let color = extractFillColor(spPr, themeColors);
        if ((!color || color === 'none') && linePr) {
          color = extractFillColor(linePr, themeColors);
        }
        if (!color || color === 'none') {
          color = palette[idx % palette.length];
        }

        const serCats = extractSeriesCategories(ser);
        if (serCats.length > categories.length) categories = serCats;

        let values = extractSeriesValues(ser);
        let xValues = null;
        if (normalizedType === 'scatter') {
          const xValNode = firstDirectChild(ser, 'xVal');
          const xNum = xValNode ? firstByLocalName(xValNode, 'numCache') : null;
          xValues = xNum ? extractPointArray(xNum, true) : null;
        }
        if (!primaryNumFmt) {
          const valNode = firstDirectChild(ser, 'val') || firstDirectChild(ser, 'yVal');
          if (valNode) primaryNumFmt = extractNumFormat(valNode);
        }

        // Extract per-point colors for pie/doughnut or custom bar overrides
        const dPtColors = {};
        for (const dPt of getDirectChildrenByLocalName(ser, 'dPt')) {
          const ptIdx = Number(getAttr(firstDirectChild(dPt, 'idx'), 'val'));
          const ptSp = firstDirectChild(dPt, 'spPr');
          const ptClr = extractFillColor(ptSp, themeColors);
          if (Number.isInteger(ptIdx) && ptClr && ptClr !== 'none') {
            dPtColors[ptIdx] = ptClr;
          }
        }

        const serDLbls = firstDirectChild(ser, 'dLbls');
        const showVal = serDLbls ? firstDirectChild(serDLbls, 'showVal') : null;
        if (showVal && getAttr(showVal, 'val') === '1') hasDataLabels = true;

        if (values.some(v => v !== null)) {
          series.push({
            name: name || `Serie ${idx + 1}`,
            type: normalizedType,
            color,
            values,
            xValues,
            pointColors: dPtColors,
          });
        }
      }
    }
  }

  if (!chartType || series.length === 0) return null;

  // Fallback category labels if missing
  const maxLen = Math.max(...series.map(s => s.values.length), categories.length);
  if (categories.length < maxLen) {
    const filled = [...categories];
    for (let i = filled.length; i < maxLen; i += 1) filled.push(String(i + 1));
    categories = filled;
  }

  // Extract explicit slice colors for pie/doughnut charts
  const piePalette = (chartType === 'pie' || chartType === 'doughnut')
    ? categories.map((_, idx) => series[0]?.pointColors?.[idx] || palette[idx % palette.length])
    : null;

  return {
    chartType,
    barDir,
    grouping,
    title,
    legendPos: legendPos === 'n' ? null : legendPos,
    categories,
    series,
    piePalette,
    hasDataLabels,
    numFmt: primaryNumFmt,
    xAxisTitle: extractAxisTitle(plotArea, 'catAx'),
    yAxisTitle: extractAxisTitle(plotArea, 'valAx'),
  };
}

// --- Excel Number Formatting ---
const EXCEL_BUILTIN_FORMATS = {
  0: 'General',
  1: '0',
  2: '0.00',
  3: '#,##0',
  4: '#,##0.00',
  9: '0%',
  10: '0.00%',
  11: '0.00E+00',
  14: 'dd/mm/yyyy',
  15: 'd-mmm-yy',
  16: 'd-mmm',
  17: 'mmm-yy',
  18: 'h:mm',
  19: 'h:mm:ss',
  20: 'h:mm',
  21: 'h:mm:ss',
  22: 'dd/mm/yyyy h:mm',
  37: '#,##0 ;(#,##0)',
  38: '#,##0 ;[Red](#,##0)',
  39: '#,##0.00;(#,##0.00)',
  40: '#,##0.00;[Red](#,##0.00)',
  49: '@',
};

function excelSerialToDate(serial) {
  // Excel epoch is 1899-12-30 (accounts for Lotus 1-2-3 1900 leap year bug)
  const utcMs = Math.round((serial - 25569) * 86400 * 1000);
  const d = new Date(utcMs);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function formatExcelNumber(rawValue, numFmtId, formatCode) {
  const num = Number(rawValue);
  if (!Number.isFinite(num)) return String(rawValue ?? '');

  const rawCode = formatCode || EXCEL_BUILTIN_FORMATS[numFmtId] || 'General';
  if (!rawCode || rawCode === 'General' || rawCode === '@') {
    if (Number.isInteger(num)) return String(num);
    return String(Number(num.toFixed(6)));
  }

  // Use positive section if multi-section format (pos;neg;zero;text)
  const section = rawCode.split(';')[0]
    .replace(/\[[^\]]*\]/g, '')
    .replace(/"([^"]*)"/g, '$1')
    .replace(/\\(.)/g, '$1')
    .replace(/_./g, '')
    .trim();

  // Percentage
  if (section.includes('%')) {
    const decMatch = /\.([0#]+)/.exec(section);
    const decimals = decMatch ? decMatch[1].length : 0;
    return `${(num * 100).toLocaleString('it-IT', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}%`;
  }

  // Date / Time
  if (/[dy]/i.test(section) || (section.includes('h') && section.includes('m'))) {
    const d = excelSerialToDate(num);
    if (d) {
      const dd = String(d.getUTCDate()).padStart(2, '0');
      const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
      const yyyy = d.getUTCFullYear();
      const hh = String(d.getUTCHours()).padStart(2, '0');
      const mi = String(d.getUTCMinutes()).padStart(2, '0');
      const hasDate = /[dy]/i.test(section);
      const hasTime = /h/i.test(section);
      if (hasDate && hasTime) return `${dd}/${mm}/${yyyy} ${hh}:${mi}`;
      if (hasTime) return `${hh}:${mi}`;
      return `${dd}/${mm}/${yyyy}`;
    }
  }

  // Currency / Thousands / Decimals
  const currencyMatch = /(€|\$|£|¥)/.exec(section);
  const decMatch = /\.([0#]+)/.exec(section);
  const decimals = decMatch ? decMatch[1].length : 0;
  const useGrouping = section.includes(',');
  const formatted = num.toLocaleString('it-IT', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
    useGrouping,
  });
  if (currencyMatch) {
    const sym = currencyMatch[1];
    return section.trim().startsWith(sym) ? `${sym} ${formatted}` : `${formatted} ${sym}`;
  }
  return formatted;
}

export function formatChartTick(value, numFmt = '') {
  if (!Number.isFinite(value)) return '';
  if (numFmt && numFmt.includes('%')) return `${Number((value * 100).toFixed(1))}%`;
  if (Math.abs(value) >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (Math.abs(value) >= 10_000) return `${(value / 1_000).toFixed(1)}k`;
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(1)));
}

export function colIndexToLetter(index) {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

export function colIndexFromRef(cellRef) {
  const letters = /^([A-Z]+)/i.exec(String(cellRef || ''))?.[1] || '';
  if (!letters) return -1;
  let col = 0;
  for (let i = 0; i < letters.length; i += 1) {
    col = col * 26 + (letters.toUpperCase().charCodeAt(i) - 64);
  }
  return col - 1;
}

export function parseCellRef(cellRef) {
  const m = /^([A-Z]+)(\d+)$/i.exec(String(cellRef || '').trim());
  if (!m) return null;
  return {
    col: colIndexFromRef(m[1]),
    row: Number(m[2]) - 1,
  };
}
