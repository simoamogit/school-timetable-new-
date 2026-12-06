// frontend/src/App.jsx
import { useState, useEffect, useRef } from 'react';
import AuthPage from './pages/AuthPage.jsx';
import SetupPage from './pages/SetupPage.jsx';
import TimetablePage from './pages/TimetablePage.jsx';
import LandingPage from './pages/LandingPage.jsx';
import LoadingIndicator from './components/LoadingIndicator.jsx';
import api, { prewarmBackend } from './api/index.js';
import {
  readTimetableCache,
  writeTimetableCache,
  clearTimetableCache,
  resolveInitialRoute,
} from './utils/cache.js';

// Loading screen — mostrato solo al primissimo accesso senza cache locale
function LoadingScreen({ slow }) {
  return (
    <div style={{
      display: 'flex', flexDirection: 'column', justifyContent: 'center',
      alignItems: 'center', height: '100vh', gap: 28,
      background: 'var(--bg)',
    }}>
      <LoadingIndicator size={64} contained duration={2.6} />

      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
        <div style={{ fontFamily: 'var(--mono)', fontSize: 11, color: 'var(--text3)',
          letterSpacing: '0.15em' }}>
          ORARIO SCOLASTICO
        </div>
        {slow && (
          <div style={{ fontSize: 12, color: 'var(--text3)', textAlign: 'center',
            maxWidth: 240, lineHeight: 1.7 }}>
            Il server si sta svegliando.<br />
            <span style={{ color: 'var(--primary)' }}>Attendi qualche secondo...</span>
          </div>
        )}
      </div>
    </div>
  );
}

export default function App() {
  const bootRef = useRef(null);
  if (!bootRef.current) {
    const token = localStorage.getItem('token');
    const username = localStorage.getItem('username');
    const cachedData = token ? readTimetableCache(username) : null;
    const route = resolveInitialRoute({ token, cachedData });
    bootRef.current = { token, username, cachedData, route };
  }

  const boot = bootRef.current;

  const [page, setPage] = useState(boot.route.page);
  const [user, setUser] = useState(() => (boot.token ? { username: boot.username } : null));
  const [initialTimetable, setInitialTimetable] = useState(() => (
    boot.cachedData ? { data: boot.cachedData, fresh: false } : { data: null, fresh: false }
  ));
  const [theme, setTheme] = useState(
    () => boot.cachedData?.settings?.theme || localStorage.getItem('theme') || 'dark'
  );
  const [slowLoad, setSlowLoad] = useState(false);
  const [isOnline, setIsOnline] = useState(navigator.onLine);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('theme', theme);
  }, [theme]);

  useEffect(() => {
    const on = () => setIsOnline(true);
    const off = () => setIsOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);

  useEffect(() => {
    if (!boot.token) {
      prewarmBackend();
      return;
    }

    // Se abbiamo già la cache locale valida, renderizziamo subito e la
    // sincronizzazione silenziosa avviene dentro TimetablePage senza bloccare la UI.
    if (!boot.route.needsBlockingFetch) return;

    const slowTimer = setTimeout(() => setSlowLoad(true), 2500);

    api.get('/timetable/all')
      .then(res => {
        clearTimeout(slowTimer);
        const { settings } = res.data;
        writeTimetableCache(boot.username, res.data);
        setInitialTimetable({ data: res.data, fresh: true });
        if (settings?.theme) setTheme(settings.theme);
        setPage(settings?.setupComplete ? 'timetable' : 'setup');
      })
      .catch(() => {
        clearTimeout(slowTimer);
        setPage('landing');
      });

    return () => clearTimeout(slowTimer);
  }, [boot]);

  const handleLogin = ({ token, username, setupComplete, timetableData = null }) => {
    localStorage.setItem('token', token);
    localStorage.setItem('username', username);
    setUser({ username });
    if (timetableData) {
      writeTimetableCache(username, timetableData);
      setInitialTimetable({ data: timetableData, fresh: true });
      if (timetableData.settings?.theme) setTheme(timetableData.settings.theme);
    } else {
      clearTimetableCache();
      setInitialTimetable({ data: null, fresh: false });
    }
    setPage(setupComplete ? 'timetable' : 'setup');
  };

  const handleLogout = () => {
    localStorage.removeItem('token');
    localStorage.removeItem('username');
    clearTimetableCache();
    setInitialTimetable({ data: null, fresh: false });
    setUser(null);
    prewarmBackend();
    setPage('landing');
  };

  const handleThemeChange = (t) => {
    setTheme(t);
    api.post('/timetable/settings/theme', { theme: t }).catch(() => {});
  };

  if (page === 'loading') return <LoadingScreen slow={slowLoad} />;
  if (page === 'landing') return <LandingPage onGetStarted={() => setPage('auth')} />;
  if (page === 'auth') return <AuthPage onLogin={handleLogin} onBack={() => setPage('landing')} />;
  if (page === 'setup') {
    return (
      <SetupPage
        onComplete={() => {
          setInitialTimetable({ data: null, fresh: false });
          setPage('timetable');
        }}
      />
    );
  }
  return (
    <TimetablePage
      user={user}
      initialData={initialTimetable.data}
      initialDataFresh={initialTimetable.fresh}
      onLogout={handleLogout}
      theme={theme}
      onThemeChange={handleThemeChange}
      isOnline={isOnline}
    />
  );
}