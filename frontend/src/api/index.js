// frontend/src/api/index.js
import axios from 'axios';
import { clearTimetableCache } from '../utils/cache.js';

// In produzione usa la variabile d'ambiente, in dev usa il proxy di Vite
export const API_BASE_URL = import.meta.env.VITE_API_URL
  ? `${import.meta.env.VITE_API_URL}/api`
  : '/api';
const BASE_URL = API_BASE_URL;

const api = axios.create({
  baseURL: BASE_URL,
  timeout: 35000,
});

api.interceptors.request.use(config => {
  const token = localStorage.getItem('token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  if ((config.method || 'get').toLowerCase() === 'get') {
    config.params = { ...(config.params || {}), _t: Date.now() };
  }
  return config;
});

api.interceptors.response.use(
  res => res,
  err => {
    if (err.response?.status === 401 && localStorage.getItem('token')) {
      localStorage.removeItem('token');
      clearTimetableCache();
      window.location.reload();
    }
    if (!err.response) {
      err.isUnreachable = true;
    }
    return Promise.reject(err);
  }
);

let lastPrewarmAt = 0;

/**
 * Sveglia silenziosamente il backend (es. Render free tier in sleep) mentre
 * l'utente legge la landing o inserisce le credenziali, riducendo l'attesa al login.
 */
export function prewarmBackend() {
  const now = Date.now();
  if (now - lastPrewarmAt < 45000) return;
  lastPrewarmAt = now;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  api.get('/health', { timeout: 45000 }).catch(() => {});
}

export default api;