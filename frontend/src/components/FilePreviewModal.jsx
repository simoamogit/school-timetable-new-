import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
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
import { EASE_OUT, ModalOverlay, ModalPanel } from './motion.jsx';

/**
 * Full-featured in-app preview modal for task/note attachments.
 * Supports: images (jpg, png, webp, jfif, gif, avif, bmp, svg via <img>),
 * PDF, Word (.docx via mammoth + DOMPurify), Excel (.xlsx/.csv via safe React tables),
 * PowerPoint (.pptx slide carousel via jszip + React JSX), and text (.txt/.md/.json).
 */
export default function FilePreviewModal({ attachment, onClose, onDelete }) {
  const confirmDialog = useConfirm();
  const [state, setState] = useState({ status: 'loading', error: '' });
  const [blobUrl, setBlobUrl] = useState(null);
  const [blobMime, setBlobMime] = useState('');
  const [zoomed, setZoomed] = useState(false);

  // Parsed document states
  const [docxHtml, setDocxHtml] = useState('');
  const [sheets, setSheets] = useState([]);
  const [activeSheet, setActiveSheet] = useState(0);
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

    setState({ status: 'loading', error: '' });
    setZoomed(false);
    setDocxHtml('');
    setSheets([]);
    setActiveSheet(0);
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
          const mammothMod = await import('mammoth');
          const mammoth = mammothMod.default || mammothMod;
          const arrayBuffer = await typedBlob.arrayBuffer();
          const result = await mammoth.convertToHtml({ arrayBuffer });
          if (cancelled) return;
          const clean = DOMPurify.sanitize(result.value || '', {
            USE_PROFILES: { html: true },
            FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'style'],
            FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'style'],
          });
          setDocxHtml(clean);
        } else if (previewKind === 'xlsx') {
          const arrayBuffer = await typedBlob.arrayBuffer();
          const parsedSheets = await parseXlsxBuffer(arrayBuffer);
          if (cancelled) return;
          setSheets(parsedSheets);
        } else if (previewKind === 'csv') {
          const raw = await typedBlob.text();
          if (cancelled) return;
          setSheets([{ name: attachment.filename, rows: parseCsvText(raw), truncated: false }]);
        } else if (previewKind === 'pptx') {
          const arrayBuffer = await typedBlob.arrayBuffer();
          const parsed = await parsePptxBuffer(arrayBuffer);
          if (cancelled) {
            parsed.dispose();
            return;
          }
          disposePptx = parsed.dispose;
          setSlides(parsed.slides);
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
      if (localUrl) {
        try { URL.revokeObjectURL(localUrl); } catch { /* ignore */ }
      }
    };
  }, [attachment?.id, attachment?.filename, attachment?.mime_type, previewKind]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.();
      if (previewKind === 'pptx' && slides.length > 1) {
        if (e.key === 'ArrowRight') setActiveSlide(s => Math.min(slides.length - 1, s + 1));
        if (e.key === 'ArrowLeft') setActiveSlide(s => Math.max(0, s - 1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, previewKind, slides.length]);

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

  const currentSheet = sheets[activeSheet] || null;
  const currentSlide = slides[activeSlide] || null;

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
            <div className="flex-1 flex flex-col min-h-[68dvh]" data-testid="preview-pdf-wrap">
              <iframe
                src={blobUrl}
                title={attachment.filename}
                className="w-full flex-1 min-h-[68dvh] border-0 bg-white"
              />
              <div className="px-4 py-2 border-t border-outline-variant bg-surface-container flex items-center justify-between gap-2 text-xs text-on-surface-variant">
                <span>Se il PDF non appare sul tuo dispositivo, scaricalo per aprirlo nell'app dedicata.</span>
                <button type="button" onClick={handleDownload} className="text-primary font-semibold whitespace-nowrap hover:underline">
                  Scarica PDF
                </button>
              </div>
            </div>
          )}

          {state.status === 'ready' && previewKind === 'docx' && (
            <div className="p-4 sm:p-8 overflow-auto flex-1" data-testid="preview-docx-wrap">
              <div className="max-w-3xl mx-auto rounded-2xl bg-white text-[#1f2328] shadow-sm border border-outline-variant/60 p-5 sm:p-9">
                {docxHtml ? (
                  <div
                    className="docx-preview text-[15px] leading-relaxed [&_h1]:text-2xl [&_h1]:font-bold [&_h1]:mb-3 [&_h2]:text-xl [&_h2]:font-bold [&_h2]:mt-5 [&_h2]:mb-2 [&_h3]:text-lg [&_h3]:font-semibold [&_h3]:mt-4 [&_h3]:mb-1.5 [&_p]:mb-3 [&_ul]:list-disc [&_ul]:pl-6 [&_ul]:mb-3 [&_ol]:list-decimal [&_ol]:pl-6 [&_ol]:mb-3 [&_table]:w-full [&_table]:border-collapse [&_table]:my-4 [&_td]:border [&_td]:border-gray-300 [&_td]:px-2.5 [&_td]:py-1.5 [&_th]:border [&_th]:border-gray-300 [&_th]:bg-gray-100 [&_th]:px-2.5 [&_th]:py-1.5 [&_img]:max-w-full [&_img]:h-auto [&_img]:rounded-lg [&_img]:my-3"
                    dangerouslySetInnerHTML={{ __html: docxHtml }}
                  />
                ) : (
                  <div className="text-center text-sm text-gray-500 py-8">
                    Il documento sembra vuoto o contiene solo elementi grafici non supportati.
                  </div>
                )}
              </div>
            </div>
          )}

          {state.status === 'ready' && (previewKind === 'xlsx' || previewKind === 'csv') && (
            <div className="flex-1 flex flex-col min-h-0" data-testid="preview-sheet-wrap">
              {sheets.length > 1 && (
                <div className="flex items-center gap-1.5 px-4 py-2 border-b border-outline-variant bg-surface-container overflow-x-auto shrink-0">
                  {sheets.map((sh, i) => (
                    <button
                      key={`${sh.name}-${i}`}
                      type="button"
                      onClick={() => setActiveSheet(i)}
                      className={`px-3 py-1 rounded-full text-xs font-semibold whitespace-nowrap transition-colors ${
                        activeSheet === i
                          ? 'bg-primary text-on-primary'
                          : 'bg-surface-container-highest text-on-surface-variant hover:text-on-surface'
                      }`}
                    >
                      {sh.name}
                    </button>
                  ))}
                </div>
              )}

              {currentSheet && currentSheet.rows.length > 0 ? (
                <div className="flex-1 overflow-auto p-3 sm:p-4">
                  <div className="inline-block min-w-full rounded-xl border border-outline-variant overflow-hidden bg-surface-container-lowest">
                    <table className="w-full border-collapse text-xs sm:text-[13px]">
                      <tbody>
                        {currentSheet.rows.map((row, rIdx) => (
                          <tr
                            key={rIdx}
                            className={rIdx === 0 ? 'bg-surface-container-high font-semibold text-on-surface' : 'even:bg-surface-container-low/60'}
                          >
                            <td className="px-2 py-1.5 border-r border-b border-outline-variant/60 font-mono text-[10px] text-on-surface-variant select-none text-center bg-surface-container/70 w-9 tabular-nums">
                              {rIdx + 1}
                            </td>
                            {row.map((cell, cIdx) => (
                              <td
                                key={cIdx}
                                className="px-2.5 py-1.5 border-r border-b border-outline-variant/50 text-on-surface whitespace-pre-wrap break-words max-w-[260px]"
                              >
                                {cell}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {currentSheet.truncated && (
                    <div className="mt-2.5 text-center text-xs text-on-surface-variant">
                      Anteprima limitata alle prime 300 righe. Scarica il file per vedere tutto.
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex-1 flex items-center justify-center p-10 text-sm text-on-surface-variant">
                  Foglio vuoto.
                </div>
              )}
            </div>
          )}

          {state.status === 'ready' && previewKind === 'pptx' && (
            <div className="flex-1 flex flex-col p-4 sm:p-6 gap-4" data-testid="preview-pptx-wrap">
              {slides.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center gap-3 py-10 text-center text-on-surface-variant">
                  <span className="icon text-[34px]">slideshow</span>
                  <div className="text-sm">Nessuna slide leggibile in anteprima. Scarica il file per aprirlo.</div>
                </div>
              ) : (
                <>
                  <div className="flex-1 flex items-center justify-center min-h-[300px]">
                    <AnimatePresence mode="wait" initial={false}>
                      <motion.div
                        key={activeSlide}
                        initial={{ opacity: 0, x: 18 }}
                        animate={{ opacity: 1, x: 0 }}
                        exit={{ opacity: 0, x: -18 }}
                        transition={{ duration: 0.18, ease: EASE_OUT }}
                        className="w-full max-w-3xl min-h-[300px] sm:min-h-[380px] rounded-2xl bg-white text-[#1f2328] border border-outline-variant/70 shadow-md p-6 sm:p-10 flex flex-col gap-4 overflow-auto"
                      >
                        {currentSlide?.title && (
                          <h3 className="font-display text-xl sm:text-2xl font-bold text-[#172133] leading-tight border-b border-gray-200 pb-3">
                            {currentSlide.title}
                          </h3>
                        )}
                        {currentSlide?.blocks?.map((paras, bIdx) => (
                          <div key={bIdx} className="space-y-1.5 text-[14.5px] sm:text-[15.5px] leading-relaxed">
                            {paras.map((p, pIdx) => (
                              <div
                                key={pIdx}
                                className="flex items-start gap-2"
                                style={{ paddingLeft: p.level * 16 }}
                              >
                                {p.isBullet && <span className="text-[#2563eb] font-bold">•</span>}
                                <span className="flex-1 break-words">{p.text}</span>
                              </div>
                            ))}
                          </div>
                        ))}
                        {currentSlide?.tables?.map((rows, tIdx) => (
                          <div key={tIdx} className="overflow-x-auto my-1">
                            <table className="w-full border-collapse text-xs sm:text-[13px]">
                              <tbody>
                                {rows.map((row, rIdx) => (
                                  <tr key={rIdx} className={rIdx === 0 ? 'bg-gray-100 font-semibold' : ''}>
                                    {row.map((cell, cIdx) => (
                                      <td key={cIdx} className="border border-gray-300 px-2.5 py-1.5 whitespace-pre-wrap">
                                        {cell}
                                      </td>
                                    ))}
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        ))}
                        {currentSlide?.images?.length > 0 && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                            {currentSlide.images.map((img, imIdx) => (
                              <img
                                key={imIdx}
                                src={img.url}
                                alt={img.alt}
                                className="w-full max-h-64 object-contain rounded-xl border border-gray-200 bg-gray-50"
                              />
                            ))}
                          </div>
                        )}
                        {!currentSlide?.title && !currentSlide?.blocks?.length && !currentSlide?.tables?.length && !currentSlide?.images?.length && (
                          <div className="flex-1 flex items-center justify-center text-sm text-gray-400">
                            Slide vuota o solo grafica vettoriale.
                          </div>
                        )}
                      </motion.div>
                    </AnimatePresence>
                  </div>

                  {/* Slide controls */}
                  <div className="flex items-center justify-center gap-3 shrink-0">
                    <button
                      type="button"
                      disabled={activeSlide === 0}
                      onClick={() => setActiveSlide(s => Math.max(0, s - 1))}
                      className="btn-tonal px-3.5 py-2 text-xs min-h-[38px] disabled:opacity-40"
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
                      className="btn-tonal px-3.5 py-2 text-xs min-h-[38px] disabled:opacity-40"
                    >
                      Successiva
                      <span className="icon text-[17px]">chevron_right</span>
                    </button>
                  </div>
                </>
              )}
            </div>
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
