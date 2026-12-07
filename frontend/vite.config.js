import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: {
    'process.env': {},
  },
  // In sviluppo le chiamate a /api vengono girate al backend locale (porta 3001),
  // così non servono CORS né variabili d'ambiente lato frontend.
  server: {
    host: '0.0.0.0',
    port: 3000,
    allowedHosts: true,
    proxy: {
      '/api': 'http://localhost:3001',
    },
  },
});
