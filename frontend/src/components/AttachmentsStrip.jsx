import { useRef, useState } from 'react';
import {
  ACCEPT_ATTR,
  compressImageIfNeeded,
  formatFileSize,
  getAttachmentIcon,
  MAX_FILES_PER_NOTE,
  validateAttachmentFile,
} from '../utils/attachments.js';

/**
 * Reusable strip for showing/previewing/uploading/removing task attachments.
 * Works both for saved attachments (onPreview / onDelete) and pending local files (QuickAddModal create mode).
 */
export default function AttachmentsStrip({
  attachments = [],
  pendingFiles = [],
  onPreview,
  onUploadFiles,
  onDelete,
  onAddPending,
  onRemovePending,
  compact = false,
  readOnly = false,
  label = 'Allegati',
}) {
  const inputRef = useRef(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');

  const totalCount = attachments.length + pendingFiles.length;
  const canAddMore = !readOnly && (Boolean(onUploadFiles) || Boolean(onAddPending)) && totalCount < MAX_FILES_PER_NOTE;

  const handlePicked = async (e) => {
    const picked = Array.from(e.target.files || []);
    e.target.value = '';
    if (!picked.length) return;
    setError('');

    const validFiles = [];
    let currentCount = totalCount;
    for (const file of picked) {
      const check = validateAttachmentFile(file, currentCount);
      if (!check.ok) {
        setError(check.error);
        break;
      }
      validFiles.push(file);
      currentCount += 1;
    }
    if (!validFiles.length) return;

    if (onAddPending && !onUploadFiles) {
      setUploading(true);
      try {
        const prepared = [];
        for (const f of validFiles) {
          prepared.push(await compressImageIfNeeded(f));
        }
        onAddPending(prepared);
      } finally {
        setUploading(false);
      }
      return;
    }

    if (onUploadFiles) {
      setUploading(true);
      try {
        const prepared = [];
        for (const f of validFiles) {
          prepared.push(await compressImageIfNeeded(f));
        }
        await onUploadFiles(prepared);
      } catch (err) {
        setError(err?.response?.data?.error || err?.message || 'Errore nel caricamento dell\'allegato.');
      } finally {
        setUploading(false);
      }
    }
  };

  if (compact && attachments.length === 0) return null;

  if (compact) {
    return (
      <div className="flex flex-wrap gap-1.5 mt-1.5">
        {attachments.map(att => (
          <button
            key={att.id}
            type="button"
            data-testid={`att-chip-${att.id}`}
            onClick={e => {
              e.stopPropagation();
              onPreview?.(att);
            }}
            title={`Apri ${att.filename} (${formatFileSize(att.size_bytes)})`}
            className="inline-flex items-center gap-1 rounded-full bg-surface-container-lowest/90 text-on-surface border border-outline-variant/70 hover:border-primary px-2 py-0.5 text-[11px] font-medium max-w-[180px] transition-colors"
          >
            <span className="icon text-[13px] text-primary shrink-0">
              {getAttachmentIcon(att.filename, att.mime_type)}
            </span>
            <span className="truncate">{att.filename}</span>
          </button>
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-[10.5px] font-bold tracking-[0.08em] uppercase text-on-surface-variant">
          {label} ({totalCount}/{MAX_FILES_PER_NOTE})
        </span>
        {canAddMore && (
          <>
            <input
              ref={inputRef}
              type="file"
              multiple
              accept={ACCEPT_ATTR}
              onChange={handlePicked}
              className="hidden"
              data-testid="attachment-file-input"
            />
            <button
              type="button"
              disabled={uploading}
              onClick={() => inputRef.current?.click()}
              data-testid="attachment-add-btn"
              className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold bg-surface-container-high hover:bg-primary-container hover:text-on-primary-container text-on-surface transition-colors min-h-[30px]"
            >
              <span className={`icon text-[15px] ${uploading ? 'animate-spin' : ''}`}>
                {uploading ? 'progress_activity' : 'attach_file'}
              </span>
              {uploading ? 'Carico...' : 'Allega file'}
            </button>
          </>
        )}
      </div>

      {(attachments.length > 0 || pendingFiles.length > 0) && (
        <div className="flex flex-col gap-1.5">
          {attachments.map(att => (
            <div
              key={att.id}
              data-testid={`att-row-${att.id}`}
              className="flex items-center gap-2 rounded-xl bg-surface-container-lowest border border-outline-variant/70 px-2.5 py-2"
            >
              <button
                type="button"
                onClick={e => { e.stopPropagation(); onPreview?.(att); }}
                className="flex-1 min-w-0 flex items-center gap-2 text-left hover:text-primary transition-colors"
              >
                <span className="icon text-[18px] text-primary shrink-0">
                  {getAttachmentIcon(att.filename, att.mime_type)}
                </span>
                <span className="text-xs font-medium truncate flex-1">{att.filename}</span>
                <span className="font-mono text-[10px] text-on-surface-variant shrink-0 tabular-nums">
                  {formatFileSize(att.size_bytes)}
                </span>
              </button>
              {!readOnly && onDelete && (
                <button
                  type="button"
                  onClick={e => { e.stopPropagation(); onDelete(att.id); }}
                  aria-label={`Rimuovi ${att.filename}`}
                  className="w-7 h-7 rounded-full flex items-center justify-center text-on-surface-variant hover:text-error hover:bg-error-container/40 shrink-0"
                >
                  <span className="icon text-[16px]">close</span>
                </button>
              )}
            </div>
          ))}

          {pendingFiles.map((file, idx) => (
            <div
              key={`${file.name}-${idx}`}
              className="flex items-center gap-2 rounded-xl bg-primary-container/35 border border-primary/30 px-2.5 py-2"
            >
              <span className="icon text-[18px] text-primary shrink-0">
                {getAttachmentIcon(file.name, file.type)}
              </span>
              <span className="text-xs font-medium truncate flex-1 text-on-surface">{file.name}</span>
              <span className="font-mono text-[10px] text-on-surface-variant shrink-0 tabular-nums">
                {formatFileSize(file.size)} · in attesa
              </span>
              {onRemovePending && (
                <button
                  type="button"
                  onClick={() => onRemovePending(idx)}
                  aria-label={`Rimuovi ${file.name}`}
                  className="w-7 h-7 rounded-full flex items-center justify-center text-on-surface-variant hover:text-error shrink-0"
                >
                  <span className="icon text-[16px]">close</span>
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {error && (
        <div className="text-xs text-error font-medium">{error}</div>
      )}

      {!compact && totalCount === 0 && (
        <div className="text-[11px] text-on-surface-variant">
          Foto (jpg, png, webp, jfif...), PDF, Word, PowerPoint, Excel, CSV o testo (max 10 MB · rimossi automaticamente 10 gg dopo il completamento).
        </div>
      )}
    </div>
  );
}
