/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fontPreload } from './font-preload';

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

export default defineConfig({
  plugins: [react(), securityHeadersMeta(), fontPreload()],
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  // Hybrid / real mode in `npm run dev`: set VITE_PROXY_TARGET (for example https://pmis.example.internal) to forward /api to that server.
  server: { fs: { allow: ['.', '../api/src/reports', '../api/src/messages/link-url.ts', '../api/src/settings/ui-pref-options.ts', '../api/src/ask/plc-draft-ask.rules.ts', '../api/src/registers/quality-capa.rules.ts'] }, port: 5173, proxy: process.env.VITE_PROXY_TARGET ? { '/api': { target: process.env.VITE_PROXY_TARGET, changeOrigin: true } } : undefined, headers: { ...FRAME_HEADERS, 'Content-Security-Policy': DEV_CSP } },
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
