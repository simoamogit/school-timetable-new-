const SAFE_URL_RE = /^(https?:\/\/|mailto:|\/)/i;

export function sanitizeMarkdownUrl(rawUrl) {
  const url = String(rawUrl || '').trim();
  if (!url || !SAFE_URL_RE.test(url)) return null;
  return url;
}

/**
 * Parses inline markdown tokens into structured nodes without HTML injection.
 * Supports bold (** / __), italic (* / _), bold-italic (***), strikethrough (~~),
 * inline code (`...`), and safe links ([label](url)).
 */
export function parseInlineMarkdown(text) {
  const input = String(text || '');
  const nodes = [];
  let i = 0;

  const pushText = (str) => {
    if (!str) return;
    const prev = nodes[nodes.length - 1];
    if (prev && prev.type === 'text') {
      prev.value += str;
    } else {
      nodes.push({ type: 'text', value: str });
    }
  };

  while (i < input.length) {
    // Escaped punctuation: \* \_ \` \\ etc.
    if (input[i] === '\\' && i + 1 < input.length && /[\\`*_{}[\]()#+\-.!~|>]/.test(input[i + 1])) {
      pushText(input[i + 1]);
      i += 2;
      continue;
    }

    // Inline code: `...`
    if (input[i] === '`') {
      const end = input.indexOf('`', i + 1);
      if (end > i + 1) {
        nodes.push({ type: 'code', value: input.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
      pushText('`');
      i += 1;
      continue;
    }

    // Links: [label](url)
    if (input[i] === '[') {
      const closeBracket = input.indexOf(']', i + 1);
      if (closeBracket > i + 1 && input[closeBracket + 1] === '(') {
        const closeParen = input.indexOf(')', closeBracket + 2);
        if (closeParen > closeBracket + 2) {
          const label = input.slice(i + 1, closeBracket);
          const rawUrl = input.slice(closeBracket + 2, closeParen);
          const safeUrl = sanitizeMarkdownUrl(rawUrl);
          if (safeUrl) {
            nodes.push({
              type: 'link',
              href: safeUrl,
              children: parseInlineMarkdown(label),
            });
          } else {
            pushText(label);
          }
          i = closeParen + 1;
          continue;
        }
      }
    }

    // Bold + italic: ***...***
    if (input.startsWith('***', i)) {
      const end = input.indexOf('***', i + 3);
      if (end > i + 3) {
        nodes.push({
          type: 'boldItalic',
          children: parseInlineMarkdown(input.slice(i + 3, end)),
        });
        i = end + 3;
        continue;
      }
    }

    // Bold: **...** or __...__
    if (input.startsWith('**', i) || input.startsWith('__', i)) {
      const marker = input.slice(i, i + 2);
      const end = input.indexOf(marker, i + 2);
      if (end > i + 2) {
        nodes.push({
          type: 'bold',
          children: parseInlineMarkdown(input.slice(i + 2, end)),
        });
        i = end + 2;
        continue;
      }
      // Graceful streaming fallback: if ** opened at end without closing yet, don't flash raw **
      const rest = input.slice(i + 2);
      if (marker === '**' && rest.length > 0 && !rest.includes('\n')) {
        nodes.push({
          type: 'bold',
          children: parseInlineMarkdown(rest),
        });
        break;
      }
    }

    // Strikethrough: ~~...~~
    if (input.startsWith('~~', i)) {
      const end = input.indexOf('~~', i + 2);
      if (end > i + 2) {
        nodes.push({
          type: 'strike',
          children: parseInlineMarkdown(input.slice(i + 2, end)),
        });
        i = end + 2;
        continue;
      }
    }

    // Italic: *...* or _..._ (avoid snake_case underscores inside words)
    if (input[i] === '*' || input[i] === '_') {
      const marker = input[i];
      const prevChar = i > 0 ? input[i - 1] : ' ';
      const nextChar = i + 1 < input.length ? input[i + 1] : '';
      const validOpen =
        nextChar &&
        !/\s/.test(nextChar) &&
        (marker === '*' || !/[a-zA-Z0-9]/.test(prevChar));

      if (validOpen) {
        let searchFrom = i + 1;
        let closeIdx = -1;
        while (searchFrom < input.length) {
          const candidate = input.indexOf(marker, searchFrom);
          if (candidate < 0) break;
          const before = input[candidate - 1];
          const after = candidate + 1 < input.length ? input[candidate + 1] : ' ';
          if (
            !/\s/.test(before) &&
            input[candidate + 1] !== marker &&
            (marker === '*' || !/[a-zA-Z0-9]/.test(after))
          ) {
            closeIdx = candidate;
            break;
          }
          searchFrom = candidate + 1;
        }
        if (closeIdx > i + 1) {
          nodes.push({
            type: 'italic',
            children: parseInlineMarkdown(input.slice(i + 1, closeIdx)),
          });
          i = closeIdx + 1;
          continue;
        }
      }
    }

    pushText(input[i]);
    i += 1;
  }

  return nodes;
}

const HEADING_RE = /^(#{1,4})\s+(.+?)\s*#*$/;
const HR_RE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const FENCE_RE = /^\s{0,3}```([\w-]*)\s*$/;
const UL_RE = /^(\s*)[-*+]\s+(.*)$/;
const OL_RE = /^(\s*)(\d+)[.)]\s+(.*)$/;
const QUOTE_RE = /^\s{0,3}>\s?(.*)$/;
const TABLE_SEP_RE = /^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/;

function splitTableRow(line) {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);
  return trimmed.split('|').map(cell => cell.trim());
}

function isBlockStart(lines, idx) {
  const line = lines[idx];
  if (!line || !line.trim()) return true;
  if (FENCE_RE.test(line)) return true;
  if (HEADING_RE.test(line.trim())) return true;
  if (HR_RE.test(line)) return true;
  if (UL_RE.test(line) || OL_RE.test(line)) return true;
  if (QUOTE_RE.test(line)) return true;
  if (line.includes('|') && idx + 1 < lines.length && TABLE_SEP_RE.test(lines[idx + 1])) {
    return true;
  }
  return false;
}

function parseList(lines, startIdx) {
  const firstUl = UL_RE.exec(lines[startIdx]);
  const firstOl = OL_RE.exec(lines[startIdx]);
  const ordered = Boolean(firstOl && !firstUl);
  const baseIndent = (firstUl ? firstUl[1] : firstOl[1]).length;
  const startNumber = ordered ? Number(firstOl[2]) || 1 : 1;
  const items = [];
  let i = startIdx;

  while (i < lines.length) {
    // Allow single blank line between loose list items if next non-empty line continues same list
    if (!lines[i].trim()) {
      let peek = i + 1;
      while (peek < lines.length && !lines[peek].trim()) peek += 1;
      if (peek >= lines.length) break;
      const nextUl = UL_RE.exec(lines[peek]);
      const nextOl = OL_RE.exec(lines[peek]);
      const nextIndent = nextUl ? nextUl[1].length : nextOl ? nextOl[1].length : -1;
      const sameType = ordered ? Boolean(nextOl) : Boolean(nextUl);
      if ((sameType && nextIndent === baseIndent) || nextIndent > baseIndent) {
        i = peek;
        continue;
      }
      break;
    }

    const ulMatch = UL_RE.exec(lines[i]);
    const olMatch = OL_RE.exec(lines[i]);
    const match = ulMatch || olMatch;
    if (!match) break;

    const indent = match[1].length;
    const isOrderedHere = Boolean(olMatch && !ulMatch);

    if (indent < baseIndent) break;

    // Nested sub-list belongs to the previous list item
    if (indent > baseIndent && items.length > 0) {
      const sub = parseList(lines, i);
      items[items.length - 1].children.push(sub.block);
      i = sub.nextIdx;
      continue;
    }

    if (isOrderedHere !== ordered) break;

    const itemTextLines = [ordered ? olMatch[3] : ulMatch[2]];
    i += 1;

    // Continuation lines belonging to the same list item
    while (i < lines.length && lines[i].trim()) {
      if (UL_RE.test(lines[i]) || OL_RE.test(lines[i]) || FENCE_RE.test(lines[i]) || HEADING_RE.test(lines[i].trim()) || HR_RE.test(lines[i]) || QUOTE_RE.test(lines[i])) {
        break;
      }
      itemTextLines.push(lines[i].trim());
      i += 1;
    }

    items.push({
      text: itemTextLines.join(' '),
      children: [],
    });
  }

  return {
    block: { type: 'list', ordered, start: startNumber, items },
    nextIdx: i,
  };
}

/**
 * Parses a Markdown string into clean block AST nodes.
 */
export function parseMarkdownBlocks(rawText) {
  const normalized = String(rawText || '').replace(/\r\n/g, '\n');
  if (!normalized.trim()) return [];

  const lines = normalized.split('\n');
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Fenced code block ```
    const fenceMatch = FENCE_RE.exec(line);
    if (fenceMatch) {
      const lang = fenceMatch[1] || '';
      const codeLines = [];
      i += 1;
      while (i < lines.length && !FENCE_RE.test(lines[i])) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length && FENCE_RE.test(lines[i])) {
        i += 1;
      }
      blocks.push({ type: 'code', lang, value: codeLines.join('\n') });
      continue;
    }

    // Heading #, ##, ###, ####
    const headingMatch = HEADING_RE.exec(line.trim());
    if (headingMatch) {
      blocks.push({
        type: 'heading',
        level: headingMatch[1].length,
        text: headingMatch[2],
      });
      i += 1;
      continue;
    }

    // Horizontal rule
    if (HR_RE.test(line)) {
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }

    // Table (header row + separator row)
    if (line.includes('|') && i + 1 < lines.length && TABLE_SEP_RE.test(lines[i + 1])) {
      const headers = splitTableRow(line);
      const rows = [];
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      blocks.push({ type: 'table', headers, rows });
      continue;
    }

    // Blockquote
    if (QUOTE_RE.test(line)) {
      const quoteLines = [];
      while (i < lines.length && QUOTE_RE.test(lines[i])) {
        quoteLines.push(QUOTE_RE.exec(lines[i])[1]);
        i += 1;
      }
      blocks.push({
        type: 'blockquote',
        blocks: parseMarkdownBlocks(quoteLines.join('\n')),
      });
      continue;
    }

    // Lists (unordered & ordered, including nested)
    if (UL_RE.test(line) || OL_RE.test(line)) {
      const { block, nextIdx } = parseList(lines, i);
      blocks.push(block);
      i = nextIdx;
      continue;
    }

    // Paragraph (preserve soft single-line breaks inside paragraph)
    const paraLines = [line.trim()];
    i += 1;
    while (i < lines.length && !isBlockStart(lines, i)) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    blocks.push({
      type: 'paragraph',
      lines: paraLines,
    });
  }

  return blocks;
}
