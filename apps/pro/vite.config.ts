import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
// @ts-expect-error: the app's tsconfig has no Node types; this config only runs in Node.
import { execSync } from 'node:child_process';

// Which build a tester's feedback came from: the commit and when it was built.
const sha = (() => { try { return execSync('git rev-parse --short HEAD').toString().trim(); } catch { return 'nogit'; } })();

// Dev: the fake API runs under wrangler on 8787 (npm run dev:api); Vite proxies /api to it.
export default defineConfig({
  plugins: [preact()],
  define: { __TT_BUILD__: JSON.stringify(`${sha} ${new Date().toISOString().slice(0, 16)}`) },
  // Shared across front ends: assets/photos is served at /photos.
  publicDir: '../../assets',
  server: { port: 5174, proxy: { '/api': 'http://127.0.0.1:8787' } },
});
