import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Os ecrãs (React) são compilados para ./dist, que o Worker serve depois do login.
export default defineConfig({
  root: 'web',
  plugins: [react()],
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    sourcemap: false,
  },
  server: {
    // npm run dev:ui: ecrãs com recarga automática; a API vem do wrangler dev (porta 8787)
    proxy: { '/api': 'http://127.0.0.1:8787' },
  },
});
