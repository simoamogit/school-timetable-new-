# Specifica Completa Design System e Restyling UI — App "Orario Scolastico"

Applica questo nuovo design system a tutto il progetto esistente, mantenendo intatte la logica di business, lo state management, il routing e la struttura delle cartelle che già conosci. L'obiettivo è aggiornare l'interfaccia grafica, i token di colore, la tipografia e la gerarchia dei componenti su tutte le schermate (sia Mobile che Desktop).

---

## 1. Design System & Configurazione Tailwind

Aggiorna la configurazione di Tailwind (`tailwind.config`) e i fogli di stile globali con i seguenti token esatti. Il tema utilizza una palette ispirata a **Material 3** su base lilla/viola con contrasti elevati e badge semantici dedicati.

### Font Family (Google Fonts)
Importa:
- `Hanken Grotesk` (pesi: `600`, `700`) → usato per `display` e `headline`
- `Outfit` (pesi: `400`, `500`, `600`) → usato per `title`, `body` e `label`
- `Geist Mono` (pesi: `400`, `600`, `700`) → usato per `mono` (orari, contatori, etichette tecniche)
- `Material Symbols Outlined` (variable font, con `FILL` 0 per icone inattive e `FILL` 1 per icone attive nella navigazione)

### Scala Tipografica (`fontSize`)
- `display-lg`: `48px` (line-height `54px`, tracking `-0.75px`, weight `700`)
- `display-lg-mobile`: `32px` (line-height `38px`, tracking `-0.5px`, weight `700`)
- `headline-lg`: `34px` (line-height `40px`, tracking `-0.5px`, weight `600`)
- `headline-lg-mobile`: `24px` (line-height `30px`, tracking `-0.25px`, weight `600`)
- `headline-md`: `22px` (line-height `28px`, tracking `-0.2px`, weight `600`)
- `title-lg`: `18px` (line-height `24px`, tracking `0px`, weight `600`)
- `title-md`: `15px` (line-height `22px`, tracking `0px`, weight `600`)
- `body-lg`: `16px` (line-height `24px`, tracking `0px`, weight `400`)
- `body-md`: `14px` (line-height `20px`, tracking `0px`, weight `400`)
- `body-sm`: `12px` (line-height `18px`, tracking `0px`, weight `400`)
- `label-lg`: `14px` (line-height `20px`, tracking `0.1px`, weight `600`)
- `label-md`: `12px` (line-height `16px`, tracking `0.2px`, weight `500`)
- `mono-lg`: `20px` (line-height `24px`, tracking `0px`, weight `700`)
- `mono-md`: `12px` (line-height `16px`, tracking `0.4px`, weight `600`)
- `mono-sm`: `10px` (line-height `14px`, tracking `0.8px`, weight `600`)

> **Regola numeri:** Applica sempre `tabular-nums` (`font-variant-numeric: tabular-nums`) a tutti gli orari, countdown, conteggi ore e statistiche.

### Palette Colori (`colors`)
Supporta `darkMode: 'class'` mappando ogni componente sia in Light Mode che in Dark Mode:

```js
colors: {
  // Semantici (stati lezione / zaini)
  'accent': '#059669',
  'warning-container': '#FEF3C7',      // Supplenze
  'on-warning-container': '#78350F',
  'success-container': '#D1FAE5',      // Materiale pronto / Materia verificata
  'on-success-container': '#065F46',
  'free-container': '#CCFBF1',         // Ora libera
  'on-free-container': '#115E59',

  // Light Mode
  'light-primary': '#6200A9',
  'light-on-primary': '#FFFFFF',
  'light-primary-container': '#7E22CE',
  'light-on-primary-container': '#E4C5FF',
  'light-secondary': '#734D98',
  'light-on-secondary': '#FFFFFF',
  'light-secondary-container': '#D4AAFD',
  'light-on-secondary-container': '#5E3983',
  'light-tertiary': '#004C33',
  'light-on-tertiary': '#FFFFFF',
  'light-tertiary-container': '#006646',
  'light-on-tertiary-container': '#72E5B2',
  'light-error': '#BA1A1A',
  'light-on-error': '#FFFFFF',
  'light-error-container': '#FFDAD6',
  'light-on-error-container': '#93000A',
  'light-background': '#FFF7FE',
  'light-on-background': '#1F1A23',
  'light-surface': '#FFF7FE',
  'light-surface-dim': '#E1D7E4',
  'light-surface-bright': '#FFF7FE',
  'light-surface-container-lowest': '#FFFFFF',
  'light-surface-container-low': '#FBF0FE',
  'light-surface-container': '#F5EAF8',
  'light-surface-container-high': '#EFE5F3',
  'light-surface-container-highest': '#EADFED',
  'light-on-surface': '#1F1A23',
  'light-surface-variant': '#ECDEF3',
  'light-on-surface-variant': '#4C4354',
  'light-outline': '#7E7385',
  'light-outline-variant': '#CFC2D6',
  'light-inverse-surface': '#342E38',
  'light-inverse-on-surface': '#F8EDFB',
  'light-inverse-primary': '#DDB8FF',

  // Dark Mode
  'dark-primary': '#DDB8FF',
  'dark-on-primary': '#490080',
  'dark-primary-container': '#7E22CE',
  'dark-on-primary-container': '#E4C5FF',
  'dark-secondary': '#DDB8FF',
  'dark-on-secondary': '#421D66',
  'dark-secondary-container': '#5C3781',
  'dark-on-secondary-container': '#D1A7FA',
  'dark-tertiary': '#68DBA9',
  'dark-on-tertiary': '#003825',
  'dark-tertiary-container': '#006646',
  'dark-on-tertiary-container': '#72E5B2',
  'dark-error': '#FFB4AB',
  'dark-on-error': '#690005',
  'dark-error-container': '#93000A',
  'dark-on-error-container': '#FFDAD6',
  'dark-background': '#16111B',
  'dark-on-background': '#EADFED',
  'dark-surface': '#16111B',
  'dark-surface-dim': '#16111B',
  'dark-surface-bright': '#3D3741',
  'dark-surface-container-lowest': '#110C15',
  'dark-surface-container-low': '#1F1A23',
  'dark-surface-container': '#231E27',
  'dark-surface-container-high': '#2E2832',
  'dark-surface-container-highest': '#39323D',
  'dark-on-surface': '#EADFED',
  'dark-surface-variant': '#4C4354',
  'dark-on-surface-variant': '#CFC2D6',
  'dark-outline': '#988D9F',
  'dark-outline-variant': '#4C4354',
  'dark-inverse-surface': '#EADFED',
  'dark-inverse-on-surface': '#342E38',
  'dark-inverse-primary': '#832AD3',
}
```

### Border Radius & Transizioni
- `borderRadius`: `xs: 4px`, `sm: 8px`, `md: 12px`, `lg: 16px`, `xl: 24px`, `full: 9999px`.
- `transitionDuration`: `state-change: 120ms` (`ease-out`), `surface-enter: 220ms` (`cubic-bezier(0.2, 0, 0, 1)`), `surface-exit: 150ms` (`cubic-bezier(0.3, 0, 1, 1)`).

---

## 2. Shell Applicativa e Navigazione (Mobile vs Desktop)

### App Shell Autenticata (4 sezioni principali: *Oggi*, *Orario*, *Zaino*, *Statistiche*)
- **Desktop (`lg` e superiori):**
  - Header sticky (`h-16`, `max-w-7xl mx-auto px-6`, bordo inferiore `outline-variant`).
  - **Sinistra:** Logo icona (`w-8 h-8 rounded-sm bg-light-primary text-light-on-primary` con icona `menu_book`) + testo `ORARIO SCOLASTICO` (`font-mono text-mono-md`) + Navigation bar orizzontale con 4 tab a pillola (`rounded-full px-3.5 py-1.5`). La tab attiva usa `bg-light-secondary-container text-light-on-secondary-container` (con dark variant) e icona `FILL: 1`.
  - **Destra:** Pulsante `Condividi` (`rounded-sm bg-light-surface-container-lowest border`), pulsante icona `Impostazioni` (`settings`), e avatar circolare utente (`w-9 h-9 rounded-full bg-light-secondary-container` con iniziale).
- **Mobile (`< lg`):**
  - Header sticky compatto (`h-14`, `max-w-xl mx-auto px-4`) con icona `menu_book`, scritta `ORARIO`, pulsante `settings` e avatar circolare (`w-8 h-8`).
  - **Bottom Navigation Bar** fissa in basso (`fixed bottom-0 inset-x-0 h-16`, griglia 4 colonne con icona `20px` sopra e label `12px` sotto; tab attiva colorata in `primary` con icona `FILL: 1`). Aggiungi `pb-24` al `<main>` per evitare sovrapposizioni.

---

## 3. Specifiche Dettagliate per Singola Vista

### Vista 1: Landing Page (Utenti non autenticati)
- **Header:** Sticky bar con brand `ORARIO SCOLASTICO` a sinistra e CTA pillola `Inizia ora` (`bg-light-primary text-light-on-primary rounded-full`) a destra.
- **Hero Section:**
  - Su Desktop: Griglia 12 colonne (`lg:col-span-6` testo a sinistra, `lg:col-span-6` card preview interattiva a destra).
  - Eyebrow `ORARIO SCOLASTICO · LICEO E SUPERIORI` (`font-mono text-mono-sm text-light-primary`), titolo `display-lg` (*"La tua settimana scolastica, finalmente chiara."*), sottotitolo `body-lg`, due bottoni (`Crea il tuo orario` primario `rounded-sm` + `Vedi un esempio` secondario con bordo), e badge `100% GRATUITO · SINCRONIZZATO SU TUTTI I DISPOSITIVI`.
  - **Card Preview (destra):** Card `rounded-lg bg-light-surface-container-lowest border p-5` con intestazione giorno corrente e pillola `2ª ORA · 09:00–10:00`, seguita da 3 slot di esempio che mostrano i badge semantici:
    1. Lezione regolare con chip materiale (`bg-success-container text-on-success-container` + check `"Calcolatrice"`).
    2. Supplenza (`bg-warning-container text-on-warning-container`, materia originale barrata `line-through` e nome supplente in evidenza).
    3. Ora libera (`bg-free-container text-on-free-container` con etichetta `ORA LIBERA`).
- **Griglia Feature (3 colonne su Desktop, 1 su Mobile):** 3 card (`rounded-md border p-5`) con icona in riquadro `w-9 h-9 rounded-sm bg-light-secondary-container`: *Ore, supplenze e ore libere* (`calendar_month`), *Zaino sempre pronto* (`backpack`), *Condivisione istantanea* (`share`).
- **Footer:** Testo minimale `Orario Scolastico — Fatto per gli studenti`.

---

### Vista 2: Login e Registrazione (Auth)
- **Layout:** Centrato verticalmente e orizzontalmente (`max-w-md w-full mx-auto`), header minimale con link `Torna alla home`.
- **Card Principale:** `rounded-lg bg-light-surface-container-lowest border p-6 sm:p-7` con badge icona `school` (`w-10 h-10 rounded-md bg-light-primary`), titolo `Accedi al tuo orario` e sottotitolo.
- **Segmented Control (Tabs):** Switcher pillola `rounded-full bg-light-surface-container-highest p-1` per alternare tra `Accedi` e `Registrati`.
- **Form:** Campi `Email` e `Password` con bordo `outline-variant` e focus ring `primary`, link `Password dimenticata?`, bottone primario full-width `Accedi` (`rounded-sm py-2.5`), divisore orizzontale `OPPURE` (`font-mono text-mono-sm`), e bottone secondario full-width `Continua con Google` con icona SVG Google multicolor.

---

### Vista 3: Configurazione Iniziale Orario (Onboarding / Setup)
- **Layout:** Container stretto (`max-w-2xl mx-auto`), titolo `Configura il tuo orario` e sottotitolo esplicativo.
- **Card Configurazione (`rounded-lg bg-light-surface-container-lowest border p-5 sm:p-6`):**
  1. **Selettore Giorni di Scuola:** Toggle chip (`Lun`, `Mar`, `Mer`, `Gio`, `Ven`, `Sab`). I giorni selezionati usano `bg-light-primary text-light-on-primary`, quelli deselezionati `bg-light-surface-container-low border`.
  2. **Numero Massimo di Ore al Giorno:** Stepper con bottoni `-` e `+` (`w-10 h-10 rounded-sm bg-light-surface-container`) e valore centrale grande (`font-mono text-mono-lg tabular-nums`, es. `6`).
  3. **Scansione Oraria (Fasce):** Lista di slot orari configurabili (`1ª ora`, `2ª ora`, ecc.) con input orario inizio/fine e pulsante rimuovi (`close`), più bottone `Aggiungi fascia oraria` con icona `add`.
  4. **Inserimento Intervallo:** Bottone pillola/dashed (`border-dashed`) per aggiungere la pausa/intervallo tra due ore con durata in minuti.
- **Azioni Finali:** Pulsante primario `Salva e vai all'orario` (su mobile fisso o in fondo al form, su desktop allineato in fondo alla card).

---

### Vista 4: Oggi (Day View / Dashboard Giornaliera)
- **Intestazione:** Eyebrow `OGGI · [DATA COMPLETA]` (`font-mono text-mono-sm text-light-primary`), titolo giorno della settimana (`Lunedì`), e bottone pillola `Campanella` (`bg-light-secondary-container text-light-on-secondary-container` con icona `schedule`).
- **Layout:**
  - **Desktop:** Griglia 12 colonne (`lg:col-span-7` Timeline oraria a sinistra; `lg:col-span-5` Sidebar destra con Banner Campanella Live + Checklist Zaino interattiva).
  - **Mobile:** Colonna singola con Banner Campanella in alto, Card compact *Zaino pronto (X/Y oggetti)* con link rapido `Apri` verso la pagina Zaino, e Timeline oraria sotto.
- **Banner Campanella Live:** Card `rounded-lg bg-light-primary-container text-light-on-primary p-4 sm:p-5` che mostra:
  - Ora in corso e fascia oraria (`2ª ORA IN CORSO · 09:00–10:00`) + nome materia (`Matematica`).
  - Countdown in tempo reale (`18:42` in `font-mono text-mono-lg tabular-nums`) con sotto `campanella 10:00`.
  - Progress bar orizzontale (`h-1.5` o `h-2 rounded-full`) che indica l'avanzamento dell'ora.
- **Timeline Oraria:** Ogni riga è una griglia `[44px_1fr]` (mobile) o `[56px_1fr]` (desktop) con numero ora + orario di inizio a sinistra e card lezione a destra:
  - *Lezione standard:* `bg-light-surface-container-lowest border border-light-outline-variant`, titolo materia, orario e pillole materiali (`bg-success-container text-on-success-container`) o note.
  - *Lezione in corso:* Bordo evidenziato `border-2 border-light-primary` + badge `IN CORSO`. Eventuali verifiche/compiti associati appaiono in un box interno `rounded-xs bg-light-error-container text-light-on-error-container` con icona `assignment_late`.
  - *Intervallo:* Riga divisoria con icona `coffee` a sinistra e pillola `rounded-full bg-light-surface-container-low border-dashed` con testo `INTERVALLO · 10:00–10:15` e durata `15 min`.
  - *Supplenza:* Card `bg-warning-container text-on-warning-container` con materia originale barrata (`line-through`), nome docente supplente in evidenza e tag `Supplenza`.
  - *Ora libera:* Card `bg-free-container text-on-free-container` con etichetta `ORA LIBERA` e fascia oraria.

---

### Vista 5: Orario Settimanale (Timetable Page)
- **Intestazione:** Eyebrow `SETTIMANA CORRENTE`, titolo `Orario Settimanale`, e gruppo azioni a destra: bottone secondario `Modifica fasce` (`tune`) e bottone primario `Aggiungi lezione` (`add`).
- **Desktop (`lg`):**
  - Tabella settimanale completa (`rounded-lg bg-light-surface-container-lowest border overflow-hidden`) con colonne: `ORA` (`96px`, centrata) + colonne uguali per ciascun giorno attivo (`Lun`–`Sab`). Il giorno corrente ha l'header evidenziato (`bg-light-secondary-container/40 text-light-primary`).
  - Celle della griglia (`min-h-[84px] p-2.5`):
    - Cella piena: card interna cliccabile con titolo materia, docente/aula e tag eventuali (es. verifica in rosso o materiale in verde).
    - Cella supplenza: stile `warning-container`.
    - Cella ora libera: stile `free-container`.
    - Cella vuota: pulsante `+` discreto al passaggio del mouse per aggiungere una lezione in quello slot.
  - Riga Intervallo: riga trasversale a tutta larghezza (`colspan`) con stile `bg-light-surface-container-low` e label `INTERVALLO`.
- **Mobile (`< lg`):**
  - Selettore giornaliero orizzontale a pillole (`Lun`, `Mar`, `Mer`, `Gio`, `Ven`, `Sab`) subito sotto l'header; giorno attivo in `bg-light-primary text-light-on-primary`.
  - Lista verticale delle ore del giorno selezionato con le stesse card semantiche della vista Desktop + slot vuoti cliccabili con `+ Aggiungi materia`.

---

### Vista 6: Zaino e Materiali (Backpack Page)
- **Intestazione:** Eyebrow `PREPARA LA CARTELLA`, titolo `Zaino` (mobile) / `Zaino e Materiali` (desktop), e segmented switcher pillola `Oggi` / `Domani`.
- **Layout:** Griglia 12 colonne su Desktop (`lg:col-span-7` checklist a sinistra, `lg:col-span-5` form aggiunta materiale a destra); colonna singola su Mobile.
- **Checklist Materiali (`rounded-lg bg-light-surface-container-lowest border p-4 sm:p-5`):**
  - Header card con `ZAINO PER DOMANI · MARTEDÌ` e contatore completamento (`1 / 3` in `font-mono text-mono-md text-light-primary tabular-nums`).
  - Ogni riga è una `<label>` cliccabile con checkbox:
    - *Spuntato:* `bg-success-container text-on-success-container`, testo materiale barrato (`line-through`), badge materia a destra.
    - *Da preparare:* `bg-light-surface-container-low border border-light-outline-variant`, testo normale e badge materia in `on-surface-variant`.
- **Box Aggiungi Materiale Ricorrente:**
  - Titolo sezione `AGGIUNGI MATERIALE RICORRENTE` (`font-mono text-mono-sm`).
  - Input testuale `Cosa devi portare` (placeholder: `"es. Camice, Scarpe di cambio..."`).
  - Chip rapidi cliccabili (`Calcolatrice`, `Camice`, `Scarpe ginnastica`) con icona `+` in `primary` (`rounded-full bg-light-surface-container-low border`).
  - Bottone primario full-width `Aggiungi allo zaino`.

---

### Vista 7: Statistiche (Stats Page)
- **Intestazione:** Titolo `Statistiche` + switcher pillola `Settimana` / `Mese`.
- **Riga Metriche (KPI):** Griglia 2x2 su Mobile, 4 colonne (`lg:grid-cols-4`) su Desktop. Card `rounded-md bg-light-surface-container-lowest border p-4 sm:p-5` con numero grande (`font-mono text-mono-lg text-light-primary tabular-nums`) e descrizione (`body-sm text-light-on-surface-variant`):
  1. `Ore di lezione` (es. `28`)
  2. `Materie attive` (es. `7`)
  3. `Ore libere` (es. `2`)
  4. `Supplenza` (es. `1`)
- **Sezione Inferiore (2 colonne `lg:grid-cols-12` su Desktop, impilate su Mobile):**
  - **Ore per Materia (`lg:col-span-6`):** Card con barre di progresso orizzontali (`h-4 rounded-full bg-light-surface-container-low`). Ogni riga usa una griglia `[nome_materia | barra_colorata | ore_totali]`, alternando i colori del tema (`primary`, `secondary`, `tertiary`, `primary-container`).
  - **Compiti e Verifiche (`lg:col-span-6`):** Card con header `COMPITI E VERIFICHE` e badge pillola contatore verifiche (`bg-light-error-container text-light-on-error-container`, es. `1 VERIFICA`). Lista item con checkbox:
    - *Verifica:* card evidenziata `bg-light-error-container text-light-on-error-container` con sottotitolo `VERIFICA · [Materia] · [Data]`.
    - *Compito:* card standard `bg-light-surface-container-lowest` (o `container-low`) con sottotitolo `COMPITO · [Materia] · [Data]`.

---

### Vista 8: Orario Condiviso (Public Read-Only View)
- **Banner / Header Pubblico:** Header minimale con logo `ORARIO SCOLASTICO`, titolo orario condiviso (es. `Orario 3ª B — Liceo Scientifico`) + badge `SOLA LETTURA` (`bg-light-secondary-container text-light-on-secondary-container`), e CTA primaria `Crea il tuo orario` per invitare i visitatori a registrarsi.
- **Contenuto:** Visualizzazione della griglia settimanale completa su Desktop e lista giornaliera con selettore a pillole su Mobile, identica alla Vista 5 ma **priva di pulsanti di modifica, aggiunta ore o impostazioni**.

---

## 4. Note per l'Implementazione nel Progetto
1. **Unificazione Responsive:** Non duplicare i componenti in file separati `_Mobile` e `_Desktop` se il progetto usa componenti responsive unificati; usa invece i breakpoint Tailwind (`lg:`) per passare fluidamente dalla Bottom Nav + lista giornaliera mobile all'Header Nav + griglia/2-colonne desktop.
2. **Coerenza Dark Mode:** Estendi le classi `dark:` anche ai componenti originariamente progettati solo in Light Mode (es. mobile views e badge semantici `success-container`, `warning-container`, `free-container`, aggiungendo varianti scure adeguate come `dark:bg-emerald-950/60 dark:text-emerald-200`, `dark:bg-amber-950/60 dark:text-amber-200`, `dark:bg-teal-950/60 dark:text-teal-200` per mantenere il contrasto leggibile).
3. **Preservazione Logica:** Mantieni invariati hook, chiamate API/Firebase/Supabase, gestione autenticazione, timer real-time della campanella e persistenza dello zaino già presenti nel codice.