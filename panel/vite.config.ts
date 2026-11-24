import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Dev server runs on 5173; start the agent with PHONEBOX_ALLOWED_ORIGINS=http://localhost:5173
// Two pages: the phone panel (index.html) and the PC settings page (settings.html).
export default defineConfig({
  plugins: [react()],
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
  build: {
    rollupOptions: { input: { main: 'index.html', settings: 'settings.html' } },
  },
});
