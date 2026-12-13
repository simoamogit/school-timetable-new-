import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseInlineMarkdown,
  parseMarkdownBlocks,
  sanitizeMarkdownUrl,
} from './markdown';

test('parseInlineMarkdown parses bold, italic, code, strike, links, and sanitizes unsafe URLs', () => {
  const nodes = parseInlineMarkdown(
    'In **Matematica** hai *5.5* (`peso 1`), ~~vecchio~~ e [Apri](https://example.com) + [X](javascript:alert(1))'
  );

  assert.equal(nodes.some(n => n.type === 'bold' && n.children[0]?.value === 'Matematica'), true);
  assert.equal(nodes.some(n => n.type === 'italic' && n.children[0]?.value === '5.5'), true);
  assert.equal(nodes.some(n => n.type === 'code' && n.value === 'peso 1'), true);
  assert.equal(nodes.some(n => n.type === 'strike' && n.children[0]?.value === 'vecchio'), true);
  assert.equal(nodes.some(n => n.type === 'link' && n.href === 'https://example.com'), true);
  assert.equal(nodes.some(n => n.type === 'link' && String(n.href).includes('javascript:')), false);
  assert.equal(sanitizeMarkdownUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeMarkdownUrl('/share/abc123'), '/share/abc123');
});

test('parseInlineMarkdown handles unclosed bold mid-stream and snake_case identifiers gracefully', () => {
  const streamingNodes = parseInlineMarkdown('Devi prendere **8.5');
  assert.equal(streamingNodes[0].type, 'text');
  assert.equal(streamingNodes[1].type, 'bold');
  assert.equal(streamingNodes[1].children[0].value, '8.5');

  const snakeNodes = parseInlineMarkdown('Usa tool_id e next_weight');
  assert.equal(snakeNodes.length, 1);
  assert.equal(snakeNodes[0].type, 'text');
  assert.equal(snakeNodes[0].value, 'Usa tool_id e next_weight');
});

test('parseMarkdownBlocks parses headings, bullet/ordered/nested lists, tables, blockquotes, and code blocks', () => {
  const md = [
    '### Situazione voti',
    '',
    'Hai **3 materie** sotto il 6:',
    '',
    '- **Motoria**: media `4.5` (ti serve **10.5**)',
    '  - Recupero consigliato entro venerdì',
    '- **Matematica**: media 5 (ti serve 8)',
    '',
    '1. Prima priorità: Matematica',
    '2. Seconda priorità: Motoria',
    '',
    '| Materia | Media | Obiettivo |',
    '| --- | --- | --- |',
    '| Matematica | 5.0 | 8.0 |',
    '| TTRG | 5.33 | 8.0 |',
    '',
    '> Nota: Chimica è esattamente sul 6.',
    '',
    '```json',
    '{"ok": true}',
    '```',
  ].join('\n');

  const blocks = parseMarkdownBlocks(md);
  assert.equal(blocks[0].type, 'heading');
  assert.equal(blocks[0].level, 3);
  assert.equal(blocks[0].text, 'Situazione voti');

  assert.equal(blocks[1].type, 'paragraph');

  const ul = blocks[2];
  assert.equal(ul.type, 'list');
  assert.equal(ul.ordered, false);
  assert.equal(ul.items.length, 2);
  assert.equal(ul.items[0].children.length, 1);
  assert.equal(ul.items[0].children[0].type, 'list');

  const ol = blocks[3];
  assert.equal(ol.type, 'list');
  assert.equal(ol.ordered, true);
  assert.equal(ol.items.length, 2);

  const table = blocks[4];
  assert.equal(table.type, 'table');
  assert.deepEqual(table.headers, ['Materia', 'Media', 'Obiettivo']);
  assert.equal(table.rows.length, 2);

  const quote = blocks[5];
  assert.equal(quote.type, 'blockquote');
  assert.equal(quote.blocks[0].type, 'paragraph');

  const code = blocks[6];
  assert.equal(code.type, 'code');
  assert.equal(code.lang, 'json');
  assert.equal(code.value, '{"ok": true}');
});

test('parseMarkdownBlocks handles 4-space indented bullet lists without turning them into code blocks', () => {
  const md = [
    'Hai 3 materie sotto il 6:',
    '',
    '    - Motoria: media 4.5',
    '    - Matematica: media 5',
  ].join('\n');

  const blocks = parseMarkdownBlocks(md);
  assert.equal(blocks[0].type, 'paragraph');
  assert.equal(blocks[1].type, 'list');
  assert.equal(blocks[1].items.length, 2);
});
