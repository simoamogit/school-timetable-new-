import { Fragment } from 'react';
import { parseInlineMarkdown, parseMarkdownBlocks } from '../utils/markdown.js';

function renderInlineNodes(nodes, keyPrefix = 'in') {
  return nodes.map((node, idx) => {
    const key = `${keyPrefix}-${idx}`;
    if (node.type === 'text') {
      return <Fragment key={key}>{node.value}</Fragment>;
    }
    if (node.type === 'bold') {
      return (
        <strong key={key} className="font-semibold text-on-surface">
          {renderInlineNodes(node.children, key)}
        </strong>
      );
    }
    if (node.type === 'italic') {
      return (
        <em key={key} className="italic">
          {renderInlineNodes(node.children, key)}
        </em>
      );
    }
    if (node.type === 'boldItalic') {
      return (
        <strong key={key} className="font-semibold italic text-on-surface">
          {renderInlineNodes(node.children, key)}
        </strong>
      );
    }
    if (node.type === 'strike') {
      return (
        <del key={key} className="line-through opacity-75">
          {renderInlineNodes(node.children, key)}
        </del>
      );
    }
    if (node.type === 'code') {
      return (
        <code
          key={key}
          className="font-mono text-[0.88em] px-1.5 py-0.5 rounded-md bg-surface-container text-on-surface border border-outline-variant/50 break-words"
        >
          {node.value}
        </code>
      );
    }
    if (node.type === 'link') {
      const isExternal = /^https?:\/\//i.test(node.href);
      return (
        <a
          key={key}
          href={node.href}
          target={isExternal ? '_blank' : undefined}
          rel={isExternal ? 'noopener noreferrer' : undefined}
          className="text-primary underline underline-offset-2 hover:opacity-80 font-medium break-all"
        >
          {renderInlineNodes(node.children, key)}
        </a>
      );
    }
    return null;
  });
}

function renderInlineText(text, keyPrefix) {
  return renderInlineNodes(parseInlineMarkdown(text), keyPrefix);
}

function renderListBlock(block, keyPrefix, compact) {
  const Tag = block.ordered ? 'ol' : 'ul';
  const listClass = block.ordered
    ? `list-decimal pl-5 ${compact ? 'space-y-1' : 'space-y-1.5'}`
    : `list-disc pl-5 ${compact ? 'space-y-1' : 'space-y-1.5'}`;

  return (
    <Tag
      key={keyPrefix}
      start={block.ordered && block.start !== 1 ? block.start : undefined}
      className={`${listClass} marker:text-primary/80`}
    >
      {block.items.map((item, idx) => (
        <li key={`${keyPrefix}-li-${idx}`} className="leading-relaxed">
          <span>{renderInlineText(item.text, `${keyPrefix}-li-${idx}`)}</span>
          {item.children?.length > 0 && (
            <div className="mt-1 space-y-1">
              {item.children.map((childList, cIdx) =>
                renderListBlock(childList, `${keyPrefix}-li-${idx}-sub-${cIdx}`, compact)
              )}
            </div>
          )}
        </li>
      ))}
    </Tag>
  );
}

function renderBlocks(blocks, { compact = false, showCursor = false, keyPrefix = 'md' } = {}) {
  return blocks.map((block, idx) => {
    const key = `${keyPrefix}-${idx}`;
    const isLast = idx === blocks.length - 1;
    const cursorEl =
      showCursor && isLast ? (
        <span
          aria-hidden="true"
          className="inline-block w-1.5 h-3.5 align-middle bg-primary ml-1 rounded-xs"
        />
      ) : null;

    if (block.type === 'heading') {
      const sizeClass =
        block.level <= 2
          ? compact
            ? 'text-[13.5px] font-bold'
            : 'text-[15px] font-bold'
          : compact
            ? 'text-[13px] font-semibold'
            : 'text-sm font-semibold';
      return (
        <h3
          key={key}
          className={`font-display text-on-surface leading-snug ${sizeClass} ${idx > 0 ? 'pt-1' : ''}`}
        >
          {renderInlineText(block.text, key)}
          {cursorEl}
        </h3>
      );
    }

    if (block.type === 'paragraph') {
      return (
        <p key={key} className="leading-relaxed">
          {block.lines.map((line, lIdx) => (
            <Fragment key={`${key}-l-${lIdx}`}>
              {lIdx > 0 && <br />}
              {renderInlineText(line, `${key}-l-${lIdx}`)}
            </Fragment>
          ))}
          {cursorEl}
        </p>
      );
    }

    if (block.type === 'list') {
      return (
        <div key={key}>
          {renderListBlock(block, key, compact)}
          {cursorEl}
        </div>
      );
    }

    if (block.type === 'blockquote') {
      return (
        <blockquote
          key={key}
          className={`rounded-xl bg-surface-container-low border border-outline-variant/60 ${
            compact ? 'px-2.5 py-1.5 text-[12.5px]' : 'px-3 py-2 text-[13.5px]'
          } text-on-surface-variant space-y-1.5`}
        >
          {renderBlocks(block.blocks, { compact, showCursor: showCursor && isLast, keyPrefix: key })}
        </blockquote>
      );
    }

    if (block.type === 'code') {
      return (
        <pre
          key={key}
          className={`rounded-xl bg-surface-container border border-outline-variant/70 ${
            compact ? 'p-2.5 text-[11.5px]' : 'p-3 text-xs'
          } font-mono text-on-surface overflow-x-auto leading-relaxed`}
        >
          <code>{block.value}</code>
          {cursorEl}
        </pre>
      );
    }

    if (block.type === 'table') {
      return (
        <div key={key} className="overflow-x-auto rounded-xl border border-outline-variant/70">
          <table className={`w-full border-collapse text-left ${compact ? 'text-[12px]' : 'text-[13px]'} tabular-nums`}>
            <thead className="bg-surface-container-low border-b border-outline-variant/70">
              <tr>
                {block.headers.map((h, hIdx) => (
                  <th key={`${key}-th-${hIdx}`} className="px-2.5 py-1.5 font-semibold text-on-surface whitespace-nowrap">
                    {renderInlineText(h, `${key}-th-${hIdx}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-outline-variant/40">
              {block.rows.map((row, rIdx) => (
                <tr key={`${key}-tr-${rIdx}`}>
                  {block.headers.map((_, cIdx) => (
                    <td key={`${key}-td-${rIdx}-${cIdx}`} className="px-2.5 py-1.5 text-on-surface-variant">
                      {renderInlineText(row[cIdx] || '', `${key}-td-${rIdx}-${cIdx}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {cursorEl}
        </div>
      );
    }

    if (block.type === 'hr') {
      return <hr key={key} className="border-t border-outline-variant/60 my-1" />;
    }

    return null;
  });
}

export default function MarkdownMessage({ text, compact = false, streaming = false }) {
  const blocks = parseMarkdownBlocks(text);
  if (blocks.length === 0) return null;

  return (
    <div
      data-testid="assistant-markdown"
      className={`${compact ? 'space-y-2' : 'space-y-2.5'} min-w-0 break-words`}
    >
      {renderBlocks(blocks, { compact, showCursor: streaming })}
    </div>
  );
}
