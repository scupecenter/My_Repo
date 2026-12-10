/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import fs from 'node:fs';

/**
 * The product version shown in the sidebar footer: the newest entry of the contract history in contracts/openapi.yaml (the `info.version` line is not kept up to date,
 * every change adds a history entry). Read at build time, read only; '' when the file is not in the build.
 */
function productVersion(): string {
  try {
    const text = fs.readFileSync(path.resolve(__dirname, '../../contracts/openapi.yaml'), 'utf8');
    const all = [...text.matchAll(/^ {4}- (\d+)\.(\d+)\.(\d+) \(/gm)].map((m) => [Number(m[1]), Number(m[2]), Number(m[3])] as const);
    if (!all.length) return '';
    const top = all.reduce((a, b) => ((b[0] - a[0] || b[1] - a[1] || b[2] - a[2]) > 0 ? b : a));
    return top.join('.');
  } catch { return ''; }
}

export default defineConfig({
  plugins: [react()],
  define: { __PRODUCT_VERSION__: JSON.stringify(productVersion()) },
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  // Hybrid / real mode in `npm run dev`: set VITE_PROXY_TARGET (for example https://pmis.example.internal) to forward /api to that server.
  server: { port: 5173, proxy: process.env.VITE_PROXY_TARGET ? { '/api': { target: process.env.VITE_PROXY_TARGET, changeOrigin: true } } : undefined },
  test: {
    environment: 'jsdom',
    globals: true,
    // A heavy page (Register) needs ~1.5s just for its first server count on a quiet VM and ~4s under load; the 5000ms default kills the
    // whole test before its waitFors finish ("Test timed out in 5000ms"). Pairs with #2950's asyncUtilTimeout 5000: the waitFor budget
    // is useless if the test budget is the same size. No assertion is touched.
    testTimeout: 30_000,
    env: { VITE_API_BASE_URL: 'http://localhost/api/v1' },
    setupFiles: ['src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
  },
});
