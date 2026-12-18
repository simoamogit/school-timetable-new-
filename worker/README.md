# Migrazione backend su Cloudflare Workers (Supabase + Netlify)

Questa cartella contiene il nuovo backend nativo per **Cloudflare Workers** (basato su **Hono** + **Web Crypto** + **Hyperdrive/PostgreSQL**), pronto per sostituire Render senza cold start.

## Perché questa versione non si blocca sul piano gratuito
- **Avvio in pochi millisecondi**: niente più attese da 30–60 secondi come su Render free.
- **Autenticazione compatibile al 100% con i limiti Free (10ms CPU)**:
  - I JWT HS256 sono firmati/verificati con Web Crypto API (compatibili con i vecchi token se imposti lo stesso `JWT_SECRET`).
  - Le nuove password usano **PBKDF2** via Web Crypto (~0ms CPU).
  - Gli account esistenti con hash `bcrypt` vengono **aggiornati automaticamente a PBKDF2** al primo login (e con "Continua con Google" l'accesso è già istantaneo).
- **Assistente AI veloce**: usa `gemini-3.5-flash-lite` come modello principale (senza ragionamento pesante) e `gemini-helium` come riserva con ragionamento al minimo (`MINIMAL`), con streaming SSE e heartbeat `: ping`.
- **Nessuna duplicazione della logica**: riutilizza direttamente `backend/utils/timetableData.js`, `aiTools.js`, `aiResilience.js`, `aiStream.js` e `gradeMath.js`.

## Passi per il deploy (5 minuti)

1. Entra nella cartella `worker` e installa le dipendenze:
   ```bash
   cd worker
   npm install
   npx wrangler login
   ```

2. **(Consigliato, gratis fino a 100k query/giorno)** Crea Hyperdrive puntando al **Transaction Pooler URI** di Supabase (porta `6543`):
   ```bash
   npx wrangler hyperdrive create school-db --connection-string="postgresql://postgres.TUO_PROGETTO:PASSWORD@aws-0-eu-central-1.pooler.supabase.com:6543/postgres"
   ```
   Copia l'`id` restituito e decommenta la sezione `[[hyperdrive]]` in `worker/wrangler.toml`.

3. Imposta `ALLOWED_ORIGINS` (e opzionalmente `GOOGLE_CLIENT_ID`) in `worker/wrangler.toml`, usando l'URL esatto del tuo sito Netlify (senza `/` finale).

4. Carica i segreti sul Worker:
   ```bash
   npx wrangler secret put JWT_SECRET
   npx wrangler secret put GEMINI_API_KEY
   # Solo se NON usi Hyperdrive:
   # npx wrangler secret put DATABASE_URL
   ```
   *(Suggerimento: riusa lo stesso `JWT_SECRET` di Render così nessuno viene disconnesso.)*

5. Pubblica il Worker:
   ```bash
   npm run deploy
   ```
   Wrangler ti restituirà un URL del tipo `https://school-timetable-api.<tuo-subdomain>.workers.dev`.

6. Verifica subito:
   ```bash
   curl https://school-timetable-api.<tuo-subdomain>.workers.dev/api/health
   ```

7. Su **Netlify**: vai in **Site configuration → Environment variables**, aggiorna `VITE_API_URL` con il nuovo URL del Worker (senza `/api` finale) e fai **Trigger deploy**.

8. Quando tutto funziona: puoi spegnere il servizio su Render e rimuovere `.github/workflows/keep-alive-workflow.yml`!
