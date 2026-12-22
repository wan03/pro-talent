import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';

// Dev: the fake API runs under wrangler on 8787 (npm run dev:api); Vite proxies /api to it.
export default defineConfig({
  plugins: [preact()],
  // Shared across front ends: assets/photos is served at /photos.
  publicDir: '../../assets',
  server: { port: 5178, proxy: { '/api': 'http://127.0.0.1:8787' } },
});
