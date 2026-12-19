import { motion } from 'framer-motion';
import { EASE_OUT, SPRING_SOFT, StaggerContainer, StaggerItem } from '../components/motion.jsx';

export default function LandingPage({ onGetStarted }) {
  const scrollToFeatures = () => {
    document.getElementById('features')?.scrollIntoView({ behavior: 'smooth' });
  };

  return (
    <div className="min-h-screen bg-surface text-on-surface flex flex-col">
      {/* Sticky Minimal Header */}
      <header className="sticky top-0 z-40 h-16 bg-surface/92 backdrop-blur-md border-b border-outline-variant/60">
        <div className="max-w-6xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-primary text-on-primary flex items-center justify-center shrink-0">
              <span className="icon text-[18px]">menu_book</span>
            </div>
            <span className="font-display font-bold text-sm sm:text-base tracking-tight text-on-surface truncate">
              ORARIO SCOLASTICO
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onGetStarted}
              className="px-3.5 py-2 min-h-[40px] rounded-full text-sm font-medium text-on-surface-variant hover:text-on-surface hover:bg-surface-container transition-colors whitespace-nowrap"
            >
              Accedi
            </button>
            <button
              type="button"
              onClick={onGetStarted}
              className="btn-primary px-4 sm:px-5 py-2 min-h-[40px] text-sm whitespace-nowrap"
            >
              Inizia ora
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {/* Hero Section: Desktop 12-col, Mobile stacked */}
        <section className="max-w-6xl mx-auto px-4 sm:px-6 py-10 sm:py-14 lg:py-20">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
            <StaggerContainer className="lg:col-span-6" stagger={0.07}>
              <StaggerItem y={10}>
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-primary-container text-on-primary-container font-mono text-[11px] font-bold tracking-[0.08em] mb-5">
                  <motion.span
                    className="w-2 h-2 rounded-full bg-primary"
                    animate={{ opacity: [1, 0.45, 1] }}
                    transition={{ duration: 2.2, repeat: Infinity, ease: 'easeInOut' }}
                  />
                  ORGANIZZAZIONE SCOLASTICA
                </div>
              </StaggerItem>

              <StaggerItem y={14}>
                <h1 className="font-display font-bold text-[34px] leading-[40px] sm:text-[42px] sm:leading-[48px] lg:text-[48px] lg:leading-[54px] tracking-tight text-on-surface">
                  Il tuo orario scolastico,{' '}
                  <span className="text-primary">chiaro ogni giorno.</span>
                </h1>
              </StaggerItem>

              <StaggerItem y={12}>
                <p className="text-base sm:text-lg text-on-surface-variant mt-4 leading-relaxed max-w-xl">
                  Orari reali delle lezioni con campanella live, compiti per data, supplenze, ore libere e zaino interattivo in un'unica app web veloce su telefono e desktop.
                </p>
              </StaggerItem>

              <StaggerItem y={12}>
                <div className="mt-7 flex flex-wrap items-center gap-3">
                  <motion.button
                    type="button"
                    whileHover={{ scale: 1.02 }}
                    whileTap={{ scale: 0.97 }}
                    onClick={onGetStarted}
                    className="btn-primary px-7 py-3.5 min-h-[48px] text-[15px] whitespace-nowrap"
                  >
                    Inizia ora
                    <span className="icon text-[18px]">arrow_forward</span>
                  </motion.button>
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.97 }}
                    onClick={scrollToFeatures}
                    className="btn-ghost px-6 py-3.5 min-h-[48px] text-[15px] whitespace-nowrap"
                  >
                    Scopri le funzioni
                  </motion.button>
                </div>
              </StaggerItem>

              <StaggerItem y={10}>
                <div className="mt-8 pt-6 border-t border-outline-variant/60 grid grid-cols-3 gap-4 max-w-md">
                  <div>
                    <div className="font-mono text-xs font-bold text-primary">100% GRATIS</div>
                    <div className="text-xs text-on-surface-variant mt-0.5">Nessuna pubblicità</div>
                  </div>
                  <div>
                    <div className="font-mono text-xs font-bold text-primary">CAMPANELLA</div>
                    <div className="text-xs text-on-surface-variant mt-0.5">Conto alla rovescia</div>
                  </div>
                  <div>
                    <div className="font-mono text-xs font-bold text-primary">MOBILE &amp; PC</div>
                    <div className="text-xs text-on-surface-variant mt-0.5">Sempre sincronizzato</div>
                  </div>
                </div>
              </StaggerItem>
            </StaggerContainer>

            {/* Interactive Day Card Preview */}
            <motion.div
              className="lg:col-span-6"
              initial={{ opacity: 0, y: 20, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ ...SPRING_SOFT, delay: 0.14 }}
            >
              <div className="rounded-3xl bg-surface-container-low border border-outline-variant p-5 sm:p-6 shadow-md">
                {/* Live Bell Preview Header */}
                <div className="rounded-2xl bg-primary-container text-on-primary-container p-4 mb-4 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-mono text-[10px] font-bold tracking-[0.09em] opacity-85">
                      ● 2ª ORA · 09:00–10:00
                    </div>
                    <div className="font-display font-bold text-base sm:text-lg truncate mt-0.5">
                      Matematica
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-mono text-xl font-bold tabular-nums leading-none">24:10</div>
                    <div className="font-mono text-[10px] opacity-80 mt-1">campanella 10:00</div>
                  </div>
                </div>

                {/* Semantic Slots Preview */}
                <div className="flex flex-col gap-2.5">
                  {/* Slot 1: Regular lesson + Backpack green badge */}
                  <div className="grid grid-cols-[44px_1fr] gap-2.5 items-stretch">
                    <div className="flex flex-col items-center justify-center font-mono text-xs text-primary font-bold tabular-nums">
                      <span>2ª</span>
                      <span className="text-[10px] opacity-75">09:00</span>
                    </div>
                    <div className="rounded-xl bg-surface-container-lowest border-2 border-primary p-3.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold text-sm text-on-surface">Matematica</div>
                        <div className="font-mono text-[11px] text-on-surface-variant tabular-nums mt-0.5">
                          09:00 – 10:00 · Aula 2B
                        </div>
                      </div>
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-success-container text-on-success-container text-[11px] font-semibold shrink-0 whitespace-nowrap">
                        <span className="icon text-[13px]">backpack</span>
                        Calcolatrice
                      </span>
                    </div>
                  </div>

                  {/* Break divider */}
                  <div className="grid grid-cols-[44px_1fr] gap-2.5 items-center">
                    <div className="flex justify-center text-on-surface-variant">
                      <span className="icon text-[15px]">coffee</span>
                    </div>
                    <div className="rounded-full bg-tertiary-container text-on-tertiary-container px-3 py-1.5 flex items-center justify-between font-mono text-[10px] font-semibold tabular-nums">
                      <span>INTERVALLO · 10:00–10:15</span>
                      <span>15 min</span>
                    </div>
                  </div>

                  {/* Slot 2: Supplenza warning */}
                  <div className="grid grid-cols-[44px_1fr] gap-2.5 items-stretch">
                    <div className="flex flex-col items-center justify-center font-mono text-xs text-on-surface-variant font-semibold tabular-nums">
                      <span>3ª</span>
                      <span className="text-[10px] opacity-75">10:15</span>
                    </div>
                    <div className="rounded-xl bg-warning-container text-on-warning-container p-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] line-through opacity-75">Storia</span>
                        <span className="font-mono text-[10px] font-bold px-2 py-0.5 rounded bg-black/10 whitespace-nowrap">
                          SUPPLENZA
                        </span>
                      </div>
                      <div className="font-semibold text-sm mt-0.5">Prof. Conti</div>
                      <div className="font-mono text-[11px] opacity-80 tabular-nums mt-0.5">10:15 – 11:05</div>
                    </div>
                  </div>

                  {/* Slot 3: Ora libera */}
                  <div className="grid grid-cols-[44px_1fr] gap-2.5 items-stretch">
                    <div className="flex flex-col items-center justify-center font-mono text-xs text-on-surface-variant font-semibold tabular-nums">
                      <span>4ª</span>
                      <span className="text-[10px] opacity-75">11:05</span>
                    </div>
                    <div className="rounded-xl bg-free-container text-on-free-container p-3.5 flex items-center justify-between gap-2">
                      <div>
                        <div className="font-mono text-xs font-bold tracking-wider">ORA LIBERA</div>
                        <div className="font-mono text-[11px] opacity-80 tabular-nums mt-0.5">11:05 – 11:55</div>
                      </div>
                      <span className="icon text-[20px] opacity-80">event_available</span>
                    </div>
                  </div>
                </div>
              </div>
            </motion.div>
          </div>
        </section>

        {/* 3-Column Feature Grid */}
        <section id="features" className="max-w-6xl mx-auto px-4 sm:px-6 py-12 lg:py-16 border-t border-outline-variant/60">
          <motion.div
            className="max-w-2xl mb-8"
            initial={{ opacity: 0, y: 14 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.25 }}
            transition={{ duration: 0.35, ease: EASE_OUT }}
          >
            <div className="font-mono text-[11px] font-bold tracking-[0.12em] text-primary uppercase mb-2">
              FUNZIONALITÀ PRINCIPALI
            </div>
            <h2 className="font-display font-bold text-2xl sm:text-3xl text-on-surface tracking-tight">
              Progettata per la routine scolastica reale
            </h2>
          </motion.div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {[
              {
                icon: 'calendar_month',
                tone: 'bg-primary-container text-on-primary-container',
                title: 'Ore, supplenze e ore libere',
                desc: 'Naviga tra le settimane, imposta gli orari esatti di campanella e intervallo anche diversi per giorno, e tieni traccia di compiti e verifiche.',
              },
              {
                icon: 'backpack',
                tone: 'bg-success-container text-on-success-container',
                title: 'Zaino sempre pronto',
                desc: 'Associa materiale ricorrente a ogni materia o ora e spunta la checklist di oggi e domani prima di uscire di casa.',
              },
              {
                icon: 'share',
                tone: 'bg-secondary-container text-on-secondary-container',
                title: 'Condivisione istantanea',
                desc: 'Genera un link pubblico in sola lettura con un tocco per condividere il tuo orario settimanale con compagni e famiglia.',
              },
            ].map((feat, idx) => (
              <motion.article
                key={feat.title}
                initial={{ opacity: 0, y: 18 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.2 }}
                transition={{ duration: 0.32, delay: idx * 0.07, ease: EASE_OUT }}
                whileHover={{ y: -3 }}
                className="rounded-2xl bg-surface-container-low border border-outline-variant p-6 flex flex-col gap-3 transition-shadow hover:shadow-md"
              >
                <div className={`w-11 h-11 rounded-xl ${feat.tone} flex items-center justify-center`}>
                  <span className="icon text-[22px]">{feat.icon}</span>
                </div>
                <h3 className="font-display font-bold text-lg text-on-surface">
                  {feat.title}
                </h3>
                <p className="text-sm text-on-surface-variant leading-relaxed">
                  {feat.desc}
                </p>
              </motion.article>
            ))}
          </div>
        </section>
      </main>

      {/* Minimal Footer */}
      <footer className="border-t border-outline-variant/60 py-6 px-4 sm:px-6">
        <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-on-surface-variant">
          <div className="flex items-center gap-2 font-mono font-semibold tracking-wider">
            <span className="icon text-[16px] text-primary">menu_book</span>
            ORARIO SCOLASTICO
          </div>
          <div className="flex flex-wrap items-center justify-center gap-4">
            <span>Web app gratuita per studenti · Nessuna installazione richiesta</span>
            <a href="/privacy" className="text-primary hover:underline font-medium">
              Norme sulla privacy
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}