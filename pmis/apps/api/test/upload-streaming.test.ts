import { EventEmitter } from 'node:events';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { declaredOverCap, effectiveCapBytes, InflightGate } from '../src/common/upload-gate';
import { StreamingUploadInterceptor, uploadedHead, uploadedSha256, type UploadedStreamFile } from '../src/file-limits/streaming-upload';
import { createHash } from 'node:crypto';
import { applyFileLimits, resetFileLimits } from '../src/file-limits/file-limits';
import { sniffFile, SNIFF_IN_MEMORY_BYTES } from '../src/documents/sniff';

/**
 * ARCH46-24 (12624): uploads stream to disk under an admin-controlled cap, concurrency and in-flight budget;
 * refusals are clear and happen before the body is buffered. Pure/unit checks, no database.
 */
describe('upload gate (ARCH46-24)', () => {
  it('bounds concurrency and aggregate declared bytes, and release is idempotent', () => {
    const gate = new InflightGate();
    const a = gate.tryAcquire(100, { maxConcurrent: 2, maxInflightBytes: 250 });
    const b = gate.tryAcquire(100, { maxConcurrent: 2, maxInflightBytes: 250 });
    expect('release' in a && 'release' in b).toBe(true);
    expect(gate.tryAcquire(10, { maxConcurrent: 2, maxInflightBytes: 250 })).toEqual({ refusal: 'concurrent_limit' });
    if ('release' in a) { a.release(); a.release(); }
    expect(gate.inFlight).toEqual({ active: 1, bytes: 100 });
    expect(gate.tryAcquire(200, { maxConcurrent: 2, maxInflightBytes: 250 })).toEqual({ refusal: 'inflight_limit' });
    const c = gate.tryAcquire(150, { maxConcurrent: 2, maxInflightBytes: 250 });
    expect('release' in c).toBe(true);
    if ('release' in b) b.release();
    if ('release' in c) c.release();
    expect(gate.inFlight).toEqual({ active: 0, bytes: 0 });
  });

  it('0 removes a limit dimension without switching the feature off', () => {
    const gate = new InflightGate();
    for (let i = 0; i < 50; i++) {
      const s = gate.tryAcquire(10 * 1024 * 1024, { maxConcurrent: 0, maxInflightBytes: 0 });
      expect('release' in s).toBe(true);
    }
    expect(gate.inFlight.active).toBe(50);
  });

  it('the effective cap is the smaller of the route cap and the admin cap; 0 removes the admin cap', () => {
    expect(effectiveCapBytes(null, 200)).toBe(200 * 1024 * 1024);
    expect(effectiveCapBytes(25 * 1024 * 1024, 200)).toBe(25 * 1024 * 1024);
    expect(effectiveCapBytes(25 * 1024 * 1024, 10)).toBe(10 * 1024 * 1024);
    expect(effectiveCapBytes(null, 0)).toBeNull();
    expect(effectiveCapBytes(25 * 1024 * 1024, 0)).toBe(25 * 1024 * 1024);
  });

  it('a declared length over the cap is refused unread; framing slack and no cap pass', () => {
    expect(declaredOverCap(String(201 * 1024 * 1024), 200 * 1024 * 1024)).toBe(true);
    expect(declaredOverCap(String(200 * 1024 * 1024 + 1024), 200 * 1024 * 1024)).toBe(false);
    expect(declaredOverCap(String(10 ** 12), null)).toBe(false);
    expect(declaredOverCap(undefined, 1024)).toBe(false);
  });
});

function multipart(fileBytes: Buffer, filename = 'a.txt'): { body: Buffer; contentType: string } {
  const boundary = '----arch4624boundary';
  const head = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: text/plain\r\n\r\n`);
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return { body: Buffer.concat([head, fileBytes, tail]), contentType: `multipart/form-data; boundary=${boundary}` };
}

function fakeContext(opts: unknown, body: Buffer, contentType: string, contentLength?: number) {
  const req = Readable.from([body]) as Readable & Record<string, unknown>;
  req.method = 'POST';
  req.path = '/api/v1/documents';
  req.headers = { 'content-type': contentType, 'content-length': String(contentLength ?? body.length) };
  req.auth = { user: { id: '00000000-0000-4000-8000-000000000001' } };
  req.id = 'req-test';
  req.ip = '127.0.0.1';
  const res = new EventEmitter() as EventEmitter & Record<string, unknown>;
  const context = {
    getHandler: () => () => undefined,
    getClass: () => class {},
    switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }),
  };
  const reflector = { getAllAndOverride: () => opts };
  const logs: unknown[] = [];
  const alerts: unknown[] = [];
  const syslog = { write: async (...a: unknown[]) => { logs.push(a); }, securityAlert: async (...a: unknown[]) => { alerts.push(a); } };
  const interceptor = new StreamingUploadInterceptor(reflector as never, syslog as never);
  let handled = false;
  const next = { handle: () => { handled = true; return 'handled'; } };
  return { req, res, context, interceptor, next, logs, alerts, handled: () => handled };
}

describe('streaming upload interceptor (ARCH46-24)', () => {
  afterEach(() => resetFileLimits());

  it('streams the file to disk (no buffer in memory) and cleans the temp file on response close', async () => {
    const { body, contentType } = multipart(Buffer.from('hello streamed world'));
    const f = fakeContext({ routeCapBytes: null, fields: 10, parts: 12 }, body, contentType);
    await f.interceptor.intercept(f.context as never, f.next as never);
    expect(f.handled()).toBe(true);
    const file = f.req.file as { path?: string; buffer?: Buffer; size?: number; originalname: string };
    expect(file.buffer).toBeUndefined();
    expect(file.size).toBe(20);
    expect(file.originalname).toBe('a.txt');
    expect(await fs.readFile(file.path!, 'utf8')).toBe('hello streamed world');
    f.res.emit('close');
    await expect.poll(async () => fs.access(file.path!).then(() => 'present', () => 'gone'), { timeout: 5000 }).toBe('gone');
  });

  it('streams a large file to disk and reads it back by head and hash, never as a buffer', async () => {
    const big = Buffer.alloc(8 * 1024 * 1024, 0x62);
    const { body, contentType } = multipart(big, 'big.bin');
    const f = fakeContext({ routeCapBytes: null }, body, contentType);
    await f.interceptor.intercept(f.context as never, f.next as never);
    const file = f.req.file as UploadedStreamFile;
    expect(file.buffer).toBeUndefined();
    expect(file.size).toBe(big.length);
    expect(await uploadedSha256(file)).toBe(createHash('sha256').update(big).digest('hex'));
    expect((await uploadedHead(file, 1024)).length).toBe(1024);
    // A copied/forged file object carrying the same path is refused: only the exact
    // object the interceptor registered can be read.
    await expect(uploadedSha256({ ...file })).rejects.toMatchObject({ code: 'file_rejected' });
    f.res.emit('close');
  });

  it('refuses a declared oversize with a clear 413 before reading, audited and alerted', async () => {
    applyFileLimits({ upload_max_mb: 1 });
    const { body, contentType } = multipart(Buffer.from('small'));
    const f = fakeContext({ routeCapBytes: null }, body, contentType, 5 * 1024 * 1024);
    const err = await f.interceptor.intercept(f.context as never, f.next as never).catch((e: unknown) => e) as { getStatus(): number; code: string };
    expect(err.getStatus()).toBe(413);
    expect(err.code).toBe('file_too_large');
    expect(f.handled()).toBe(false);
    expect(f.logs.length).toBe(1);
    expect(f.alerts.length).toBe(1);
  });

  it('refuses with a clear 429 when the concurrency limit is full, and 0 removes it', async () => {
    applyFileLimits({ upload_concurrent_max: 1, upload_inflight_max_mb: 0 });
    const one = multipart(Buffer.from('first'));
    const f1 = fakeContext({ routeCapBytes: null }, one.body, one.contentType);
    await f1.interceptor.intercept(f1.context as never, f1.next as never);
    const two = multipart(Buffer.from('second'));
    const f2 = fakeContext({ routeCapBytes: null }, two.body, two.contentType);
    const err2 = await f2.interceptor.intercept(f2.context as never, f2.next as never).catch((e: unknown) => e) as { getStatus(): number; code: string };
    expect(err2.getStatus()).toBe(429);
    expect(err2.code).toBe('rate_limited');
    f1.res.emit('close');
    applyFileLimits({ upload_concurrent_max: 0, upload_inflight_max_mb: 0 });
    const three = multipart(Buffer.from('third'));
    const f3 = fakeContext({ routeCapBytes: null }, three.body, three.contentType);
    await f3.interceptor.intercept(f3.context as never, f3.next as never);
    expect(f3.handled()).toBe(true);
    f3.res.emit('close');
  });

  it('stops an undeclared oversize while streaming (parser cap) with 413', async () => {
    const big = Buffer.alloc(2 * 1024 * 1024, 0x61);
    const { body, contentType } = multipart(big);
    // declared length lies small; the route cap still stops the stream
    const f = fakeContext({ routeCapBytes: 1024 * 1024 }, body, contentType, 1024);
    const err = await f.interceptor.intercept(f.context as never, f.next as never).catch((e: unknown) => e) as { getStatus(): number; code: string };
    expect(err.getStatus()).toBe(413);
    expect(err.code).toBe('file_too_large');
  });
});

describe('streamed type sniffing (ARCH46-24)', () => {
  it('judges a large text file and refuses a large image polyglot, without loading either whole', async () => {
    const dir = await fs.mkdtemp(join(tmpdir(), 'arch4624-'));
    try {
      const textPath = join(dir, 'big.txt');
      await fs.writeFile(textPath, Buffer.alloc(SNIFF_IN_MEMORY_BYTES + 1024, 0x61));
      const text = await sniffFile(textPath, SNIFF_IN_MEMORY_BYTES + 1024, 'big.txt');
      expect(text).toMatchObject({ ok: true, ext: 'txt' });

      const pngPath = join(dir, 'big.png');
      const png = Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        Buffer.alloc(SNIFF_IN_MEMORY_BYTES, 0x62),
        Buffer.from('<script>alert(1)</script>'),
      ]);
      await fs.writeFile(pngPath, png);
      const polyglot = await sniffFile(pngPath, png.length, 'big.png');
      expect(polyglot).toMatchObject({ ok: false, reason: 'script' });

      const badUtf8Path = join(dir, 'bad.txt');
      const bad = Buffer.concat([Buffer.alloc(SNIFF_IN_MEMORY_BYTES + 16, 0x63), Buffer.from([0xff, 0xfe])]);
      await fs.writeFile(badUtf8Path, bad);
      expect(await sniffFile(badUtf8Path, bad.length, 'bad.txt')).toMatchObject({ ok: false, reason: 'unknown_type' });
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

describe('every upload door streams (ARCH46-24)', () => {
  it('no controller buffers an upload in memory: the portal door included', async () => {
    const srcRoot = join(process.cwd(), 'src');
    const entries = await fs.readdir(srcRoot, { recursive: true });
    const controllers = entries.filter((e) => e.endsWith('.controller.ts'));
    expect(controllers.length).toBeGreaterThan(0);
    const buffering: string[] = [];
    for (const rel of controllers) {
      const text = await fs.readFile(join(srcRoot, rel), 'utf8');
      if (/memoryStorage|FileInterceptor|FilesInterceptor|FileFieldsInterceptor/.test(text)) buffering.push(rel);
    }
    expect(buffering).toEqual([]);
    const portal = await fs.readFile(join(srcRoot, 'contractors/portal.controller.ts'), 'utf8');
    expect(portal).toContain('@StreamingUpload({ routeCapBytes: null, fields: 10, parts: 12 })');
    expect(portal).toContain('StreamingUploadInterceptor');
  });
});
