import { useMemo } from 'react';
import { fromIso, todayIso, TASK_KINDS, isTask } from '../utils/dates.js';
import { getMaterialsForSlot, normalizeSubject } from '../utils/materials.js';
import { getNoteSubject } from '../utils/tasks.js';
import { groupAttachmentsByNote } from '../utils/attachments.js';
import AttachmentsStrip from './AttachmentsStrip.jsx';
import { CheckPop, ModalOverlay, ModalPanel } from './motion.jsx';

function whenLabel(iso) {
  if (!iso) return null;
  const diff = Math.round((fromIso(iso) - fromIso(todayIso())) / 86400000);
  const when = diff === 0 ? 'OGGI' : diff === 1 ? 'DOMANI' : diff === -1 ? 'IERI' : diff > 1 ? `TRA ${diff} GIORNI` : `${-diff} GIORNI FA`;
  return { when, diff };
}

const dateText = iso => fromIso(iso).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });

// Vista ingrandita di tutto ciò che riguarda una cella (o una cella in una data precisa):
// supplenze, verifiche, compiti e note, con testo grande e leggibile a colpo d'occhio.
export default function DetailsModal({ day, hour, iso = null, weekRange = null, slots, notes, attachments = [], substitutions, materials = [], onClose, onToggleTask, onEdit, onEditNote, onRegisterGrade, onPreviewAttachment }) {
  const slot = slots.find(s => s.day === day && s.hour === hour);
  const title = slot?.slot_type === 'free' ? 'Ora libera' : slot?.subject || 'Cella vuota';
  const attachmentsByNote = useMemo(() => groupAttachmentsByNote(attachments), [attachments]);

  const { subs, tasks, plain, done, cellMaterials } = useMemo(() => {
    const byDate = (a, b) => (a.note_date || '9999').localeCompare(b.note_date || '9999');
    const inDateScope = (itemIso) => {
      if (!itemIso) return true;
      if (weekRange) return itemIso >= weekRange.start && itemIso <= weekRange.end;
      if (iso) return itemIso === iso;
      return true;
    };
    const cellNotes = notes.filter(n => n.day === day && n.hour === hour && inDateScope(n.note_date));
    const mats = slot?.slot_type !== 'free' && slot?.subject
      ? getMaterialsForSlot({ subject: slot.subject, day, hour, materials })
      : [];
    return {
      subs: substitutions
        .filter(s => s.day === day && s.hour <= hour && (s.hour_to || s.hour) >= hour && inDateScope(s.sub_date))
        .sort((a, b) => a.sub_date.localeCompare(b.sub_date)),
      tasks: cellNotes.filter(n => isTask(n) && !n.done)
        .sort((a, b) => byDate(a, b) || (a.kind === 'test' ? -1 : 1)),
      plain: cellNotes.filter(n => !isTask(n)).sort(byDate),
      done: cellNotes.filter(n => isTask(n) && n.done).sort(byDate),
      cellMaterials: mats,
    };
  }, [notes, substitutions, materials, slot, day, hour, iso, weekRange]);

  const empty = !subs.length && !tasks.length && !plain.length && !done.length && !cellMaterials.length;
  const sectionLabel = (t) => (
    <div style={{ fontFamily: 'var(--mono)', fontSize: 11, letterSpacing: '0.12em', color: 'var(--text3)',
      fontWeight: 600, margin: '22px 0 10px' }}>{t}</div>
  );

  const taskRow = (n) => {
    const w = whenLabel(n.note_date);
    const late = !n.done && w && w.diff < 0;
    const noteSubj = getNoteSubject(n, slots);
    const diffSubj = noteSubj && normalizeSubject(noteSubj) !== normalizeSubject(slot?.subject);
    return (
      <div key={n.id} style={{
        display: 'flex', gap: 14, alignItems: 'flex-start', padding: '16px 18px', marginBottom: 10,
        borderRadius: 'var(--r-lg)', background: `var(--${n.kind}-container)`, color: `var(--on-${n.kind}-container)`,
        opacity: n.done ? 0.6 : 1,
      }}>
        <button className={`task-check${n.done ? ' on' : ''}`} onClick={() => onToggleTask?.(n.id, !n.done)}
          style={{ width: 28, height: 28, minWidth: 28, minHeight: 28, marginTop: 2 }}
          title={n.done ? 'Segna come da fare' : 'Segna come fatto'}>
          {n.done && (
            <CheckPop checked={n.done} className="inline-flex">
              <span className="icon" style={{ fontSize: 20 }}>check</span>
            </CheckPop>
          )}
        </button>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 6 }}>
            <span className={`kind-tag ${n.kind}`} style={{ fontSize: 11, padding: '3px 8px', border: '1px solid currentColor' }}>
              {TASK_KINDS[n.kind].short}
            </span>
            {diffSubj && (
              <span style={{ fontFamily: 'var(--mono)', fontSize: 11, fontWeight: 700, opacity: 0.9 }}>
                {noteSubj}
              </span>
            )}
            {w && !n.done && (
              <span style={{ fontFamily: 'var(--mono)', fontSize: 11, fontWeight: 700 }}>
                {late ? `⚠ IN RITARDO · ${w.when}` : w.when}
              </span>
            )}
          </div>
          <div style={{ fontSize: 20, lineHeight: 1.35, fontWeight: 500, wordBreak: 'break-word',
            textDecoration: n.done ? 'line-through' : 'none' }}>{n.content}</div>
          {n.note_date && (
            <div style={{ fontSize: 14, marginTop: 6, opacity: 0.85, textTransform: 'capitalize' }}>{dateText(n.note_date)}</div>
          )}
          <AttachmentsStrip
            compact
            attachments={attachmentsByNote.get(Number(n.id)) || []}
            onPreview={onPreviewAttachment}
          />
          {onRegisterGrade && n.kind === 'test' && (n.done || (n.note_date && n.note_date <= todayIso())) && (
            <button
              type="button"
              onClick={() => { onClose(); onRegisterGrade(n); }}
              className="mt-2.5 inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-full bg-primary text-on-primary hover:brightness-110 transition min-h-[34px]"
            >
              <span className="icon text-[15px]">grade</span>
              Registra voto
            </button>
          )}
        </div>
        {onEditNote && (
          <button
            type="button"
            className="btn-icon"
            onClick={() => onEditNote(n)}
            title="Modifica o sposta data"
            aria-label={`Modifica ${n.content}`}
            style={{ color: 'inherit', minWidth: 34, minHeight: 34 }}
          >
            <span className="icon" style={{ fontSize: 18 }}>edit</span>
          </button>
        )}
      </div>
    );
  };

  return (
    <ModalOverlay onBackdropClick={onClose}>
      <ModalPanel
        className="modal"
        role="dialog"
        ariaLabel="Dettaglio ingrandito"
        style={{ maxHeight: '92dvh', overflowY: 'auto', maxWidth: 600 }}
      >
        <div className="flex justify-between items-start gap-3">
          <div>
            <div className="font-mono text-[11px] font-semibold text-on-surface-variant tracking-[0.1em] mb-1.5">
              {day.toUpperCase()} · ORA {hour}{slot?.room ? ` · ${slot.room}` : ''}{iso ? ` · ${fromIso(iso).toLocaleDateString('it-IT', { day: '2-digit', month: 'short' }).toUpperCase()}` : ''}
            </div>
            <h2 className="font-display text-2xl sm:text-[28px] font-bold leading-tight text-on-surface">{title}</h2>
          </div>
          <button className="btn-icon" onClick={onClose} aria-label="Chiudi"><span className="icon">close</span></button>
        </div>

        {empty && <div className="empty-state" style={{ fontSize: 16, marginTop: 24 }}>Nessuna nota, compito, verifica o supplenza.</div>}

        {subs.length > 0 && <>
          {sectionLabel('SUPPLENZE')}
          {subs.map(s => (
            <div key={s.id} style={{ padding: '16px 18px', marginBottom: 10, borderRadius: 'var(--r-lg)',
              background: 'var(--warning-container)', color: 'var(--on-warning-container)' }}>
              <div style={{ fontSize: 22, fontWeight: 700, lineHeight: 1.25, wordBreak: 'break-word' }}>{s.substitute}</div>
              <div style={{ fontSize: 14, marginTop: 6, opacity: 0.9 }}>
                <span style={{ textTransform: 'capitalize' }}>{dateText(s.sub_date)}</span>
                {s.hour_to && s.hour_to !== s.hour ? ` · ore ${s.hour}–${s.hour_to}` : ` · ora ${s.hour}`}
              </div>
              {s.note && <div style={{ fontSize: 17, marginTop: 8, lineHeight: 1.4 }}>{s.note}</div>}
            </div>
          ))}
        </>}

        {tasks.length > 0 && <>{sectionLabel('DA FARE')}{tasks.map(taskRow)}</>}

        {plain.length > 0 && <>
          {sectionLabel('NOTE')}
          {plain.map(n => (
            <div key={n.id} style={{ padding: '16px 18px', marginBottom: 10, borderRadius: 'var(--r-lg)',
              background: 'var(--surface-container-lowest)', color: 'var(--text)', display: 'flex', gap: 10, alignItems: 'flex-start' }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 20, lineHeight: 1.35, wordBreak: 'break-word' }}>{n.content}</div>
                {n.note_date && <div style={{ fontSize: 14, marginTop: 6, color: 'var(--text3)', textTransform: 'capitalize' }}>{dateText(n.note_date)}</div>}
                <AttachmentsStrip
                  compact
                  attachments={attachmentsByNote.get(Number(n.id)) || []}
                  onPreview={onPreviewAttachment}
                />
              </div>
              {onEditNote && (
                <button
                  type="button"
                  className="btn-icon"
                  onClick={() => onEditNote(n)}
                  title="Modifica nota"
                  aria-label={`Modifica ${n.content}`}
                  style={{ color: 'var(--text2)', minWidth: 34, minHeight: 34 }}
                >
                  <span className="icon" style={{ fontSize: 18 }}>edit</span>
                </button>
              )}
            </div>
          ))}
        </>}

        {cellMaterials.length > 0 && <>
          {sectionLabel('MATERIALE DA PORTARE')}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
            {cellMaterials.map(m => (
              <div key={m.id} style={{
                display: 'inline-flex', alignItems: 'center', gap: 8,
                padding: '10px 14px', borderRadius: 'var(--r-md)',
                background: 'var(--secondary-container)', color: 'var(--on-secondary-container)',
                fontSize: 15, fontWeight: 500,
              }}>
                <span className="icon" style={{ fontSize: 18 }}>backpack</span>
                <span>{m.item}</span>
              </div>
            ))}
          </div>
        </>}

        {done.length > 0 && <>{sectionLabel('COMPLETATI')}{done.map(taskRow)}</>}

        {onEdit && (
          <button className="btn-tonal" onClick={onEdit} style={{ width: '100%', padding: 12, marginTop: 14,
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
            <span className="icon" style={{ fontSize: 18 }}>edit</span> Modifica la cella
          </button>
        )}
      </ModalPanel>
    </ModalOverlay>
  );
}
