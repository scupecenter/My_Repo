/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { readFileSync } from 'node:fs';

// Security headers for the web app (ZAP passive-scan findings: missing CSP, X-Frame-Options and
// X-Content-Type-Options on / and /login). The API already sends X-Frame-Options + nosniff on its
// own responses (apps/api/src/common/request-id.ts); these cover the web pages and assets.
//
// Two policies, one source of truth:
// - PROD: byte-equal to the production nginx policy (CSP_POLICY in tools/install/install-ubuntu.sh).
//   A CSP delivered in a meta tag is enforced IN ADDITION to the header CSP (the intersection
//   applies), so a stricter meta would break what the server allows: the app uses style
//   attributes (needs style-src 'unsafe-inline'), blob: images, PDF-frame previews and video
//   (needs img-src, frame-src and media-src blob:). No web workers exist, so worker-src is 'self' only
//   (audit 2026-12-08: drop the unused blob: allowance). Deployments with a cross-origin API base must extend connect-src with
//   that origin. frame-ancestors and report-uri are ignored in a meta policy by spec; they are
//   kept so the string stays byte-equal to the header's.
// - DEV: the dev server needs 'unsafe-inline' (script + style) for Vite's own injected preamble
//   and HMR style injection, and ws:/wss: for the HMR websocket. Nothing else is relaxed.
// X-Frame-Options DENY and nosniff are identical in both (they match the API's values).
const PROD_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "style-src-elem 'self'",
  "style-src-attr 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self'",
  "frame-src 'self' blob:",
  "media-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "report-uri /api/v1/csp-report",
].join('; ');
const DEV_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self' ws: wss:",
  "frame-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');
const FRAME_HEADERS = { 'X-Frame-Options': 'DENY', 'X-Content-Type-Options': 'nosniff' };

/** Build-only: the strict CSP travels inside the built index.html, so it also applies when the
 *  built app is served by a static host that does not add headers. Not injected in dev (the dev
 *  server sends its own DEV policy as a header instead). frame-ancestors is header-only by spec,
 *  so it has no effect here; the header + X-Frame-Options carry it. */
function securityHeadersMeta(): Plugin {
  return {
    name: 'security-headers-meta',
    apply: 'build',
    transformIndexHtml(html: string): string {
      return html.replace(
        '</head>',
        `    <meta http-equiv="Content-Security-Policy" content="${PROD_CSP}" />\n  </head>`,
      );
    },
  };
}


/** SKILLS-FIX-20261218-18 (LCP): the language core. en.json/ar.json are ~1MB each and the saved
 *  catalogue used to block first paint (main awaited it after the entry chunk executed, so the two
 *  downloads serialised). This plugin extracts, at build/dev/test time from the same catalogue
 *  files (single source, no copied strings in the repo), only the namespaces the signed-out and
 *  session-gate screens paint with, and serves them as `virtual:i18n-core` inside the entry chunk.
 *  The full catalogue stays a lazy chunk, loaded after first paint / on entering the signed-in
 *  area (src/i18n/index.ts). */
const I18N_CORE_NAMESPACES = ['login', 'auth', 'common', 'twoFactor', 'forgot', 'reset', 'invite', 'pending', 'employeeId', 'portal', 'toast', 'stepUp', 'changePreview', 'states', 'postLogin'];
const I18N_CORE_KEYS = ['systemFooter.nav', 'systemFooter.version', 'errors.generic'];
function i18nCore(): Plugin {
  const files = { en: path.resolve(__dirname, 'src/i18n/en.json'), ar: path.resolve(__dirname, 'src/i18n/ar.json') };
  const extract = (file: string): Record<string, unknown> => {
    const catalogue = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    const core: Record<string, unknown> = {};
    for (const ns of I18N_CORE_NAMESPACES) if (catalogue[ns] !== undefined) core[ns] = catalogue[ns];
    for (const key of I18N_CORE_KEYS) {
      const parts = key.split('.');
      let src: unknown = catalogue; let dst: Record<string, unknown> = core;
      for (const part of parts.slice(0, -1)) {
        src = (src as Record<string, unknown> | undefined)?.[part];
        dst = (dst[part] ??= {}) as Record<string, unknown>;
      }
      const leaf = parts[parts.length - 1]!;
      const value = (src as Record<string, unknown> | undefined)?.[leaf];
      if (value !== undefined) dst[leaf] = value;
    }
    return core;
  };
  return {
    name: 'i18n-core',
    resolveId(id: string) { return id === 'virtual:i18n-core' ? '\0virtual:i18n-core' : undefined; },
    load(id: string) {
      if (id !== '\0virtual:i18n-core') return undefined;
      this.addWatchFile(files.en); this.addWatchFile(files.ar);
      return `export const coreEn = ${JSON.stringify(extract(files.en))};\nexport const coreAr = ${JSON.stringify(extract(files.ar))};`;
    },
  };
}

export default defineConfig({
  plugins: [react(), securityHeadersMeta(), i18nCore()],
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  build: {
    rollupOptions: {
      output: {
        // ARC-20: the catalogue source is per-area files (src/i18n/<lang>/<area>.json,
        // 566 areas per language), but shipping each area as its own lazy chunk made
        // every signed-in page load fire 566 chunk requests before the full catalogue
        // landed (e2e shards timed out waiting for screens). Bundle the areas of one
        // language into ONE lazy chunk: same area source, same loader, one request.
        manualChunks(id: string) {
          if (id.includes('/src/i18n/ar/')) return 'i18n-ar';
          if (id.includes('/src/i18n/en/')) return 'i18n-en';
          return undefined;
        },
      },
    },
  },
  // Hybrid / real mode in `npm run dev`: set VITE_PROXY_TARGET (for example https://pmis.example.internal) to forward /api to that server.
  server: { fs: { allow: ['.', '../api/src/reports', '../api/src/messages/link-url.ts', '../api/src/platform/ui-pref-options.ts', '../api/src/ask/plc-draft-ask.rules.ts', '../api/src/registers/quality-capa.rules.ts'] }, port: 5173, proxy: process.env.VITE_PROXY_TARGET ? { '/api': { target: process.env.VITE_PROXY_TARGET, changeOrigin: true } } : undefined, headers: { ...FRAME_HEADERS, 'Content-Security-Policy': DEV_CSP } },
  preview: { headers: { ...FRAME_HEADERS, 'Content-Security-Policy': PROD_CSP } },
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
