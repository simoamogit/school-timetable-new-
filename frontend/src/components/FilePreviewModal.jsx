import { useEffect, useRef, useState } from 'react';
import DOMPurify from 'dompurify';
import api from '../api/index.js';
import {
  formatFileSize,
  getAttachmentIcon,
  getFriendlyFileLabel,
  getPreviewKind,
  normalizeMimeType,
  parseCsvText,
} from '../utils/attachments.js';
import { parsePptxBuffer, parseXlsxBuffer } from '../utils/officeParsers.js';
import { useConfirm } from './ConfirmProvider.jsx';
import PptxLibraryPreview from './PptxLibraryPreview.jsx';
import PptxPreview from './PptxPreview.jsx';
import XlsxPreview from './XlsxPreview.jsx';
import { ModalOverlay, ModalPanel } from './motion.jsx';

const UNSAFE_TAGS_SELECTOR = 'script, iframe, object, embed, form, input, button, base, link[rel="import"]';
const UNSAFE_URL_RE = /^\s*(javascript|vbscript|data\s*:\s*text\/html)/i;

function sanitizeDocxDom(rootEl, styleEl) {
  if (styleEl) {
    for (const st of styleEl.querySelectorAll('style')) {
      const css = st.textContent || '';
      if (/@import|expression\s*\(|javascript\s*:|url\s*\(\s*["']?\s*javascript:/i.test(css)) {
        st.textContent = css
          .replace(/@import[^;]*;?/gi, '')
          .replace(/expression\s*\([^)]*\)/gi, '')
          .replace(/url\s*\(\s*["']?\s*javascript:[^)]*\)/gi, 'none');
      }
    }
  }
  if (!rootEl) return;
  for (const el of rootEl.querySelectorAll(UNSAFE_TAGS_SELECTOR)) {
    el.remove();
  }
  for (const el of rootEl.querySelectorAll('*')) {
    for (const attr of [...el.attributes]) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on')) {
        el.removeAttribute(attr.name);
      } else if ((name === 'href' || name === 'src' || name === 'xlink:href') && UNSAFE_URL_RE.test(attr.value)) {
        el.removeAttribute(attr.name);
      }
    }
  }
}

/**
 * Full-featured in-app preview modal for task/note attachments.
 * Supports: images (jpg, png, webp, jfif, gif, avif, bmp, svg via <img>),
 * PDF, Word (.docx paginated with original fonts/layout via docx-preview, mammoth fallback),
 * Excel (.xlsx/.csv styled grid with charts via XlsxPreview),
 * PowerPoint (.pptx faithful scaled slides with charts via PptxPreview),
 * and text (.txt/.md/.json).
 */
export default function FilePreviewModal({ attachment, onClose, onDelete }) {
  const confirmDialog = useConfirm();
  const [state, setState] = useState({ status: 'loading', error: '' });
  const [blobUrl, setBlobUrl] = useState(null);
  const [blobMime, setBlobMime] = useState('');
  const [zoomed, setZoomed] = useState(false);

  // Parsed document states
  const [docxBuffer, setDocxBuffer] = useState(null);
  const [docxHtml, setDocxHtml] = useState('');
  const [docxPageCount, setDocxPageCount] = useState(0);
  const [docxRendering, setDocxRendering] = useState(false);
  const [docxScale, setDocxScale] = useState(1);
  const [docxFitMode, setDocxFitMode] = useState(true);
  const docxHostRef = useRef(null);
  const docxStyleRef = useRef(null);
  const docxViewportRef = useRef(null);
  const [sheets, setSheets] = useState([]);
  const [activeSheet, setActiveSheet] = useState(0);
  const [pptxBuffer, setPptxBuffer] = useState(null);
  const [pptxSlideCount, setPptxSlideCount] = useState(0);
  const [pptxUseFallback, setPptxUseFallback] = useState(false);
  const [slides, setSlides] = useState([]);
  const [activeSlide, setActiveSlide] = useState(0);
  const [textContent, setTextContent] = useState('');

  const previewKind = attachment ? getPreviewKind(attachment.filename, attachment.mime_type) : 'other';
  const icon = attachment ? getAttachmentIcon(attachment.filename, attachment.mime_type) : 'attach_file';

  useEffect(() => {
    if (!attachment?.id) return undefined;
    let cancelled = false;
    let localUrl = null;
    let disposePptx = null;
    let disposeXlsx = null;

    setState({ status: 'loading', error: '' });
    setZoomed(false);
    setDocxBuffer(null);
    setDocxHtml('');
    setDocxPageCount(0);
    setDocxRendering(false);
    setDocxScale(1);
    setDocxFitMode(true);
    setSheets([]);
    setActiveSheet(0);
    setPptxBuffer(null);
    setPptxSlideCount(0);
    setPptxUseFallback(false);
    setSlides([]);
    setActiveSlide(0);
    setTextContent('');
    setBlobUrl(null);

    (async () => {
      try {
        const res = await api.get(`/timetable/attachments/${attachment.id}`, {
          responseType: 'blob',
          timeout: 120000,
        });
        if (cancelled) return;

        const mime = normalizeMimeType(attachment.filename, res.data?.type || attachment.mime_type);
        const typedBlob = new Blob([res.data], { type: mime });
        localUrl = URL.createObjectURL(typedBlob);
        setBlobUrl(localUrl);
        setBlobMime(mime);

        if (previewKind === 'docx') {
          const arrayBuffer = await typedBlob.arrayBuffer();
          if (cancelled) return;
          setDocxBuffer(arrayBuffer);
        } else if (previewKind === 'xlsx') {
          const arrayBuffer = await typedBlob.arrayBuffer();
          const parsed = await parseXlsxBuffer(arrayBuffer);
          if (cancelled) {
            parsed.dispose?.();
            return;
          }
          disposeXlsx = parsed.dispose || null;
          setSheets(parsed.sheets || []);
        } else if (previewKind === 'csv') {
          const raw = await typedBlob.text();
          if (cancelled) return;
          setSheets([{ name: attachment.filename, rows: parseCsvText(raw), truncated: false }]);
        } else if (previewKind === 'pptx') {
          const arrayBuffer = await typedBlob.arrayBuffer();
          if (cancelled) return;
          setPptxBuffer(arrayBuffer);
        } else if (previewKind === 'text') {
          const raw = await typedBlob.text();
          if (cancelled) return;
          setTextContent(raw.slice(0, 200000));
        }

        setState({ status: 'ready', error: '' });
      } catch (err) {
        if (cancelled) return;
        const msg = err?.response?.data?.error || 'Impossibile aprire l\'anteprima di questo file.';
        setState({ status: 'error', error: msg });
      }
    })();

    return () => {
      cancelled = true;
      if (disposePptx) disposePptx();
      if (disposeXlsx) disposeXlsx();
      if (localUrl) {
        try { URL.revokeObjectURL(localUrl); } catch { /* ignore */ }
      }
    };
  }, [attachment?.id, attachment?.filename, attachment?.mime_type, previewKind]);

  // Load fallback custom PPTX parser only if pptx-preview fails on a non-standard file
  useEffect(() => {
    if (!pptxUseFallback || !pptxBuffer || previewKind !== 'pptx') return undefined;
    let cancelled = false;
    let disposeFn = null;
    (async () => {
      try {
        const parsed = await parsePptxBuffer(pptxBuffer);
        if (cancelled) {
          parsed.dispose();
          return;
        }
        disposeFn = parsed.dispose;
        setSlides(parsed.slides);
        setPptxSlideCount(parsed.slides.length);
      } catch {
        if (!cancelled) setState({ status: 'error', error: 'Impossibile aprire l\'anteprima di questa presentazione PowerPoint.' });
      }
    })();
    return () => {
      cancelled = true;
      if (disposeFn) disposeFn();
    };
  }, [pptxUseFallback, pptxBuffer, previewKind]);

  // Render real paginated Word layout via docx-preview (fonts, margins, page breaks, headers/footers, tables)
  useEffect(() => {
    if (state.status !== 'ready' || previewKind !== 'docx' || !docxBuffer) return undefined;
    const hostEl = docxHostRef.current;
    const styleEl = docxStyleRef.current;
    if (!hostEl || !styleEl) return undefined;

    let cancelled = false;
    setDocxRendering(true);
    setDocxHtml('');
    setDocxPageCount(0);
    hostEl.innerHTML = '';
    styleEl.innerHTML = '';

    (async () => {
      try {
        const { renderAsync } = await import('docx-preview');
        if (cancelled) return;
        await renderAsync(docxBuffer, hostEl, styleEl, {
          className: 'docx-real',
          inWrapper: true,
          hideWrapperOnPrint: false,
          ignoreWidth: false,
          ignoreHeight: false,
          ignoreFonts: false,
          breakPages: true,
          ignoreLastRenderedPageBreak: false,
          experimental: true,
          renderHeaders: true,
          renderFooters: true,
          renderFootnotes: true,
          renderEndnotes: true,
          useBase64URL: true,
        });
        if (cancelled) return;
        sanitizeDocxDom(hostEl, styleEl);
        const pages = hostEl.querySelectorAll('section.docx-real');
        setDocxPageCount(pages.length);

        // Auto-fit wide Word pages cleanly on narrow viewports (e.g. phones)
        const firstPage = pages[0];
        const vp = docxViewportRef.current;
        if (firstPage && vp) {
          const pageW = firstPage.getBoundingClientRect().width || firstPage.offsetWidth || 794;
          const availW = Math.max(260, vp.clientWidth - 24);
          setDocxScale(pageW > availW ? Math.max(0.35, Number((availW / pageW).toFixed(3))) : 1);
        } else {
          setDocxScale(1);
        }
      } catch {
        if (cancelled) return;
        // Graceful fallback to mammoth semantic HTML if a document is non-standard
        try {
          const mammothMod = await import('mammoth');
          const mammoth = mammothMod.default || mammothMod;
          const result = await mammoth.convertToHtml({ arrayBuffer: docxBuffer });
          if (cancelled) return;
          const clean = DOMPurify.sanitize(result.value || '', {
            USE_PROFILES: { html: true },
            FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'style'],
            FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'style'],
          });
          hostEl.innerHTML = '';
          styleEl.innerHTML = '';
          setDocxHtml(clean);
        } catch {
          if (!cancelled) setState({ status: 'error', error: 'Impossibile aprire l\'anteprima di questo documento Word.' });
        }
      } finally {
        if (!cancelled) setDocxRendering(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [state.status, previewKind, docxBuffer]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.();
      if (previewKind === 'pptx' && pptxUseFallback && slides.length > 1) {
        if (e.key === 'ArrowRight') setActiveSlide(s => Math.min(slides.length - 1, s + 1));
        if (e.key === 'ArrowLeft') setActiveSlide(s => Math.max(0, s - 1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, previewKind, pptxUseFallback, slides.length]);

  const handleDownload = () => {
    if (!blobUrl || !attachment) return;
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = attachment.filename || 'allegato';
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const handleDelete = async () => {
    if (!onDelete || !attachment) return;
    const ok = await confirmDialog(
      `Eliminare l'allegato "${attachment.filename}"?`,
      { title: 'Eliminare allegato?', danger: true, confirmLabel: 'Elimina' }
    );
    if (!ok) return;
    await onDelete(attachment.id);
    onClose?.();
  };

  return (
    <ModalOverlay onBackdropClick={onClose} className="overlay !items-center !p-2 sm:!p-5 !z-[140]">
      <ModalPanel
        role="dialog"
        ariaLabel={`Anteprima ${attachment?.filename || 'file'}`}
        className="w-full max-w-5xl max-h-[94dvh] flex flex-col rounded-3xl bg-surface-container-low border border-outline-variant shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 px-4 sm:px-5 py-3 border-b border-outline-variant bg-surface-container shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-primary-container text-on-primary-container flex items-center justify-center shrink-0">
              <span className="icon text-[20px]">{icon}</span>
            </div>
            <div className="min-w-0">
              <div className="font-semibold text-sm text-on-surface truncate">
                {attachment?.filename}
              </div>
              <div className="font-mono text-[10.5px] text-on-surface-variant tabular-nums">
                {formatFileSize(attachment?.size_bytes)} · {getFriendlyFileLabel(attachment?.filename, blobMime || attachment?.mime_type)}
                {previewKind === 'docx' && docxPageCount > 0 ? ` · ${docxPageCount} ${docxPageCount === 1 ? 'pagina' : 'pagine'}` : ''}
                {previewKind === 'pptx' && (pptxSlideCount || slides.length) > 0 ? ` · ${pptxSlideCount || slides.length} slide` : ''}
                {previewKind === 'xlsx' && sheets.length > 1 ? ` · ${sheets.length} fogli` : ''}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {previewKind === 'image' && state.status === 'ready' && (
              <button
                type="button"
                onClick={() => setZoomed(z => !z)}
                title={zoomed ? 'Adatta allo schermo' : 'Dimensione reale'}
                aria-label={zoomed ? 'Adatta allo schermo' : 'Zoom'}
                className="btn-icon w-9 h-9"
              >
                <span className="icon text-[19px]">{zoomed ? 'fit_screen' : 'zoom_in'}</span>
              </button>
            )}
            {previewKind === 'docx' && state.status === 'ready' && docxScale < 0.99 && !docxHtml && (
              <button
                type="button"
                onClick={() => setDocxFitMode(m => !m)}
                title={docxFitMode ? 'Dimensione reale' : 'Adatta pagina'}
                aria-label={docxFitMode ? 'Dimensione reale' : 'Adatta pagina'}
                className="btn-icon w-9 h-9"
              >
                <span className="icon text-[19px]">{docxFitMode ? 'zoom_in' : 'fit_screen'}</span>
              </button>
            )}
            {blobUrl && (
              <button
                type="button"
                onClick={handleDownload}
                data-testid="preview-download-btn"
                title="Scarica file"
                aria-label="Scarica file"
                className="btn-icon w-9 h-9"
              >
                <span className="icon text-[19px]">download</span>
              </button>
            )}
            {onDelete && (
              <button
                type="button"
                onClick={handleDelete}
                data-testid="preview-delete-btn"
                title="Elimina allegato"
                aria-label="Elimina allegato"
                className="btn-icon w-9 h-9 text-error"
              >
                <span className="icon text-[19px]">delete</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Chiudi anteprima"
              className="btn-icon w-9 h-9"
            >
              <span className="icon text-[20px]">close</span>
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-[260px] overflow-auto bg-surface-container-lowest/60 flex flex-col">
          {state.status === 'loading' && (
            <div className="flex-1 flex flex-col items-center justify-center gap-3 py-16 text-on-surface-variant">
              <span className="icon text-[28px] animate-spin text-primary">progress_activity</span>
              <span className="text-sm font-medium">Caricamento anteprima...</span>
            </div>
          )}

          {state.status === 'error' && (
            <div className="flex-1 flex flex-col items-center justify-center gap-3 p-8 text-center">
              <div className="w-12 h-12 rounded-2xl bg-error-container text-on-error-container flex items-center justify-center">
                <span className="icon text-[24px]">error_outline</span>
              </div>
              <div className="font-semibold text-sm text-on-surface">{state.error}</div>
              {blobUrl && (
                <button type="button" onClick={handleDownload} className="btn-primary px-5 py-2.5 text-sm">
                  <span className="icon text-[18px]">download</span>
                  Scarica file
                </button>
              )}
            </div>
          )}

          {state.status === 'ready' && previewKind === 'image' && blobUrl && (
            <div
              data-testid="preview-image-wrap"
              className={`flex-1 flex ${zoomed ? 'items-start justify-start overflow-auto p-4' : 'items-center justify-center p-3 sm:p-6'}`}
            >
              <img
                src={blobUrl}
                alt={attachment.filename}
                onClick={() => setZoomed(z => !z)}
                className={`rounded-xl shadow-sm select-none ${
                  zoomed
                    ? 'max-w-none cursor-zoom-out'
                    : 'max-w-full max-h-[76dvh] object-contain cursor-zoom-in'
                }`}
              />
            </div>
          )}

          {state.status === 'ready' && previewKind === 'pdf' && blobUrl && (
            <div className="flex-1 flex flex-col min-h-[72dvh]" data-testid="preview-pdf-wrap">
              <iframe
                src={blobUrl}
                title={attachment.filename}
                className="w-full flex-1 min-h-[72dvh] border-0 bg-white"
              />
            </div>
          )}

          {state.status === 'ready' && previewKind === 'docx' && (
            <div
              ref={docxViewportRef}
              className="relative p-3 sm:p-6 overflow-auto flex-1 bg-[#e5e7eb] dark:bg-[#1b1e24]"
              data-testid="preview-docx-wrap"
            >
              {/* Scoped stylesheet overrides so each Word page renders as a realistic paper sheet */}
              <style>{`
                .docx-real-wrapper {
                  background: transparent !important;
                  padding: 0 !important;
                  display: flex !important;
                  flex-direction: column !important;
                  align-items: center !important;
                  gap: 20px !important;
                }
                .docx-real-wrapper > section.docx-real {
                  background: #ffffff !important;
                  color: #111827;
                  box-shadow: 0 4px 18px rgba(0, 0, 0, 0.14), 0 1px 3px rgba(0, 0, 0, 0.08) !important;
                  border-radius: 2px !important;
                  margin: 0 !important;
                }
                .docx-real-wrapper > section.docx-real p {
                  margin-top: 0;
                }
                .docx-real-wrapper img {
                  max-width: 100%;
                }
              `}</style>
              <div ref={docxStyleRef} />

              {docxRendering && (
                <div className="flex flex-col items-center justify-center gap-3 py-16 text-on-surface-variant">
                  <span className="icon text-[26px] animate-spin text-primary">progress_activity</span>
                  <span className="text-sm font-medium">Preparazione pagine...</span>
                </div>
              )}

              <div
                ref={docxHostRef}
                data-testid="preview-docx-pages"
                style={
                  docxFitMode && docxScale < 0.99 && !docxHtml
                    ? { zoom: docxScale }
                    : undefined
                }
              />

              {!docxRendering && docxHtml && (
                <div className="max-w-3xl mx-auto rounded-lg bg-white text-[#1f2328] shadow-md border border-black/10 p-6 sm:p-10">
                  <div
                    className="docx-preview text-[15px] leading-relaxed [&_h1]:text-2xl [&_h1]:font-bold [&_h1]:mb-3 [&_h2]:text-xl [&_h2]:font-bold [&_h2]:mt-5 [&_h2]:mb-2 [&_h3]:text-lg [&_h3]:font-semibold [&_h3]:mt-4 [&_h3]:mb-1.5 [&_p]:mb-3 [&_ul]:list-disc [&_ul]:pl-6 [&_ul]:mb-3 [&_ol]:list-decimal [&_ol]:pl-6 [&_ol]:mb-3 [&_table]:w-full [&_table]:border-collapse [&_table]:my-4 [&_td]:border [&_td]:border-gray-300 [&_td]:px-2.5 [&_td]:py-1.5 [&_th]:border [&_th]:border-gray-300 [&_th]:bg-gray-100 [&_th]:px-2.5 [&_th]:py-1.5 [&_img]:max-w-full [&_img]:h-auto [&_img]:rounded-lg [&_img]:my-3"
                    dangerouslySetInnerHTML={{ __html: docxHtml }}
                  />
                </div>
              )}
            </div>
          )}

          {state.status === 'ready' && (previewKind === 'xlsx' || previewKind === 'csv') && (
            <XlsxPreview
              sheets={sheets}
              activeSheet={activeSheet}
              setActiveSheet={setActiveSheet}
            />
          )}

          {state.status === 'ready' && previewKind === 'pptx' && !pptxUseFallback && pptxBuffer && (
            <PptxLibraryPreview
              buffer={pptxBuffer}
              onSlideCount={setPptxSlideCount}
              onFallback={() => setPptxUseFallback(true)}
            />
          )}

          {state.status === 'ready' && previewKind === 'pptx' && pptxUseFallback && (
            <PptxPreview
              slides={slides}
              activeSlide={activeSlide}
              setActiveSlide={setActiveSlide}
            />
          )}

          {state.status === 'ready' && previewKind === 'text' && (
            <div className="p-4 sm:p-6 flex-1 overflow-auto" data-testid="preview-text-wrap">
              <pre className="max-w-4xl mx-auto p-4 sm:p-6 rounded-2xl bg-surface-container-lowest border border-outline-variant font-mono text-xs sm:text-[13px] leading-relaxed text-on-surface whitespace-pre-wrap break-words">
                {textContent || '(file vuoto)'}
              </pre>
            </div>
          )}

          {state.status === 'ready' && previewKind === 'other' && (
            <div className="flex-1 flex flex-col items-center justify-center gap-3 p-10 text-center">
              <div className="w-14 h-14 rounded-2xl bg-secondary-container text-on-secondary-container flex items-center justify-center">
                <span className="icon text-[28px]">{icon}</span>
              </div>
              <div className="font-display font-bold text-lg text-on-surface">
                Anteprima non disponibile per questo formato
              </div>
              <div className="text-sm text-on-surface-variant max-w-md">
                Puoi scaricare <strong>{attachment?.filename}</strong> per aprirlo con la tua app preferita.
              </div>
              <button type="button" onClick={handleDownload} className="btn-primary px-5 py-2.5 text-sm mt-1">
                <span className="icon text-[18px]">download</span>
                Scarica file
              </button>
            </div>
          )}
        </div>
      </ModalPanel>
    </ModalOverlay>
  );
}
