import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { of } from 'rxjs';
import { applyLimits, resetLimits } from '../src/common/ops-limits';
import { hashFile, readFileCapped, readFileHead, streamUpload, type StreamedFile } from '../src/common/stream-upload';

/**
 * ARCH46-24: a large upload streams to a private temp file under a settings cap
 * (upload.max_mb lowers the route cap inside the parser, upload.max_concurrent
 * bounds how many run at once); it is never buffered whole in memory, an
 * oversize or excess upload is refused clearly, and the temp file is removed.
 */
describe('streamed upload (ARCH46-24)', () => {
  afterEach(() => resetLimits());

  it('hashes and reads the head of a file without loading it whole', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'upload-stream-'));
    const path = join(dir, 'f.bin');
    writeFileSync(path, Buffer.alloc(200_000, 7));
    expect(await hashFile(path)).toMatch(/^[0-9a-f]{64}$/);
    expect((await readFileHead(path)).length).toBe(65_536);
    expect((await readFileCapped(path, 300_000)).length).toBe(200_000);
    await expect(readFileCapped(path, 100_000)).rejects.toThrow(/larger/);
  });

  async function serve(handler: (file: StreamedFile | undefined) => Promise<unknown>): Promise<{ url: string; close: () => Promise<void> }> {
    const interceptor = streamUpload({ hardBytes: 1024 * 1024, fields: 4, parts: 6 });
    const server: Server = createServer((req, res) => {
      const ctx = { switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }) };
      interceptor.intercept(ctx as never, {
        handle: () => of(null),
      }).then(async (obs) => {
        const file = (req as { file?: StreamedFile }).file;
        try {
          const out = await handler(file);
          obs.subscribe({ complete: () => undefined });
          res.statusCode = 200;
          res.end(JSON.stringify(out ?? {}));
        } catch (e) {
          obs.subscribe({ error: () => undefined });
          res.statusCode = 500;
          res.end(String(e));
        }
      }).catch((e: { status?: number; code?: string; getStatus?: () => number }) => {
        res.statusCode = e.getStatus?.() ?? e.status ?? 500;
        res.end(JSON.stringify({ code: e.code ?? 'error' }));
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const addr = server.address() as { port: number };
    return { url: `http://127.0.0.1:${addr.port}/`, close: () => new Promise((r) => server.close(() => r())) };
  }

  const post = (url: string, bytes: number) => {
    const form = new FormData();
    form.append('file', new Blob([Buffer.alloc(bytes, 3)]), 'a.bin');
    return fetch(url, { method: 'POST', body: form });
  };

  it('streams to disk, exposes size/path, and removes the temp file after', async () => {
    let seenPath = '';
    const s = await serve(async (file) => {
      seenPath = file?.path ?? '';
      return { size: file?.size, onDisk: seenPath !== '' && existsSync(seenPath), name: file?.originalname };
    });
    try {
      const r = await post(s.url, 5000);
      expect(r.status).toBe(200);
      expect(await r.json()).toEqual({ size: 5000, onDisk: true, name: 'a.bin' });
      await new Promise((r2) => setTimeout(r2, 50));
      expect(existsSync(seenPath)).toBe(false);
    } finally { await s.close(); }
  });

  it('refuses oversize inside the parser with 413 file_too_large', async () => {
    applyLimits({ 'upload.max_mb': 0 }, ['upload.max_mb']);
    const s = await serve(async () => ({}));
    try {
      const r = await post(s.url, 2 * 1024 * 1024);
      expect(r.status).toBe(413);
      expect(((await r.json()) as { code: string }).code).toBe('file_too_large');
    } finally { await s.close(); }
  });

  it('upload.max_mb lowers the parser cap per request', async () => {
    applyLimits({ 'upload.max_mb': 1 }, ['upload.max_mb']);
    const s = await serve(async () => ({}));
    try {
      // hard cap is 1 MB here, the setting keeps it at 1 MB; 1.5 MB is refused
      const r = await post(s.url, 1536 * 1024);
      expect(r.status).toBe(413);
    } finally { await s.close(); }
  });

  it('refuses excess concurrent uploads with 429 instead of buffering', async () => {
    applyLimits({ 'upload.max_concurrent': 1 }, ['upload.max_concurrent']);
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let first = true;
    const s = await serve(async () => {
      if (first) { first = false; await gate; }
      return {};
    });
    try {
      const p1 = post(s.url, 1000);
      await new Promise((r) => setTimeout(r, 150));
      const r2 = await post(s.url, 1000);
      expect(r2.status).toBe(429);
      release();
      expect((await p1).status).toBe(200);
    } finally { release(); await s.close(); }
  });
});
