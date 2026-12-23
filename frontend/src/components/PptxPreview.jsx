import { useEffect, useRef, useState } from 'react';
import OoxmlChartView from './OoxmlChartView.jsx';

function alignCss(algn) {
  if (algn === 'ctr') return 'center';
  if (algn === 'r') return 'right';
  if (algn === 'just') return 'justify';
  return 'left';
}

function anchorJustify(anchor) {
  if (anchor === 'ctr') return 'center';
  if (anchor === 'b') return 'flex-end';
  return 'flex-start';
}

function shapeRadiusCss(geom, w, h) {
  if (geom === 'ellipse') return '50%';
  if (geom === 'roundRect') return `${Math.min(w, h) * 0.14}px`;
  if (geom === 'round1Rect' || geom === 'round2SameRect') return `${Math.min(w, h) * 0.1}px`;
  return '0px';
}

function shapeClipPath(geom) {
  switch (geom) {
    case 'triangle':
      return 'polygon(50% 0%, 0% 100%, 100% 100%)';
    case 'rtTriangle':
      return 'polygon(0% 0%, 0% 100%, 100% 100%)';
    case 'diamond':
      return 'polygon(50% 0%, 100% 50%, 50% 100%, 0% 50%)';
    case 'parallelogram':
      return 'polygon(18% 0%, 100% 0%, 82% 100%, 0% 100%)';
    case 'trapezoid':
      return 'polygon(14% 0%, 86% 0%, 100% 100%, 0% 100%)';
    case 'rightArrow':
      return 'polygon(0% 24%, 64% 24%, 64% 0%, 100% 50%, 64% 100%, 64% 76%, 0% 76%)';
    case 'leftArrow':
      return 'polygon(36% 0%, 36% 24%, 100% 24%, 100% 76%, 36% 76%, 36% 100%, 0% 50%)';
    case 'chevron':
      return 'polygon(0% 0%, 78% 0%, 100% 50%, 78% 100%, 0% 100%, 22% 50%)';
    case 'pentagon':
      return 'polygon(50% 0%, 100% 38%, 82% 100%, 18% 100%, 0% 38%)';
    case 'hexagon':
      return 'polygon(25% 0%, 75% 0%, 100% 50%, 75% 100%, 25% 100%, 0% 50%)';
    default:
      return undefined;
  }
}

function SlideElement({ el, slideIndex }) {
  const { box } = el;
  const transforms = [];
  if (box.rot) transforms.push(`rotate(${box.rot}deg)`);
  if (box.flipH) transforms.push('scaleX(-1)');
  if (box.flipV) transforms.push('scaleY(-1)');
  const baseStyle = {
    position: 'absolute',
    left: `${box.x}px`,
    top: `${box.y}px`,
    width: `${box.w}px`,
    height: `${box.h}px`,
    transform: transforms.length ? transforms.join(' ') : undefined,
    transformOrigin: 'center center',
    boxSizing: 'border-box',
  };

  if (el.kind === 'line') {
    const stroke = el.line?.color || '#334155';
    const strokeW = Math.max(1, el.line?.width || 1.5);
    const dash = el.line?.style === 'dashed' ? '6 4' : el.line?.style === 'dotted' ? '2 3' : undefined;
    const svgW = Math.max(2, box.w);
    const svgH = Math.max(2, box.h);
    const isHorizontal = box.h < 2;
    const isVertical = box.w < 2;
    const x1 = isVertical ? svgW / 2 : 0;
    const y1 = isHorizontal ? svgH / 2 : 0;
    const x2 = isVertical ? svgW / 2 : svgW;
    const y2 = isHorizontal ? svgH / 2 : svgH;
    return (
      <svg
        style={{ ...baseStyle, width: `${svgW}px`, height: `${svgH}px`, overflow: 'visible', pointerEvents: 'none' }}
        viewBox={`0 0 ${svgW} ${svgH}`}
      >
        <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={stroke} strokeWidth={strokeW} strokeDasharray={dash} />
      </svg>
    );
  }

  if (el.kind === 'image') {
    return (
      <div style={{ ...baseStyle, border: el.line ? `${el.line.width}px ${el.line.style} ${el.line.color}` : undefined, overflow: 'hidden' }}>
        <img
          src={el.url}
          alt={el.alt || `Immagine slide ${slideIndex}`}
          className="w-full h-full object-contain block select-none"
        />
      </div>
    );
  }

  if (el.kind === 'chart') {
    return (
      <div style={baseStyle} data-testid="pptx-chart-frame">
        <OoxmlChartView chart={el.chart} compact={box.h < 260} className="shadow-sm" />
      </div>
    );
  }

  if (el.kind === 'table') {
    const { colWidths, rows } = el.table;
    return (
      <div style={{ ...baseStyle, overflow: 'hidden' }}>
        <table className="w-full h-full border-collapse table-fixed" style={{ fontFamily: 'Calibri, system-ui, sans-serif' }}>
          {colWidths?.length > 0 && (
            <colgroup>
              {colWidths.map((cw, ci) => (
                <col key={ci} style={{ width: `${cw}px` }} />
              ))}
            </colgroup>
          )}
          <tbody>
            {rows.map((row, ri) => (
              <tr key={ri} style={row.heightPx ? { height: `${row.heightPx}px` } : undefined}>
                {row.cells.map((cell, ci) => (
                  <td
                    key={ci}
                    colSpan={cell.colSpan > 1 ? cell.colSpan : undefined}
                    rowSpan={cell.rowSpan > 1 ? cell.rowSpan : undefined}
                    style={{
                      background: cell.fill || (ri === 0 ? '#e2e8f0' : '#ffffff'),
                      border: '1px solid #cbd5e1',
                      padding: '4px 7px',
                      verticalAlign: 'middle',
                      fontSize: '12px',
                      color: '#111827',
                      overflow: 'hidden',
                    }}
                  >
                    {cell.paragraphs.map((p, pi) => (
                      <div key={pi} style={{ textAlign: alignCss(p.align), lineHeight: 1.25 }}>
                        {p.runs.map((r, rIdx) => (
                          <span
                            key={rIdx}
                            style={{
                              fontFamily: r.style.fontFamily ? `"${r.style.fontFamily}", Calibri, system-ui, sans-serif` : undefined,
                              fontSize: r.style.fontSizePt ? `${r.style.fontSizePt * 1.333}px` : undefined,
                              fontWeight: r.style.bold ? 700 : undefined,
                              fontStyle: r.style.italic ? 'italic' : undefined,
                              color: r.style.color || undefined,
                            }}
                          >
                            {r.text}
                          </span>
                        ))}
                      </div>
                    ))}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  // Shape / text box
  const [pt, pr, pb, pl] = el.pad || [4, 8, 4, 8];
  const radius = shapeRadiusCss(el.geom, box.w, box.h);
  const clipPath = shapeClipPath(el.geom);
  const hasBorder = Boolean(el.line);

  return (
    <div
      style={{
        ...baseStyle,
        background: el.fill || undefined,
        border: hasBorder && !clipPath ? `${el.line.width}px ${el.line.style} ${el.line.color}` : undefined,
        borderRadius: !clipPath ? radius : undefined,
        clipPath,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: anchorJustify(el.anchor),
        padding: `${pt}px ${pr}px ${pb}px ${pl}px`,
        overflow: 'visible',
      }}
    >
      {el.paragraphs.map((p, pi) => {
        const indent = p.level * 18;
        return (
          <div
            key={pi}
            style={{
              textAlign: alignCss(p.align),
              paddingLeft: p.bullet ? `${indent + 16}px` : `${indent}px`,
              marginBottom: p.spaceAfterPx ? `${p.spaceAfterPx}px` : '4px',
              lineHeight: 1.24,
              position: 'relative',
              wordBreak: 'break-word',
              color: '#1f2328',
            }}
          >
            {p.bullet && (
              <span
                style={{
                  position: 'absolute',
                  left: `${indent}px`,
                  top: 0,
                  fontWeight: 700,
                  color: p.runs[0]?.style?.color || '#2563eb',
                }}
              >
                {p.bullet}
              </span>
            )}
            {p.runs.map((r, rIdx) => {
              const sizePt = r.style.fontSizePt || el.defaultSizePt || 14;
              const fontPx = Math.max(8, sizePt * 1.28);
              const deco = [
                r.style.underline ? 'underline' : '',
                r.style.strike ? 'line-through' : '',
              ].filter(Boolean).join(' ') || undefined;
              return (
                <span
                  key={rIdx}
                  style={{
                    fontFamily: r.style.fontFamily ? `"${r.style.fontFamily}", Calibri, system-ui, sans-serif` : 'Calibri, system-ui, sans-serif',
                    fontSize: `${fontPx}px`,
                    fontWeight: r.style.bold || el.defaultBold ? 700 : 400,
                    fontStyle: r.style.italic ? 'italic' : undefined,
                    textDecoration: deco,
                    color: r.style.color || '#1f2328',
                    whiteSpace: 'pre-wrap',
                  }}
                >
                  {r.text}
                </span>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

/**
 * Faithful scaled PowerPoint (.pptx) slide renderer with real layout, backgrounds,
 * shapes, fonts, colors, tables, images, and embedded OOXML charts.
 */
export default function PptxPreview({ slides, activeSlide, setActiveSlide }) {
  const stageRef = useRef(null);
  const [scale, setScale] = useState(1);

  const currentSlide = slides[activeSlide] || null;
  const slideW = currentSlide?.width || 960;
  const slideH = currentSlide?.height || 540;

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return undefined;

    const recalc = () => {
      const availW = Math.max(240, el.clientWidth - 24);
      const availH = Math.max(180, el.clientHeight - 16);
      const next = Math.min(availW / slideW, availH / slideH, 1.15);
      setScale(Number(Math.max(0.25, next).toFixed(4)));
    };

    recalc();
    const ro = new ResizeObserver(recalc);
    ro.observe(el);
    return () => ro.disconnect();
  }, [slideW, slideH]);

  if (!slides.length) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-3 py-10 text-center text-on-surface-variant">
        <span className="icon text-[34px]">slideshow</span>
        <div className="text-sm">Nessuna slide leggibile in anteprima. Scarica il file per aprirlo.</div>
      </div>
    );
  }

  const bgStyle = currentSlide?.background?.type === 'image'
    ? { backgroundImage: `url(${currentSlide.background.value})`, backgroundSize: 'cover', backgroundPosition: 'center' }
    : { background: currentSlide?.background?.value || '#FFFFFF' };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[#e5e7eb] dark:bg-[#1b1e24]" data-testid="preview-pptx-wrap">
      {/* Main scaled slide canvas */}
      <div
        ref={stageRef}
        className="flex-1 min-h-[260px] flex items-center justify-center overflow-hidden p-3 sm:p-5"
      >
        <div
          style={{
            width: `${Math.round(slideW * scale)}px`,
            height: `${Math.round(slideH * scale)}px`,
            position: 'relative',
            flexShrink: 0,
          }}
        >
          <div
            data-testid="pptx-slide-canvas"
            className="shadow-xl ring-1 ring-black/10 overflow-hidden"
            style={{
              width: `${slideW}px`,
              height: `${slideH}px`,
              position: 'absolute',
              top: 0,
              left: 0,
              transform: `scale(${scale})`,
              transformOrigin: 'top left',
              ...bgStyle,
            }}
          >
            {currentSlide?.elements?.map((el, idx) => (
              <SlideElement key={`${activeSlide}-${idx}`} el={el} slideIndex={activeSlide + 1} />
            ))}
            {(!currentSlide?.elements || currentSlide.elements.length === 0) && (
              <div className="w-full h-full flex items-center justify-center text-gray-400 text-lg">
                Slide vuota
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Bottom controls + slide strip */}
      <div className="flex flex-col gap-2 px-3 sm:px-4 py-2.5 bg-surface-container border-t border-outline-variant shrink-0">
        {slides.length > 1 && (
          <div className="flex items-center justify-center gap-1.5 overflow-x-auto pb-0.5">
            {slides.map((sl, i) => (
              <button
                key={sl.index}
                type="button"
                onClick={() => setActiveSlide(i)}
                aria-label={`Vai alla slide ${sl.index}`}
                className={`px-2.5 py-1 rounded-lg font-mono text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 flex items-center gap-1 ${
                  activeSlide === i
                    ? 'bg-primary text-on-primary shadow-sm'
                    : 'bg-surface-container-highest text-on-surface-variant hover:text-on-surface'
                }`}
              >
                <span>{sl.index}</span>
                {sl.chartCount > 0 && (
                  <span className="icon text-[13px]" aria-hidden="true">bar_chart</span>
                )}
              </button>
            ))}
          </div>
        )}

        <div className="flex items-center justify-center gap-3">
          <button
            type="button"
            disabled={activeSlide === 0}
            onClick={() => setActiveSlide(s => Math.max(0, s - 1))}
            className="btn-tonal px-3.5 py-2 text-xs min-h-[36px] disabled:opacity-40"
          >
            <span className="icon text-[17px]">chevron_left</span>
            Precedente
          </button>
          <span
            data-testid="pptx-slide-counter"
            className="font-mono text-xs font-bold text-on-surface-variant tabular-nums min-w-[64px] text-center"
          >
            {activeSlide + 1} / {slides.length}
          </span>
          <button
            type="button"
            disabled={activeSlide >= slides.length - 1}
            onClick={() => setActiveSlide(s => Math.min(slides.length - 1, s + 1))}
            className="btn-tonal px-3.5 py-2 text-xs min-h-[36px] disabled:opacity-40"
          >
            Successiva
            <span className="icon text-[17px]">chevron_right</span>
          </button>
        </div>
      </div>
    </div>
  );
}
