import { AnimatePresence, motion } from 'framer-motion';
import { getContrastText } from '../constants/colors.js';
import { CheckPop, EASE_OUT, SPRING_SNAPPY } from './motion.jsx';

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
      className={`rounded-2xl border transition-colors ${
        allPacked
          ? 'bg-success-container/70 border-success/35 text-on-success-container'
          : 'bg-surface-container-lowest border-outline-variant text-on-surface'
      } ${compact ? 'p-4' : 'p-5'}`}
    >
      <div className="flex items-center justify-between gap-3 mb-3">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`w-9 h-9 rounded-xl shrink-0 flex items-center justify-center ${
              allPacked
                ? 'bg-success text-on-success'
                : 'bg-primary-container text-on-primary-container'
            }`}
          >
            <span className="icon filled text-[20px]">
              {allPacked ? 'check_circle' : 'backpack'}
            </span>
          </div>
          <div className="min-w-0">
            <div className="font-mono text-[10px] font-bold tracking-[0.09em] opacity-80 truncate">
              {title}
            </div>
            <div className="text-[15px] font-semibold leading-snug">
              {allPacked
                ? 'Cartella pronta, non manca nulla!'
                : (
                  <>
                    <span className="tabular-nums">{packedCount}</span> su{' '}
                    <span className="tabular-nums">{total}</span>{' '}
                    {total === 1 ? 'oggetto pronto' : 'oggetti pronti'}
                  </>
                )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {packedCount > 0 && onResetPack && (
            <button
              type="button"
              onClick={() => onResetPack(dateIso, items)}
              className={`px-3 py-1.5 min-h-[36px] rounded-full text-xs font-medium border transition-colors whitespace-nowrap ${
                allPacked
                  ? 'border-current/40 hover:bg-black/5'
                  : 'border-outline-variant text-on-surface-variant hover:bg-surface-container'
              }`}
            >
              Svuota spunte
            </button>
          )}
          {onOpenManage && (
            <button
              type="button"
              onClick={onOpenManage}
              title="Gestisci materiali"
              aria-label="Gestisci materiali dello zaino"
              className="btn-icon w-9 h-9 min-w-[36px] min-h-[36px]"
            >
              <span className="icon text-[19px]">tune</span>
            </button>
          )}
        </div>
      </div>

      {/* Progress bar */}
      <div
        className={`h-1.5 rounded-full overflow-hidden mb-3.5 ${
          allPacked ? 'bg-black/10 dark:bg-white/15' : 'bg-surface-container-highest'
        }`}
      >
        <motion.div
          className={`h-full rounded-full origin-left ${
            allPacked ? 'bg-success' : 'bg-primary'
          }`}
          initial={false}
          animate={{ scaleX: Math.max(0, Math.min(1, pct / 100)) }}
          transition={{ duration: 0.32, ease: EASE_OUT }}
        />
      </div>

      {/* Checklist items */}
      <div className="flex flex-col gap-2">
        <AnimatePresence initial={false}>
        {items.map(entry => {
          const hoursLabel = entry.hours.length === 1
            ? `${entry.hours[0]}ª ora`
            : `ore ${entry.hours.join(', ')}`;

          return (
            <motion.button
              key={entry.id}
              type="button"
              layout
              initial={{ opacity: 0, y: 10, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95, y: -6 }}
              transition={SPRING_SNAPPY}
              whileTap={{ scale: 0.985 }}
              onClick={() => onTogglePack(entry.id, dateIso, !entry.packed)}
              aria-pressed={entry.packed}
              aria-label={`Segna "${entry.item}" per ${entry.subjectDisplay} come ${entry.packed ? 'da mettere' : 'nello zaino'}`}
              className={`w-full min-h-[46px] flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl border text-left transition-colors ${
                entry.packed
                  ? 'bg-success-container text-on-success-container border-success/30'
                  : 'bg-surface-container-low hover:bg-surface-container border-outline-variant/80 text-on-surface'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0 flex-1">
                <span
                  aria-hidden="true"
                  className={`w-5 h-5 rounded-md border-2 flex items-center justify-center shrink-0 transition-colors ${
                    entry.packed
                      ? 'bg-success border-success text-on-success'
                      : 'border-outline text-transparent'
                  }`}
                >
                  {entry.packed && (
                    <CheckPop checked={entry.packed} className="inline-flex">
                      <span className="icon text-[14px]">check</span>
                    </CheckPop>
                  )}
                </span>

                <span
                  className={`text-sm font-medium break-words min-w-0 ${
                    entry.packed ? 'line-through opacity-85' : ''
                  }`}
                >
                  {entry.item}
                </span>
              </span>

              <span
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold shrink-0 whitespace-nowrap"
                style={{
                  background: entry.color || 'var(--secondary-container)',
                  color: getContrastText(entry.color),
                }}
              >
                <span>{entry.subjectDisplay}</span>
                <span className="font-mono text-[10px] opacity-85 tabular-nums">
                  · {hoursLabel}
                </span>
              </span>
            </motion.button>
          );
        })}
        </AnimatePresence>
      </div>
    </section>
  );
}
