import React from 'react';
import ReactDOM from 'react-dom/client';
import { MotionConfig } from 'framer-motion';
import App from './App.jsx';
import ShareView from './pages/ShareView.jsx';
import PrivacyPage from './pages/PrivacyPage.jsx';
import { SnackbarProvider } from './components/SnackbarProvider.jsx';
import { ConfirmProvider } from './components/ConfirmProvider.jsx';
import './index.css';

// Registra service worker
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

// Routing URL senza React Router
const pathname = window.location.pathname;
const shareMatch = pathname.match(/^\/share\/([a-f0-9]+)$/);
const isPrivacyRoute = /^\/privacy(?:-policy)?\/?$/i.test(pathname);

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <MotionConfig reducedMotion="user">
      {shareMatch ? (
        <ShareView token={shareMatch[1]} />
      ) : isPrivacyRoute ? (
        <PrivacyPage />
      ) : (
        <SnackbarProvider>
          <ConfirmProvider>
            <App />
          </ConfirmProvider>
        </SnackbarProvider>
      )}
    </MotionConfig>
  </React.StrictMode>
);