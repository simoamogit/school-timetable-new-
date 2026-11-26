import { getContrastText } from '../constants/colors.js';

export default function BackpackCard({
  title,
  dateIso,
  packing,
  onTogglePack,
  onResetPack,
  onOpenManage,
  compact = false,
}) {
  if (!packing || packing.total === 0) return null;

  const { items, total, packedCount, allPacked } = packing;
  const pct = Math.round((packedCount / total) * 100);

  return (
    <section
      aria-label={title}
      data-testid="backpack-card"
      style={{
        background: allPacked ? 'var(--success-container)' : 'var(--surface-container)',
        color: allPacked ? 'var(--on-success-container)' : 'var(--text)',
        borderRadius: 'var(--radius-lg)',
        padding: compact ? '14px 16px' : '16px 18px',
        marginBottom: 18,
        transition: 'background-color var(--motion-effects-default)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, marginBottom: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
          <div style={{
            width: 34, height: 34, borderRadius: 'var(--radius-md)', flexShrink: 0,
            background: allPacked ? 'var(--success)' : 'var(--primary-container)',
            color: allPacked ? 'var(--on-success)' : 'var(--on-primary-container)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            <span className="icon filled" style={{ fontSize: 19 }}>
              {allPacked ? 'check_circle' : 'backpack'}
            </span>
          </div>
          <div style={{ minWidth: 0 }}>
            <div style={{
              fontFamily: 'var(--mono)', fontSize: 10, fontWeight: 700,
              letterSpacing: '0.09em', opacity: 0.85,
            }}>
              {title}
            </div>
            <div style={{ fontSize: 14, fontWeight: 600 }}>
              {allPacked
                ? 'Cartella pronta, non manca nulla!'
                : `${packedCount} su ${total} ${total === 1 ? 'oggetto pronto' : 'oggetti pronti'}`}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          {packedCount > 0 && onResetPack && (
            <button
              type="button"
              className="btn-ghost"
              onClick={() => onResetPack(dateIso, items)}
              style={{
                padding: '5px 10px', fontSize: 11, whiteSpace: 'nowrap',
                borderColor: allPacked ? 'currentColor' : 'var(--outline-variant)',
                color: 'inherit',
              }}
            >
              Svuota spunte
            </button>
          )}
          {onOpenManage && (
            <button
              type="button"
              className="btn-icon"
              onClick={onOpenManage}
              title="Gestisci materiali"
              aria-label="Gestisci materiali dello zaino"
              style={{ color: 'inherit', minWidth: 34, minHeight: 34 }}
            >
              <span className="icon" style={{ fontSize: 18 }}>tune</span>
            </button>
          )}
        </div>
      </div>

      {/* Progress bar */}
      <div style={{
        height: 5, borderRadius: 'var(--radius-full)',
        background: allPacked ? 'rgba(0,0,0,0.12)' : 'var(--surface-container-highest)',
        overflow: 'hidden', marginBottom: 12,
      }}>
        <div style={{
          width: `${pct}%`, height: '100%',
          background: allPacked ? 'var(--success)' : 'var(--primary)',
          borderRadius: 'var(--radius-full)',
          transition: 'width 250ms ease',
        }} />
      </div>

      {/* Checklist items */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {items.map(entry => {
          const hoursLabel = entry.hours.length === 1
            ? `${entry.hours[0]}ª ora`
            : `ore ${entry.hours.join(', ')}`;

          return (
            <button
              key={entry.id}
              type="button"
              onClick={() => onTogglePack(entry.id, dateIso, !entry.packed)}
              aria-pressed={entry.packed}
              aria-label={`Segna "${entry.item}" per ${entry.subjectDisplay} come ${entry.packed ? 'da mettere' : 'nello zaino'}`}
              style={{
                display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 10, width: '100%', textAlign: 'left',
                padding: '9px 12px', borderRadius: 'var(--radius-md)', border: 'none',
                background: entry.packed
                  ? (allPacked ? 'rgba(255,255,255,0.22)' : 'var(--surface-container-low)')
                  : 'var(--surface-container-lowest)',
                color: 'var(--text)',
                opacity: entry.packed ? 0.72 : 1,
                cursor: 'pointer',
              }}
            >
              <span
                aria-hidden="true"
                className={`task-check${entry.packed ? ' on' : ''}`}
                style={{
                  color: entry.packed ? 'var(--success)' : 'var(--primary)',
                }}
              >
                {entry.packed && <span className="icon" style={{ fontSize: 14 }}>check</span>}
              </span>

              <span style={{
                flex: '1 1 120px', fontSize: 14, fontWeight: 500,
                textDecoration: entry.packed ? 'line-through' : 'none',
                minWidth: 0, wordBreak: 'break-word',
              }}>
                {entry.item}
              </span>

              <span style={{
                display: 'inline-flex', alignItems: 'center', gap: 5,
                padding: '3px 8px', borderRadius: 'var(--radius-full)',
                background: entry.color || 'var(--secondary-container)',
                color: getContrastText(entry.color),
                fontSize: 11, fontWeight: 600, flexShrink: 0,
              }}>
                <span>{entry.subjectDisplay}</span>
                <span style={{ fontFamily: 'var(--mono)', fontSize: 10, opacity: 0.85 }}>
                  · {hoursLabel}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
