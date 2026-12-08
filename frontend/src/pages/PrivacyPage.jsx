export default function PrivacyPage() {
  return (
    <div className="min-h-screen bg-surface text-on-surface flex flex-col">
      <header className="sticky top-0 z-40 h-16 bg-surface/92 backdrop-blur-md border-b border-outline-variant/60">
        <div className="max-w-3xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-3">
          <a href="/" className="flex items-center gap-2.5 min-w-0 hover:opacity-85 transition-opacity">
            <div className="w-8 h-8 rounded-lg bg-primary text-on-primary flex items-center justify-center shrink-0">
              <span className="icon text-[18px]">menu_book</span>
            </div>
            <span className="font-display font-bold text-sm sm:text-base tracking-tight text-on-surface truncate">
              ORARIO SCOLASTICO
            </span>
          </a>

          <a
            href="/"
            className="btn-ghost px-3.5 py-2 min-h-[40px] text-sm font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <span className="icon text-[16px]">arrow_back</span>
            Torna all&apos;app
          </a>
        </div>
      </header>

      <main className="flex-1 max-w-3xl w-full mx-auto px-4 sm:px-6 py-8 sm:py-12">
        <div className="rounded-3xl bg-surface-container-lowest border border-outline-variant p-6 sm:p-8 shadow-xs space-y-6">
          <div>
            <div className="font-mono text-[11px] font-bold tracking-[0.12em] text-primary uppercase mb-2">
              INFORMATIVA PRIVACY
            </div>
            <h1 className="font-display font-bold text-2xl sm:text-3xl text-on-surface tracking-tight">
              Norme sulla privacy di Orario Scolastico
            </h1>
            <p className="text-xs font-mono text-on-surface-variant mt-2">
              Ultimo aggiornamento: 8 dicembre 2026
            </p>
          </div>

          <section className="space-y-2 text-sm text-on-surface-variant leading-relaxed">
            <h2 className="font-display font-bold text-base text-on-surface">
              1. Dati raccolti
            </h2>
            <p>
              Orario Scolastico raccoglie esclusivamente i dati necessari al funzionamento dell&apos;applicazione:
              nome utente, indirizzo email, credenziali di accesso (password cifrata con bcrypt o identificativo univoco Google)
              e i contenuti scolastici inseriti dall&apos;utente (orario delle lezioni, note, compiti, verifiche, voti, materiale nello zaino e vacanze).
            </p>
          </section>

          <section className="space-y-2 text-sm text-on-surface-variant leading-relaxed">
            <h2 className="font-display font-bold text-base text-on-surface">
              2. Uso dell&apos;accesso con Google (Google OAuth)
            </h2>
            <p>
              Quando scegli di accedere, registrarti o collegare il tuo account tramite Google, l&apos;app richiede esclusivamente
              le informazioni base del profilo (<code>openid</code>, <code>email</code>, <code>profile</code>) per identificarti
              e creare o collegare il tuo profilo. Non accediamo a Gmail, Google Drive, Calendar o altri dati personali del tuo account Google.
            </p>
          </section>

          <section className="space-y-2 text-sm text-on-surface-variant leading-relaxed">
            <h2 className="font-display font-bold text-base text-on-surface">
              3. Conservazione e condivisione dei dati
            </h2>
            <p>
              I tuoi dati non vengono venduti, ceduti a terzi né utilizzati per finalità pubblicitarie o di profilazione.
              Se utilizzi l&apos;Assistente AI opzionale, i messaggi inviati e il contesto scolastico necessario a eseguire la richiesta
              vengono elaborati unicamente per fornire la risposta o aggiornare il tuo orario.
            </p>
          </section>

          <section className="space-y-2 text-sm text-on-surface-variant leading-relaxed">
            <h2 className="font-display font-bold text-base text-on-surface">
              4. Controllo dell&apos;account e contatti
            </h2>
            <p>
              Puoi esportare i tuoi dati in qualsiasi momento dalle Impostazioni e scollegare il tuo account Google
              (se hai impostato un accesso classico con email e password). Per richieste sulla privacy o cancellazione
              dell&apos;account puoi contattare il gestore all&apos;indirizzo{' '}
              <a href="mailto:simoneinver@gmail.com" className="text-primary font-medium hover:underline">
                simoneinver@gmail.com
              </a>.
            </p>
          </section>
        </div>
      </main>
    </div>
  );
}
