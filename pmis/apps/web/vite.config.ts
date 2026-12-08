/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { readFileSync } from 'node:fs';

/** The contract version (info.version of contracts/openapi.yaml): the system version a settings bundle file is stamped with. */
const contractVersion = /^ {2}version:\s*([0-9.]+)\s*$/m.exec(readFileSync(path.resolve(__dirname, '../../contracts/openapi.yaml'), 'utf8').slice(0, 400))?.[1] ?? 'unknown';

export default defineConfig({
  plugins: [react()],
  define: { __CONTRACT_VERSION__: JSON.stringify(contractVersion) },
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
