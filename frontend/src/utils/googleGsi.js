import api from '../api/index.js';

let gsiLoadPromise = null;
let cachedServerClientId = null;

export function loadGoogleGsi() {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Google Sign-In disponibile solo nel browser'));
  }
  if (window.google?.accounts?.oauth2) {
    return Promise.resolve(window.google);
  }
  if (gsiLoadPromise) return gsiLoadPromise;

  gsiLoadPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector('script[data-google-gsi="1"]');
    if (existing) {
      existing.addEventListener('load', () => resolve(window.google), { once: true });
      existing.addEventListener('error', () => {
        gsiLoadPromise = null;
        reject(new Error('Impossibile caricare Google Sign-In. Controlla la connessione.'));
      }, { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.dataset.googleGsi = '1';
    script.onload = () => {
      if (window.google?.accounts?.oauth2) {
        resolve(window.google);
      } else {
        gsiLoadPromise = null;
        reject(new Error('Libreria Google non inizializzata correttamente.'));
      }
    };
    script.onerror = () => {
      gsiLoadPromise = null;
      reject(new Error('Impossibile caricare i servizi Google.'));
    };
    document.head.appendChild(script);
  });

  return gsiLoadPromise;
}

export async function resolveGoogleClientId() {
  const buildId = String(import.meta.env.VITE_GOOGLE_CLIENT_ID || '').trim();
  if (buildId) return buildId;
  if (cachedServerClientId !== null) return cachedServerClientId;
  try {
    const res = await api.get('/auth/config');
    const serverId = String(res.data?.googleClientId || '').trim();
    cachedServerClientId = serverId;
    return serverId;
  } catch {
    return '';
  }
}

export async function requestGoogleAccessToken(explicitClientId = '') {
  const clientId = String(explicitClientId || (await resolveGoogleClientId()) || '').trim();
  if (!clientId) {
    throw new Error(
      'Accesso con Google non ancora configurato: aggiungi GOOGLE_CLIENT_ID nelle impostazioni del server.'
    );
  }

  const google = await loadGoogleGsi();

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn, val) => {
      if (settled) return;
      settled = true;
      fn(val);
    };

    try {
      const tokenClient = google.accounts.oauth2.initTokenClient({
        client_id: clientId,
        scope: 'openid email profile',
        prompt: 'select_account',
        callback: (resp) => {
          if (resp?.error) {
            finish(reject, new Error('Accesso Google annullato o non autorizzato.'));
            return;
          }
          if (!resp?.access_token) {
            finish(reject, new Error('Google non ha restituito un token valido.'));
            return;
          }
          finish(resolve, resp.access_token);
        },
        error_callback: (err) => {
          if (err?.type === 'popup_closed') {
            finish(reject, new Error('Finestra Google chiusa prima di completare l\'accesso.'));
            return;
          }
          if (err?.type === 'popup_failed_to_open') {
            finish(reject, new Error('Popup Google bloccato dal browser. Consenti i popup e riprova.'));
            return;
          }
          finish(reject, new Error('Errore nella finestra di accesso Google.'));
        },
      });
      tokenClient.requestAccessToken({ prompt: 'select_account' });
    } catch {
      finish(reject, new Error('Impossibile avviare il popup Google.'));
    }
  });
}
