// Pure browser parsers for .xlsx and .pptx built on jszip + DOMParser.
// Zero raw HTML injection — all output is plain data rendered safely by React JSX.
import JSZip from 'jszip';

const MAX_SHEETS = 25;
const MAX_ROWS = 300;
const MAX_COLS = 40;
const MAX_SLIDES = 100;
const MAX_MEDIA_BYTES = 15 * 1024 * 1024;

function parseXml(xmlText) {
  const parser = new DOMParser();
  return parser.parseFromString(String(xmlText || ''), 'application/xml');
}

function getByLocalName(root, localName) {
  if (!root || !root.getElementsByTagNameNS) return [];
  return Array.from(root.getElementsByTagNameNS('*', localName));
}

function firstByLocalName(root, localName) {
  return getByLocalName(root, localName)[0] || null;
}

function getAttr(el, name) {
  if (!el || !el.attributes) return '';
  const direct = el.getAttribute(name);
  if (direct !== null) return direct;
  for (let i = 0; i < el.attributes.length; i += 1) {
    const a = el.attributes[i];
    if (a.localName === name || a.name === name) return a.value;
  }
  return '';
}

function resolveZipPath(baseDir, target) {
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

function colIndexFromRef(cellRef) {
  const letters = /^([A-Z]+)/i.exec(String(cellRef || ''))?.[1] || '';
  if (!letters) return -1;
  let col = 0;
  for (let i = 0; i < letters.length; i += 1) {
    col = col * 26 + (letters.toUpperCase().charCodeAt(i) - 64);
  }
  return col - 1;
}

function parseSharedStrings(xmlText) {
  const doc = parseXml(xmlText);
  return getByLocalName(doc, 'si').map(si =>
    getByLocalName(si, 't').map(t => t.textContent || '').join('')
  );
}

function getZipFileCaseInsensitive(zip, path) {
  if (!path) return null;
  const direct = zip.file(path);
  if (direct) return direct;
  const lower = path.toLowerCase();
  const matchKey = Object.keys(zip.files).find(k => k.toLowerCase() === lower);
  return matchKey ? zip.file(matchKey) : null;
}

function mediaMimeForPath(path) {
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

export async function parseXlsxBuffer(arrayBuffer) {
  const zip = await JSZip.loadAsync(arrayBuffer);

  let sharedStrings = [];
  const ssFile = getZipFileCaseInsensitive(zip, 'xl/sharedStrings.xml');
  if (ssFile) {
    sharedStrings = parseSharedStrings(await ssFile.async('text'));
  }

  const relMap = new Map();
  const relsFile = getZipFileCaseInsensitive(zip, 'xl/_rels/workbook.xml.rels');
  if (relsFile) {
    const relsDoc = parseXml(await relsFile.async('text'));
    for (const rel of getByLocalName(relsDoc, 'Relationship')) {
      const id = getAttr(rel, 'Id');
      const target = getAttr(rel, 'Target');
      if (id && target) {
        relMap.set(id, resolveZipPath('xl', target));
      }
    }
  }

  const sheetDefs = [];
  const wbFile = getZipFileCaseInsensitive(zip, 'xl/workbook.xml');
  if (wbFile) {
    const wbDoc = parseXml(await wbFile.async('text'));
    for (const sh of getByLocalName(wbDoc, 'sheet')) {
      const name = getAttr(sh, 'name') || `Foglio ${sheetDefs.length + 1}`;
      const rid = getAttr(sh, 'id');
      const path = relMap.get(rid) || '';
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
  for (const def of sheetDefs) {
    const sheetFile = getZipFileCaseInsensitive(zip, def.path);
    if (!sheetFile) continue;
    const doc = parseXml(await sheetFile.async('text'));
    const rowNodes = getByLocalName(doc, 'row');
    const truncated = rowNodes.length > MAX_ROWS;
    const slice = rowNodes.slice(0, MAX_ROWS);

    const rows = [];
    let maxColFound = 0;

    for (const rNode of slice) {
      const row = [];
      let autoCol = 0;
      const cellNodes = getByLocalName(rNode, 'c');
      for (const cNode of cellNodes) {
        const ref = getAttr(cNode, 'r');
        const cIdx = ref ? colIndexFromRef(ref) : autoCol;
        const idx = cIdx >= 0 ? cIdx : autoCol;
        autoCol = idx + 1;
        if (idx >= MAX_COLS) continue;

        const t = getAttr(cNode, 't');
        let value = '';
        if (t === 's') {
          const vNode = firstByLocalName(cNode, 'v');
          const sIdx = Number(vNode?.textContent);
          value = Number.isInteger(sIdx) && sharedStrings[sIdx] !== undefined ? sharedStrings[sIdx] : '';
        } else if (t === 'inlineStr') {
          value = getByLocalName(cNode, 't').map(el => el.textContent || '').join('');
        } else if (t === 'b') {
          const vNode = firstByLocalName(cNode, 'v');
          value = vNode?.textContent === '1' ? 'VERO' : 'FALSO';
        } else {
          const vNode = firstByLocalName(cNode, 'v');
          value = vNode?.textContent ?? '';
        }

        while (row.length < idx) row.push('');
        row[idx] = value;
        if (idx + 1 > maxColFound) maxColFound = idx + 1;
      }
      rows.push(row);
    }

    const colCount = Math.min(maxColFound, MAX_COLS);
    const normalizedRows = rows.map(r => {
      const copy = r.slice(0, colCount);
      while (copy.length < colCount) copy.push('');
      return copy;
    });

    sheets.push({
      name: def.name,
      rows: normalizedRows,
      truncated,
    });
  }

  return sheets;
}

function extractParagraphs(txBody) {
  const paragraphs = [];
  for (const p of getByLocalName(txBody, 'p')) {
    const runs = getByLocalName(p, 'r').map(r => firstByLocalName(r, 't')?.textContent || '');
    const text = runs.join('').trim();
    if (!text) continue;
    const pPr = firstByLocalName(p, 'pPr');
    const buChar = pPr ? firstByLocalName(pPr, 'buChar') : null;
    const buAutoNum = pPr ? firstByLocalName(pPr, 'buAutoNum') : null;
    const buNone = pPr ? firstByLocalName(pPr, 'buNone') : null;
    const lvlRaw = pPr ? Number(getAttr(pPr, 'lvl')) : 0;
    const level = Number.isInteger(lvlRaw) && lvlRaw > 0 ? Math.min(lvlRaw, 3) : 0;
    const isBullet = Boolean(!buNone && (buChar || buAutoNum || level > 0));
    paragraphs.push({ text, isBullet, level });
  }
  return paragraphs;
}

export async function parsePptxBuffer(arrayBuffer) {
  const zip = await JSZip.loadAsync(arrayBuffer);
  const createdUrls = [];
  let mediaBytesUsed = 0;

  const dispose = () => {
    for (const url of createdUrls) {
      try { URL.revokeObjectURL(url); } catch { /* ignore */ }
    }
    createdUrls.length = 0;
  };

  try {
    const presRelMap = new Map();
    const presRelsFile = getZipFileCaseInsensitive(zip, 'ppt/_rels/presentation.xml.rels');
    if (presRelsFile) {
      const doc = parseXml(await presRelsFile.async('text'));
      for (const rel of getByLocalName(doc, 'Relationship')) {
        const id = getAttr(rel, 'Id');
        const target = getAttr(rel, 'Target');
        if (id && target) presRelMap.set(id, resolveZipPath('ppt', target));
      }
    }

    const slidePaths = [];
    const presFile = getZipFileCaseInsensitive(zip, 'ppt/presentation.xml');
    if (presFile) {
      const doc = parseXml(await presFile.async('text'));
      for (const sldId of getByLocalName(doc, 'sldId')) {
        const rid = getAttr(sldId, 'id');
        // Prefer r:id attribute explicitly since sldId also has numeric `id`
        const rIdAttr = Array.from(sldId.attributes || []).find(a => a.localName === 'id' && a.prefix);
        const targetRid = rIdAttr?.value || rid;
        const path = presRelMap.get(targetRid);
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

    const slides = [];
    for (let i = 0; i < slidePaths.length; i += 1) {
      const slidePath = slidePaths[i];
      const slideFile = getZipFileCaseInsensitive(zip, slidePath);
      if (!slideFile) continue;

      const doc = parseXml(await slideFile.async('text'));
      const baseDir = slidePath.split('/').slice(0, -1).join('/');
      const fileName = slidePath.split('/').pop();
      const relsPath = `${baseDir}/_rels/${fileName}.rels`;
      const slideRels = new Map();

      const slideRelsFile = getZipFileCaseInsensitive(zip, relsPath);
      if (slideRelsFile) {
        const relsDoc = parseXml(await slideRelsFile.async('text'));
        for (const rel of getByLocalName(relsDoc, 'Relationship')) {
          const id = getAttr(rel, 'Id');
          const target = getAttr(rel, 'Target');
          if (id && target) slideRels.set(id, resolveZipPath(baseDir, target));
        }
      }

      let title = '';
      const blocks = [];
      const tables = [];
      const images = [];

      // Text shapes
      for (const sp of getByLocalName(doc, 'sp')) {
        const ph = firstByLocalName(sp, 'ph');
        const phType = ph ? getAttr(ph, 'type') : '';
        const txBody = firstByLocalName(sp, 'txBody');
        if (!txBody) continue;
        const paras = extractParagraphs(txBody);
        if (paras.length === 0) continue;

        if (!title && (phType === 'title' || phType === 'ctrTitle')) {
          title = paras.map(p => p.text).join(' ');
        } else {
          blocks.push(paras);
        }
      }

      // Tables
      for (const tbl of getByLocalName(doc, 'tbl')) {
        const rows = [];
        for (const tr of getByLocalName(tbl, 'tr').slice(0, 50)) {
          const cells = getByLocalName(tr, 'tc').slice(0, 15).map(tc =>
            extractParagraphs(tc).map(p => p.text).join('\n')
          );
          if (cells.some(c => c.length > 0)) rows.push(cells);
        }
        if (rows.length > 0) tables.push(rows);
      }

      // Embedded images
      for (const blip of getByLocalName(doc, 'blip')) {
        if (mediaBytesUsed >= MAX_MEDIA_BYTES) break;
        const embedAttr = Array.from(blip.attributes || []).find(a => a.localName === 'embed');
        const rId = embedAttr?.value || '';
        const mediaPath = slideRels.get(rId);
        const mime = mediaMimeForPath(mediaPath);
        if (!mediaPath || !mime) continue;
        const mediaFile = getZipFileCaseInsensitive(zip, mediaPath);
        if (!mediaFile) continue;
        const bytes = await mediaFile.async('uint8array');
        if (mediaBytesUsed + bytes.byteLength > MAX_MEDIA_BYTES) continue;
        mediaBytesUsed += bytes.byteLength;
        const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
        createdUrls.push(url);
        images.push({ url, alt: `Immagine slide ${i + 1}` });
      }

      slides.push({
        index: i + 1,
        title,
        blocks,
        tables,
        images,
      });
    }

    return { slides, dispose };
  } catch (err) {
    dispose();
    throw err;
  }
}
