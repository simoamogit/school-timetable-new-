import { useEffect, useRef, useState } from 'react';

const DEFAULT_W = 960;
const DEFAULT_H = 540;

/**
 * Mature PowerPoint (.pptx) preview powered by pptx-preview + Apache ECharts.
 * Natively handles slide masters, layouts, placeholder text inheritance (text-only slides),
 * shapes, tables, images, and charts. Calls onFallback() if an unusual file fails to load.
 */
export default function PptxLibraryPreview({ buffer, onSlideCount, onFallback }) {
  const stageRef = useRef(null);
  const hostRef = useRef(null);
  const previewerRef = useRef(null);
  const [status, setStatus] = useState('loading');
  const [slideCount, setSlideCount] = useState(0);
  const [activeSlide, setActiveSlide] = useState(0);
  const [slideSize, setSlideSize] = useState({ w: DEFAULT_W, h: DEFAULT_H });
  const [scale, setScale] = useState(1);

  useEffect(() => {
    if (!buffer || !hostRef.current) return undefined;
    let cancelled = false;
    let instance = null;

    setStatus('loading');
    setSlideCount(0);
    setActiveSlide(0);

    (async () => {
      try {
        const { init } = await import('pptx-preview');
        if (cancelled || !hostRef.current) return;

        hostRef.current.innerHTML = '';
        instance = init(hostRef.current, {
          width: DEFAULT_W,
          height: DEFAULT_H,
          mode: 'slide',
        });
        previewerRef.current = instance;

        const pptx = await instance.load(buffer);
        if (cancelled) {
          try { instance.destroy(); } catch { /* ignore */ }
          return;
        }

        const count = instance.slideCount || pptx?.slides?.length || 0;
        if (count <= 0) {
          throw new Error('Nessuna slide trovata');
        }

        // Read actual slide aspect ratio when available
        const realW = Number(pptx?.width) > 0 ? Number(pptx.width) : DEFAULT_W;
        const realH = Number(pptx?.height) > 0 ? Number(pptx.height) : DEFAULT_H;
        if (instance.htmlRender?.options?.viewPort) {
          instance.htmlRender.options.viewPort.width = realW;
          instance.htmlRender.options.viewPort.height = realH;
        }
        setSlideSize({ w: realW, h: realH });
        setSlideCount(count);
        onSlideCount?.(count);

        instance.renderSingleSlide(0);
        setStatus('ready');
      } catch {
        if (!cancelled) {
          try { instance?.destroy(); } catch { /* ignore */ }
          previewerRef.current = null;
          onFallback?.();
        }
      }
    })();

    return () => {
      cancelled = true;
      if (previewerRef.current) {
        try { previewerRef.current.destroy(); } catch { /* ignore */ }
        previewerRef.current = null;
      }
    };
  }, [buffer]); // eslint-disable-line react-hooks/exhaustive-deps

  // Re-render requested slide when navigating
  useEffect(() => {
    if (status !== 'ready' || !previewerRef.current) return;
    try {
      previewerRef.current.renderSingleSlide(activeSlide);
    } catch {
      /* ignore */
    }
  }, [activeSlide, status]);

  // Keyboard arrow navigation
  useEffect(() => {
    if (status !== 'ready' || slideCount <= 1) return undefined;
    const onKey = (e) => {
      if (e.key === 'ArrowRight') setActiveSlide(s => Math.min(slideCount - 1, s + 1));
      if (e.key === 'ArrowLeft') setActiveSlide(s => Math.max(0, s - 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [status, slideCount]);

  // Smooth responsive auto-fit scale for desktop & mobile
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return undefined;
    const recalc = () => {
      const availW = Math.max(240, stage.clientWidth - 24);
      const availH = Math.max(180, stage.clientHeight - 16);
      const next = Math.min(availW / slideSize.w, availH / slideSize.h, 1.12);
      setScale(Number(Math.max(0.25, next).toFixed(4)));
    };
    recalc();
    const ro = new ResizeObserver(recalc);
    ro.observe(stage);
    return () => ro.disconnect();
  }, [slideSize.w, slideSize.h]);

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[#e5e7eb] dark:bg-[#1b1e24]" data-testid="preview-pptx-wrap">
      <style>{`
        .pptx-lib-host .pptx-preview-wrapper {
          background: transparent !important;
          padding: 0 !important;
          margin: 0 !important;
          overflow: visible !important;
          width: auto !important;
          height: auto !important;
        }
        .pptx-lib-host .pptx-preview-slide-wrapper {
          box-shadow: 0 10px 28px rgba(0, 0, 0, 0.22), 0 1px 4px rgba(0, 0, 0, 0.1) !important;
          margin: 0 !important;
          border-radius: 2px;
          background: #ffffff;
        }
        .pptx-lib-host .pptx-preview-wrapper-pagination,
        .pptx-lib-host .pptx-preview-wrapper-btn {
          display: none !important;
        }
        .pptx-lib-host p {
          margin: 0;
        }
      `}</style>

      <div
        ref={stageRef}
        className="flex-1 min-h-[260px] flex items-center justify-center overflow-hidden p-3 sm:p-5 relative"
      >
        {status === 'loading' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-on-surface-variant">
            <span className="icon text-[28px] animate-spin text-primary">progress_activity</span>
            <span className="text-sm font-medium">Preparazione slide...</span>
          </div>
        )}

        <div
          style={{
            width: `${Math.round(slideSize.w * scale)}px`,
            height: `${Math.round(slideSize.h * scale)}px`,
            position: 'relative',
            flexShrink: 0,
            opacity: status === 'ready' ? 1 : 0,
          }}
        >
          <div
            ref={hostRef}
            data-testid="pptx-lib-canvas"
            className="pptx-lib-host"
            style={{
              width: `${slideSize.w}px`,
              height: `${slideSize.h}px`,
              position: 'absolute',
              top: 0,
              left: 0,
              transform: `scale(${scale})`,
              transformOrigin: 'top left',
            }}
          />
        </div>
      </div>

      {/* Bottom controls + slide strip */}
      {slideCount > 0 && (
        <div className="flex flex-col gap-2 px-3 sm:px-4 py-2.5 bg-surface-container border-t border-outline-variant shrink-0">
          {slideCount > 1 && (
            <div className="flex items-center justify-center gap-1.5 overflow-x-auto pb-0.5">
              {Array.from({ length: slideCount }, (_, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => setActiveSlide(i)}
                  aria-label={`Vai alla slide ${i + 1}`}
                  className={`px-2.5 py-1 rounded-lg font-mono text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    activeSlide === i
                      ? 'bg-primary text-on-primary shadow-sm'
                      : 'bg-surface-container-highest text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  {i + 1}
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
              {activeSlide + 1} / {slideCount}
            </span>
            <button
              type="button"
              disabled={activeSlide >= slideCount - 1}
              onClick={() => setActiveSlide(s => Math.min(slideCount - 1, s + 1))}
              className="btn-tonal px-3.5 py-2 text-xs min-h-[36px] disabled:opacity-40"
            >
              Successiva
              <span className="icon text-[17px]">chevron_right</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
