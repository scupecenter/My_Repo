import '@testing-library/jest-dom/vitest';
import { afterAll, afterEach, beforeAll } from 'vitest';
import { cleanup, configure } from '@testing-library/react';
import { File as NodeFile } from 'node:buffer';
import { server } from '@/mocks/server';
import { resetDb } from '@/mocks/db';

// #2950's asyncUtilTimeout, the pair of vite.config.ts's testTimeout 30_000: under full-suite load a heavy page's first count takes
// ~4 s, past the 1000 ms findBy/waitFor default, so the wait would end long before the test budget matters.
configure({ asyncUtilTimeout: 5000 });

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

const readBytes = (blob: Blob) => new Promise<ArrayBuffer>((ok, bad) => { const r = new FileReader(); r.onload = () => ok(r.result as ArrayBuffer); r.onerror = () => bad(r.error); r.readAsArrayBuffer(blob); });
beforeAll(async () => {
  server.listen({ onUnhandledFrame: 'error' });
  // jsdom 29 files do not survive a Node 24 fetch (Vitest issue 9135, 11587): the part arrives empty and fetch fails. The tests hand fetch Node's own
  // FormData and File with the same bytes. Installed after server.listen, so it wraps the MSW interceptor.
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
afterEach(() => { cleanup(); server.resetHandlers(); resetDb(); localStorage.clear(); sessionStorage.clear(); });
afterAll(() => server.close());
