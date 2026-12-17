import { resetVoiceMock } from '@/mocks/handlers.voice';
import '@testing-library/jest-dom/vitest';
import { afterAll, afterEach, beforeAll } from 'vitest';
import { cleanup, configure } from '@testing-library/react';
import { File as NodeFile } from 'node:buffer';
import { server } from '@/mocks/server';
import { resetDb } from '@/mocks/db';
import { resetAttendanceMock } from '@/mocks/handlers.attendance';
import i18n from '@/i18n';
import ar from '@/i18n/ar.json';
import { withArabicPlurals } from '@/i18n/arPlurals';
import { teardownQueryClients } from '@/test/queryClients';

// Production loads the Arabic catalogue as a lazy chunk (N-020); tests switch language
// synchronously (renderApp locale: 'ar'), so the bundle is registered here, before any test
// file runs. Test-only code: setup.ts is never in the production bundle.
i18n.addResourceBundle('ar', 'translation', withArabicPlurals(ar), true, true);

// A heavy page needs ~1.5s for its first data on a quiet VM and ~4s under load (vite.config.ts); the 1000ms testing-library
// default starves its first findBy/waitFor, so the dashboard-settings tests fail with "element not found" while the server
// tests pass. This is the asyncUtilTimeout 5000 that vite.config.ts says testTimeout 30s "pairs with" (#2950) and that was
// never wired in anywhere in the repo.
configure({ asyncUtilTimeout: 5000 });

// jsdom 31.3 changed its Blob internals so Vitest's URL.createObjectURL can no longer read a jsdom Blob
// ("Vitest cannot read the bytes of a jsdom Blob"), which broke every download/export test while the
// browser behaviour is unchanged. The tests assert the request, the file name and the toast, never the
// object URL itself (the few that capture the Blob stub this themselves), so a plain stub is exact.
let objectUrlSeq = 0;
URL.createObjectURL = () => `blob:test-${++objectUrlSeq}`;
URL.revokeObjectURL = () => undefined;

// Node 24 (undici 7) builds the File objects of a multipart body from the global `File`, and jsdom replaces it, so MSW could not read an
// upload ("Premature close"). While a body is parsed the global File is Node's own; the browser behaves the same way.
for (const proto of [Request.prototype, Object.getPrototypeOf(Request.prototype), Response.prototype, Object.getPrototypeOf(Response.prototype)]) {
  const parse = Object.getOwnPropertyDescriptor(proto, 'formData')?.value as (() => Promise<FormData>) | undefined;
  if (!parse) continue;
  Object.defineProperty(proto, 'formData', { configurable: true, writable: true, value: async function (this: unknown) {
    const jsdomFile = globalThis.File;
    globalThis.File = NodeFile as unknown as typeof File;
    try { return await parse.call(this); } finally { globalThis.File = jsdomFile; }
  } });
}

const readBytes = (blob: Blob) => new Promise<ArrayBuffer>((ok, bad) => { const r = new FileReader(); r.onload = () => ok(r.result as ArrayBuffer); r.onerror = () => bad(r.error ?? new Error('File read failed')); r.readAsArrayBuffer(blob); });
beforeAll(async () => {
  server.listen({ onUnhandledFrame: 'error' });
  // jsdom files do not survive a Node 24 fetch (Vitest issue 9135, 11587): the part arrives empty and fetch fails. Seen on jsdom 29; the
  // workaround is kept under jsdom 31 until the suite proves it unneeded. The tests hand fetch Node's own FormData and File with the same
  // bytes. Installed after server.listen, so it wraps the MSW interceptor.
  const NativeFormData = ((await new Response(new URLSearchParams()).formData()) as FormData).constructor as typeof FormData;
  const send = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const body = init?.body;
    if (!(body instanceof FormData) || (body as object) instanceof NativeFormData) return send(input, init);
    const native = new NativeFormData();
    for (const [k, v] of body.entries()) {
      if (typeof v === 'string') native.append(k, v);
      else native.append(k, new NodeFile([await readBytes(v)], v.name, { type: v.type }) as unknown as File);
    }
    return send(input, { ...init, body: native });
  };
});
afterEach(async () => {
  cleanup();
  // Cancel/clear every renderApp QueryClient and flush scheduled notifications while jsdom is
  // still alive; a leaked timer firing after environment teardown fails the job (see queryClients.ts).
  await teardownQueryClients();
  server.resetHandlers(); resetDb(); resetAttendanceMock(); resetVoiceMock(); localStorage.clear(); sessionStorage.clear();
});
afterAll(() => server.close());
