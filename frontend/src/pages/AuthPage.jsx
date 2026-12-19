import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import api, { prewarmBackend } from '../api/index.js';
import TextField from '../components/TextField.jsx';
import GoogleSignInButton from '../components/GoogleSignInButton.jsx';
import { resolveGoogleClientId } from '../utils/googleGsi.js';
import { EASE_OUT, SPRING_SOFT, SlidingPill } from '../components/motion.jsx';

export default function AuthPage({ onLogin, onBack }) {
  const [mode, setMode] = useState('login');
  const [form, setForm] = useState({ username: '', email: '', password: '' });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [slow, setSlow] = useState(false);
  const [googleClientId, setGoogleClientId] = useState(
    () => String(import.meta.env.VITE_GOOGLE_CLIENT_ID || '').trim()
  );

  useEffect(() => {
    prewarmBackend();
    resolveGoogleClientId().then(id => {
      if (id) setGoogleClientId(id);
    });
  }, []);

  const update = k => e => setForm(f => ({ ...f, [k]: e.target.value }));

  const handleGoogleToken = async (accessToken) => {
    if (loading) return;
    setError('');
    setLoading(true);
    setSlow(false);
    const slowTimer = setTimeout(() => setSlow(true), 2500);
    try {
      const res = await api.post('/auth/google', { accessToken });
      onLogin(res.data);
    } catch (err) {
      setError(
        err.isUnreachable
          ? 'Il server non risponde. Se non usi l\'app da un po\', potrebbe doversi "svegliare": riprova tra circa un minuto.'
          : err.response?.data?.error || 'Errore durante l\'accesso con Google'
      );
    } finally {
      clearTimeout(slowTimer);
      setLoading(false);
      setSlow(false);
    }
  };

  const submit = async (e) => {
    e?.preventDefault();
    if (loading) return;
    setError('');
    setLoading(true);
    setSlow(false);
    const slowTimer = setTimeout(() => setSlow(true), 2500);
    try {
      const endpoint = mode === 'login' ? '/auth/login' : '/auth/register';
      const payload = mode === 'login'
        ? { email: form.email, password: form.password }
        : { username: form.username, email: form.email, password: form.password };
      const res = await api.post(endpoint, payload);
      onLogin(res.data);
    } catch (err) {
      setError(
        err.isUnreachable
          ? 'Il server non risponde. Se non usi l\'app da un po\', potrebbe doversi "svegliare": riprova tra circa un minuto.'
          : err.response?.data?.error || 'Errore di rete'
      );
    } finally {
      clearTimeout(slowTimer);
      setLoading(false);
      setSlow(false);
    }
  };

  return (
    <div className="min-h-screen bg-surface text-on-surface flex items-center justify-center p-4 sm:p-6">
      <motion.div
        initial={{ opacity: 0, y: 18, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={SPRING_SOFT}
        className="w-full max-w-md rounded-3xl bg-surface-container-lowest border border-outline-variant p-6 sm:p-8 shadow-sm"
      >
        <div className="flex items-start justify-between gap-3 mb-6">
          <div>
            <div className="w-11 h-11 rounded-xl bg-primary text-on-primary flex items-center justify-center mb-4">
              <span className="icon text-[22px]">school</span>
            </div>
            <div className="font-mono text-[11px] font-bold tracking-[0.12em] text-primary mb-1">
              ORARIO SCOLASTICO
            </div>
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={mode}
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.16, ease: EASE_OUT }}
              >
                <h1 className="font-display font-bold text-2xl sm:text-[28px] leading-tight text-on-surface">
                  {mode === 'login' ? 'Accedi al tuo orario' : 'Crea il tuo account'}
                </h1>
                <p className="text-sm text-on-surface-variant mt-1">
                  {mode === 'login' ? 'Bentornato, riprendi da dove avevi lasciato.' : 'Bastano trenta secondi per iniziare.'}
                </p>
              </motion.div>
            </AnimatePresence>
          </div>
        </div>

        {/* Segmented Control Accedi / Registrati */}
        <div className="grid grid-cols-2 gap-1 p-1 rounded-full bg-surface-container mb-5">
          {[
            { id: 'login', label: 'Accedi' },
            { id: 'register', label: 'Registrati' },
          ].map(opt => (
            <button
              key={opt.id}
              type="button"
              onClick={() => { setMode(opt.id); setError(''); }}
              className={`relative min-h-[40px] rounded-full text-sm font-semibold transition-colors whitespace-nowrap ${
                mode === opt.id ? 'text-primary' : 'text-on-surface-variant hover:text-on-surface'
              }`}
            >
              {mode === opt.id && (
                <SlidingPill
                  layoutId="auth-mode-pill"
                  className="absolute inset-0 rounded-full bg-surface-container-lowest shadow-xs"
                />
              )}
              <span className="relative z-10">{opt.label}</span>
            </button>
          ))}
        </div>

        <AnimatePresence initial={false}>
          {error && (
            <motion.div
              key="auth-error"
              initial={{ opacity: 0, y: -6, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -4, scale: 0.98 }}
              transition={{ duration: 0.18, ease: EASE_OUT }}
              className="rounded-xl bg-error-container text-on-error-container px-3.5 py-3 mb-4 text-sm leading-snug"
            >
              {error}
            </motion.div>
          )}
        </AnimatePresence>

        <GoogleSignInButton
          label={mode === 'login' ? 'Accedi con Google' : 'Registrati con Google'}
          clientId={googleClientId}
          disabled={loading}
          onToken={handleGoogleToken}
          onError={(msg) => setError(msg)}
        />

        <div className="flex items-center gap-3 my-4">
          <div className="h-px flex-1 bg-outline-variant/70" />
          <span className="font-mono text-[11px] uppercase tracking-[0.08em] text-on-surface-variant">
            oppure con email
          </span>
          <div className="h-px flex-1 bg-outline-variant/70" />
        </div>

        <form onSubmit={submit} className="flex flex-col gap-4">
          <AnimatePresence initial={false}>
            {mode === 'register' && (
              <motion.div
                key="username-field"
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.2, ease: EASE_OUT }}
                style={{ overflow: 'hidden' }}
              >
                <div className="pt-2">
                  <TextField
                    label="Username"
                    placeholder="username"
                    value={form.username}
                    onChange={update('username')}
                    autoComplete="username"
                  />
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          <TextField
            label="Email"
            type="email"
            placeholder="nome@email.it"
            value={form.email}
            onChange={update('email')}
            autoComplete="email"
          />

          <TextField
            label="Password"
            type="password"
            placeholder="••••••••"
            value={form.password}
            onChange={update('password')}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
          />

          <button
            type="submit"
            disabled={loading}
            className="btn-primary w-full min-h-[48px] text-[15px] mt-1"
          >
            {loading ? 'Attendi...' : mode === 'login' ? 'Accedi' : 'Registrati'}
          </button>
        </form>

        {loading && slow && (
          <p className="text-xs text-on-surface-variant text-center mt-3 leading-relaxed">
            Il server si sta svegliando, quasi pronto...
          </p>
        )}

        {onBack && (
          <div className="mt-5 pt-4 border-t border-outline-variant/60 flex justify-center">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 text-xs font-mono font-semibold tracking-wider text-on-surface-variant hover:text-primary py-2 px-3 rounded-full transition-colors"
            >
              <span className="icon text-[16px]">arrow_back</span>
              Torna alla home
            </button>
          </div>
        )}
      </motion.div>
    </div>
  );
}